// Push a room's files to GitHub as one commit, and build a room from a GitHub
// repository. Every GitHub call goes through Composio's proxy with the user's
// own connected GitHub account: this server never sees or stores a GitHub token.

const {
  COMPILED_PROJECTS,
  PROJECT_LIMITS,
  checkProjectLimits,
  isDataUrl,
  isFolderKey,
  normalizePath,
  readRoomFiles,
} = require('./projectFiles');

class GitHubError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

// ---------- GitHub access through Composio ----------

// The user's usable GitHub connection on Composio, newest first, or null.
const findGitHubConnection = async (client, userId) => {
  const items = await client.listConnections(userId, { toolkits: ['github'] });
  const active = items
    .filter((item) => item.toolkit === 'github' && item.status === 'ACTIVE')
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return active[0] || null;
};

const githubMessage = (status, data) => {
  const base = typeof data?.message === 'string' ? data.message : `GitHub answered ${status}`;
  const detail = Array.isArray(data?.errors)
    ? data.errors.map((item) => item?.message || item?.code).filter(Boolean).join('; ')
    : '';
  return detail ? `${base}: ${detail}` : base;
};

// gh('GET', '/user') → GitHub's JSON body; throws GitHubError on 4xx/5xx.
const createGitHub = ({ client, userId, connectionId }) => async (method, endpoint, body) => {
  const result = await client.proxy({ userId, connectedAccountId: connectionId, method, endpoint, body });
  if (result.status >= 200 && result.status < 300) return result.data;
  const status = result.status || 502;
  throw new GitHubError(githubMessage(status, result.data), status);
};

const enc = encodeURIComponent;
// Branch names may hold "/", which GitHub's ref endpoints take as is.
const encRef = (ref) => ref.split('/').map(enc).join('/');

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
// git check-ref-format, roughly.
const isValidBranch = (name) => typeof name === 'string'
  && name.length > 0 && name.length <= 200
  && !/(^[/.]|[/.]$|\.\.|\/\/|@\{|[\s~^:?*[\\\0-\x1f\x7f])/.test(name)
  && !name.endsWith('.lock');

// "owner/repo", "https://github.com/owner/repo(.git)", ".../tree/branch",
// "git@github.com:owner/repo.git" → { owner, repo, branch }.
const parseRepoInput = (input) => {
  if (typeof input !== 'string') return null;
  let text = input.trim();
  if (!text) return null;
  let branch = '';
  text = text.replace(/^git@github\.com:/i, '');
  const url = text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i);
  if (url) text = url[1];
  text = text.replace(/[?#].*$/, '').replace(/\/+$/, '');
  const parts = text.split('/');
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (parts[2] === 'tree' && parts.length > 3) branch = decodeURIComponent(parts.slice(3).join('/'));
  else if (parts.length > 2) return null;
  if (!OWNER_PATTERN.test(owner) || !REPO_PATTERN.test(repo) || repo === '.' || repo === '..') return null;
  if (branch && !isValidBranch(branch)) return null;
  return { owner, repo, branch };
};

const simplifyRepo = (repo = {}) => ({
  owner: repo.owner?.login || '',
  name: repo.name || '',
  fullName: repo.full_name || '',
  private: Boolean(repo.private),
  defaultBranch: repo.default_branch || 'main',
  description: repo.description || '',
  url: repo.html_url || '',
  canPush: Boolean(repo.permissions?.push),
  updatedAt: repo.pushed_at || repo.updated_at || null,
});

// ---------- Push ----------

const dataUrlToBase64 = (value) => {
  const comma = value.indexOf(',');
  if (comma === -1) return null;
  const meta = value.slice(5, comma);
  const payload = value.slice(comma + 1);
  return meta.includes(';base64') ? payload : Buffer.from(decodeURIComponent(payload), 'utf8').toString('base64');
};

// The room as files for a commit: [{ path, text } | { path, base64 }].
// Empty folder placeholders are left out (git keeps no empty folders).
const roomToCommitFiles = (room) => {
  const { files } = readRoomFiles(room);
  const out = [];
  Object.keys(files).sort().forEach((key) => {
    if (isFolderKey(key)) return;
    const path = normalizePath(key);
    if (!path) return;
    const value = typeof files[key] === 'string' ? files[key] : '';
    if (isDataUrl(value)) {
      const base64 = dataUrlToBase64(value);
      if (base64 !== null) out.push({ path, base64 });
    } else {
      out.push({ path, text: value });
    }
  });
  return out;
};

const TREE_CHUNK = 100;

const isEmptyRepoError = (error) => error instanceof GitHubError
  && (error.status === 409 || /empty/i.test(error.message));

// One commit on `branch` holding `files`. With replace, files on the branch
// that are not in `files` are removed; otherwise they stay as they are.
const pushFiles = async (gh, { owner, repo, branch, message, files, replace = false }) => {
  const base = `/repos/${enc(owner)}/${enc(repo)}`;
  const info = await gh('GET', base);
  if (info?.permissions && !info.permissions.push) {
    throw new GitHubError(`Your GitHub account can't push to ${owner}/${repo}.`, 403);
  }
  const target = branch || info?.default_branch || 'main';
  if (!isValidBranch(target)) throw new GitHubError(`"${target}" is not a valid branch name.`, 400);

  const readHead = async (name) => {
    try {
      const ref = await gh('GET', `${base}/git/ref/heads/${encRef(name)}`);
      return ref?.object?.sha || null;
    } catch (error) {
      if (error.status === 404) return null;
      if (isEmptyRepoError(error)) return null;
      throw error;
    }
  };

  let headSha = await readHead(target);
  let branchExists = Boolean(headSha);
  if (!headSha && info?.default_branch && info.default_branch !== target) {
    headSha = await readHead(info.default_branch);
  }

  // An empty repository has no commits, and GitHub's Git Data API refuses to
  // write to it. The contents API can make the first commit.
  if (!headSha) {
    if (!files.length) throw new GitHubError('This room has no files to push.', 400);
    const first = files[0];
    const created = await gh('PUT', `${base}/contents/${first.path.split('/').map(enc).join('/')}`, {
      message,
      content: first.base64 ?? Buffer.from(first.text, 'utf8').toString('base64'),
      branch: target,
    });
    headSha = created?.commit?.sha;
    branchExists = true;
    if (!headSha) throw new GitHubError('GitHub did not create the first commit.');
    if (files.length === 1) {
      return {
        owner, repo, branch: target, commitSha: headSha, unchanged: false, fileCount: 1,
        commitUrl: `https://github.com/${owner}/${repo}/commit/${headSha}`,
        repoUrl: `https://github.com/${owner}/${repo}/tree/${encRef(target)}`,
      };
    }
  }

  const headCommit = await gh('GET', `${base}/git/commits/${enc(headSha)}`);
  const headTree = headCommit?.tree?.sha;

  // Build the tree in chunks, each on top of the last, so a large project
  // is not one huge request. Text goes inline; binary files become blobs.
  let treeSha = replace ? null : headTree;
  for (let index = 0; index < files.length; index += TREE_CHUNK) {
    const chunk = files.slice(index, index + TREE_CHUNK);
    const entries = [];
    for (const file of chunk) {
      if (file.base64 !== undefined) {
        // eslint-disable-next-line no-await-in-loop
        const blob = await gh('POST', `${base}/git/blobs`, { content: file.base64, encoding: 'base64' });
        entries.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
      } else {
        entries.push({ path: file.path, mode: '100644', type: 'blob', content: file.text });
      }
    }
    // eslint-disable-next-line no-await-in-loop
    const tree = await gh('POST', `${base}/git/trees`, treeSha ? { base_tree: treeSha, tree: entries } : { tree: entries });
    treeSha = tree.sha;
  }
  if (!treeSha) throw new GitHubError('This room has no files to push.', 400);

  const result = {
    owner,
    repo,
    branch: target,
    fileCount: files.length,
    repoUrl: `https://github.com/${owner}/${repo}/tree/${encRef(target)}`,
  };

  if (branchExists && treeSha === headTree) {
    return { ...result, unchanged: true, commitSha: headSha, commitUrl: `https://github.com/${owner}/${repo}/commit/${headSha}` };
  }

  const commit = await gh('POST', `${base}/git/commits`, { message, tree: treeSha, parents: [headSha] });
  if (branchExists) {
    try {
      await gh('PATCH', `${base}/git/refs/heads/${encRef(target)}`, { sha: commit.sha, force: false });
    } catch (error) {
      if (error.status === 422) {
        throw new GitHubError(`${target} changed on GitHub while pushing. Push again to commit on top of it.`, 409);
      }
      throw error;
    }
  } else {
    await gh('POST', `${base}/git/refs`, { ref: `refs/heads/${target}`, sha: commit.sha });
  }

  return { ...result, unchanged: false, commitSha: commit.sha, commitUrl: `https://github.com/${owner}/${repo}/commit/${commit.sha}` };
};

// ---------- Import ----------
// These rules follow the folder import in src/utils/reactProject.js.

const IGNORED_DIRECTORIES = new Set([
  'node_modules', 'bower_components', 'jspm_packages', '.git', '.svn', '.hg', 'build', 'dist', 'out',
  '.next', '.nuxt', '.svelte-kit', '.expo', '.cache', '.parcel-cache', '.turbo', '.vercel', '.netlify',
  '.idea', '.vscode', 'coverage', 'storybook-static', '__pycache__', '.venv', 'venv', '.pytest_cache',
  '.mypy_cache', '.ruff_cache', '.tox', 'cmake-build-debug', 'cmake-build-release',
]);
const IGNORED_FILES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'npm-shrinkwrap.json',
  '.DS_Store', 'Thumbs.db', 'npm-debug.log', 'yarn-error.log',
]);
const TEXT_EXTENSIONS = new Set([
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'css', 'scss', 'sass', 'less', 'json', 'html', 'htm', 'md', 'mdx',
  'txt', 'svg', 'xml', 'yml', 'yaml', 'toml', 'graphql', 'gql', 'py', 'pyi', 'c', 'h', 'cpp', 'cc', 'cxx',
  'hpp', 'hh', 'hxx', 'inl', 'ipp', 'tpp', 'csv', 'tsv', 'ini', 'cfg', 'in', 'dat',
]);
const TEXT_FILENAMES = new Set(['Makefile', 'CMakeLists.txt', 'Dockerfile', 'LICENSE', 'README']);
const TEXT_DOTFILES = new Set([
  '.gitignore', '.eslintrc', '.prettierrc', '.babelrc', '.editorconfig', '.nvmrc', '.npmrc', '.browserslistrc',
]);
const ASSET_TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  ico: 'image/x-icon', avif: 'image/avif', bmp: 'image/bmp',
};
const MAX_ASSET_BYTES = 200 * 1024;

const extensionOf = (path) => {
  const name = path.split('/').pop() || '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

const classifyPath = (path) => {
  const segments = path.split('/');
  if (segments.slice(0, -1).some((segment) => IGNORED_DIRECTORIES.has(segment))) return { kind: 'skip', reason: 'ignored' };
  const name = segments[segments.length - 1];
  if (!name || IGNORED_FILES.has(name)) return { kind: 'skip', reason: 'ignored' };
  if (name === '.env' || name.startsWith('.env.')) return { kind: 'skip', reason: 'secret' };
  if (TEXT_DOTFILES.has(name) || TEXT_FILENAMES.has(name)) return { kind: 'text' };
  const extension = extensionOf(name);
  if (TEXT_EXTENSIONS.has(extension)) return { kind: 'text' };
  if (ASSET_TYPES[extension]) return { kind: 'asset', mime: ASSET_TYPES[extension] };
  return { kind: 'skip', reason: 'unsupported' };
};

const count = (paths, extensions) => paths.filter((path) => extensions.includes(extensionOf(path))).length;

// Which kind of room fits a repository, from its paths (and package.json).
const detectLanguage = (paths, packageJson) => {
  if (packageJson) {
    try {
      const pkg = JSON.parse(packageJson);
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}), ...(pkg.peerDependencies || {}) };
      if (deps.react) return 'react';
    } catch { /* not JSON: ignore */ }
  }
  if (paths.some((path) => /\.(jsx|tsx)$/i.test(path))) return 'react';
  const python = count(paths, ['py']);
  const cpp = count(paths, ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx']);
  const c = count(paths, ['c']);
  const best = Math.max(python, cpp, c);
  if (best > 0) {
    if (cpp === best) return 'cpp';
    if (python === best) return 'python';
    return 'c';
  }
  if (paths.some((path) => /\.html?$/i.test(path))) return 'vanilla';
  return null;
};

const depth = (path) => path.split('/').length;
const shallowest = (paths) => [...paths].sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))[0] || null;

// The file a Python / C / C++ room should run.
const pickEntry = (language, files) => {
  const { entry } = COMPILED_PROJECTS[language];
  const paths = Object.keys(files).filter((key) => !isFolderKey(key));
  if (typeof files[entry] === 'string') return entry;
  const sources = language === 'python'
    ? paths.filter((path) => extensionOf(path) === 'py')
    : paths.filter((path) => (language === 'c' ? ['c'] : ['cpp', 'cc', 'cxx']).includes(extensionOf(path)));
  const sameName = sources.filter((path) => path.split('/').pop() === entry);
  if (sameName.length) return shallowest(sameName);
  const runnable = language === 'python'
    ? sources.filter((path) => /if\s+__name__\s*==\s*['"]__main__['"]/.test(files[path]))
    : sources.filter((path) => /\bint\s+main\s*\(/.test(files[path]));
  return shallowest(runnable) || shallowest(sources) || '';
};

// Web rooms hold exactly index.html, style.css and script.js.
const pickVanillaFiles = (files) => {
  const paths = Object.keys(files).filter((key) => !isFolderKey(key) && !isDataUrl(files[key]));
  const pick = (preferred, extensions) => {
    const exact = preferred.map((name) => paths.filter((path) => path.split('/').pop() === name)).find((list) => list.length);
    return shallowest(exact || paths.filter((path) => extensions.includes(extensionOf(path))));
  };
  const html = pick(['index.html'], ['html', 'htm']);
  const css = pick(['style.css', 'styles.css', 'main.css', 'index.css'], ['css']);
  const js = pick(['script.js', 'main.js', 'index.js', 'app.js'], ['js']);
  return { html, css, js };
};

// room.code for a new room of `language` holding `files`.
const buildRoomCode = (language, files) => {
  if (language === 'react') {
    return { code: { reactFiles: JSON.stringify(files) }, used: Object.keys(files) };
  }
  if (COMPILED_PROJECTS[language]) {
    const textOnly = {};
    Object.entries(files).forEach(([path, value]) => { if (!isDataUrl(value)) textOnly[path] = value; });
    const entry = pickEntry(language, textOnly);
    const { legacyField } = COMPILED_PROJECTS[language];
    return {
      code: {
        projectFiles: JSON.stringify(textOnly),
        projectEntry: entry,
        [legacyField]: entry ? textOnly[entry] : '',
      },
      entry,
      used: Object.keys(textOnly),
    };
  }
  const { html, css, js } = pickVanillaFiles(files);
  return {
    code: { html: html ? files[html] : '', css: css ? files[css] : '', javascript: js ? files[js] : '' },
    used: [html, css, js].filter(Boolean),
  };
};

const LANGUAGES = ['react', 'vanilla', 'python', 'c', 'cpp'];

const mapLimit = async (items, limit, fn) => {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      // eslint-disable-next-line no-await-in-loop
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

const looksBinary = (buffer) => buffer.subarray(0, 8000).includes(0);

// Reads a branch of a repository into a project map and picks a room type.
const readRepository = async (gh, { owner, repo, branch, language: requested }) => {
  const base = `/repos/${enc(owner)}/${enc(repo)}`;
  const info = await gh('GET', base);
  const target = branch || info?.default_branch || 'main';
  let headSha;
  try {
    headSha = (await gh('GET', `${base}/git/ref/heads/${encRef(target)}`))?.object?.sha;
  } catch (error) {
    if (isEmptyRepoError(error) && error.status !== 404) throw new GitHubError(`${owner}/${repo} is empty.`, 400);
    if (error.status === 404) throw new GitHubError(`No branch "${target}" in ${owner}/${repo}.`, 404);
    throw error;
  }
  if (!headSha) throw new GitHubError(`No branch "${target}" in ${owner}/${repo}.`, 404);
  const commit = await gh('GET', `${base}/git/commits/${enc(headSha)}`);
  const tree = await gh('GET', `${base}/git/trees/${enc(commit.tree.sha)}?recursive=1`);
  if (tree?.truncated) {
    throw new GitHubError(`${owner}/${repo} is too large to import (over ${PROJECT_LIMITS.maxFiles} files).`, 413);
  }

  const stats = { skipped: 0, skippedSecrets: 0, tooLarge: [], binary: [] };
  const wanted = [];
  for (const item of tree?.tree || []) {
    if (item.type !== 'blob') continue;
    if (item.mode === '120000' || item.mode === '160000') { stats.skipped += 1; continue; } // links, submodules
    const path = normalizePath(item.path);
    if (!path) { stats.skipped += 1; continue; }
    const kind = classifyPath(path);
    if (kind.kind === 'skip') {
      if (kind.reason === 'secret') stats.skippedSecrets += 1;
      else stats.skipped += 1;
      continue;
    }
    const limit = kind.kind === 'asset' ? MAX_ASSET_BYTES : PROJECT_LIMITS.maxTextFileBytes;
    if (Number(item.size) > limit) { stats.tooLarge.push(path); continue; }
    wanted.push({ path, sha: item.sha, size: Number(item.size) || 0, ...kind });
  }

  const paths = wanted.map((item) => item.path);
  const packageJsonItem = wanted.find((item) => item.path === 'package.json');
  let packageJson = null;
  if (packageJsonItem && (!requested || requested === 'auto')) {
    const blob = await gh('GET', `${base}/git/blobs/${enc(packageJsonItem.sha)}`);
    packageJson = Buffer.from(blob?.content || '', 'base64').toString('utf8');
  }
  const language = requested && requested !== 'auto' ? requested : detectLanguage(paths, packageJson);
  if (!language || !LANGUAGES.includes(language)) {
    throw new GitHubError("Couldn't tell what kind of project this is. Pick a room type and import again.", 422);
  }

  // Only React rooms show images; other rooms leave them out.
  const keep = wanted.filter((item) => item.kind === 'text' || language === 'react');

  // Check the limits before downloading anything (data URLs are ~4/3 the size).
  const estimatedBytes = keep.reduce((sum, item) => sum + (item.kind === 'asset' ? Math.ceil(item.size * 1.37) + 30 : item.size), 0);
  if (keep.length > PROJECT_LIMITS.maxFiles) {
    throw new GitHubError(`${owner}/${repo} has ${keep.length} files to import; a room holds at most ${PROJECT_LIMITS.maxFiles}.`, 413);
  }
  if (estimatedBytes > PROJECT_LIMITS.maxTotalBytes) {
    throw new GitHubError(`${owner}/${repo} is about ${(estimatedBytes / 1024 / 1024).toFixed(1)} MB; a room holds at most 3 MB.`, 413);
  }

  const files = {};
  await mapLimit(keep, 10, async (item) => {
    const blob = await gh('GET', `${base}/git/blobs/${enc(item.sha)}`);
    const buffer = Buffer.from(String(blob?.content || '').replace(/\s/g, ''), 'base64');
    if (item.kind === 'asset') {
      files[item.path] = `data:${item.mime};base64,${buffer.toString('base64')}`;
    } else if (looksBinary(buffer)) {
      stats.binary.push(item.path);
    } else {
      files[item.path] = buffer.toString('utf8');
    }
  });

  const ordered = {};
  Object.keys(files).sort().forEach((key) => { ordered[key] = files[key]; });
  const limitError = checkProjectLimits(ordered);
  if (limitError) throw new GitHubError(limitError, 413);

  return {
    owner,
    repo: info?.name || repo,
    branch: target,
    commitSha: headSha,
    language,
    files: ordered,
    stats,
  };
};

module.exports = {
  GitHubError,
  LANGUAGES,
  buildRoomCode,
  classifyPath,
  createGitHub,
  dataUrlToBase64,
  detectLanguage,
  findGitHubConnection,
  isValidBranch,
  parseRepoInput,
  pickEntry,
  pushFiles,
  readRepository,
  roomToCommitFiles,
  simplifyRepo,
  REPO_PATTERN,
};
