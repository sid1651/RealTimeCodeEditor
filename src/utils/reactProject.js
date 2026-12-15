// Multi-file React project model for React Studio.
//
// A project is a flat map of { "src/App.jsx": "<source>" }. Keys ending in "/"
// mark empty folders. Images are stored as data URLs so the browser preview can
// use them without a server.

export const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  'bower_components',
  'jspm_packages',
  '.git',
  '.svn',
  '.hg',
  'build',
  'dist',
  'out',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.expo',
  '.cache',
  '.parcel-cache',
  '.turbo',
  '.vercel',
  '.netlify',
  '.idea',
  '.vscode',
  'coverage',
  'storybook-static',
  // Python and C/C++ build and environment folders.
  '__pycache__',
  '.venv',
  'venv',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  'cmake-build-debug',
  'cmake-build-release',
]);

const IGNORED_FILES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'npm-shrinkwrap.json',
  '.DS_Store',
  'Thumbs.db',
  'npm-debug.log',
  'yarn-error.log',
]);

const TEXT_EXTENSIONS = new Set([
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs',
  'css', 'scss', 'sass', 'less',
  'json', 'html', 'htm', 'md', 'mdx', 'txt',
  'svg', 'xml', 'yml', 'yaml', 'toml',
  'graphql', 'gql',
  'py', 'pyi',
  'c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'inl', 'ipp', 'tpp',
  'csv', 'tsv', 'ini', 'cfg', 'in', 'dat',
]);

const TEXT_FILENAMES = new Set(['Makefile', 'CMakeLists.txt', 'Dockerfile']);

const TEXT_DOTFILES = new Set([
  '.gitignore', '.eslintrc', '.prettierrc', '.babelrc', '.editorconfig', '.nvmrc', '.npmrc', '.browserslistrc',
]);

const ASSET_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'avif', 'bmp']);

export const PROJECT_LIMITS = {
  maxFiles: 600,
  maxTextFileBytes: 400 * 1024,
  maxAssetFileBytes: 200 * 1024,
  maxTotalBytes: 3 * 1024 * 1024,
};

export const isFolderKey = (key) => key.endsWith('/');

export const getExtension = (path = '') => {
  const name = path.split('/').pop() || '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

export const isDataUrl = (value) => typeof value === 'string' && value.startsWith('data:');

export const classifyPath = (path) => {
  const segments = path.split('/');
  if (segments.some((segment) => IGNORED_DIRECTORIES.has(segment))) {
    return { kind: 'skip', reason: 'ignored-directory' };
  }

  const name = segments[segments.length - 1];
  if (!name || IGNORED_FILES.has(name)) {
    return { kind: 'skip', reason: 'ignored-file' };
  }

  // Never import secrets.
  if (name === '.env' || name.startsWith('.env.')) {
    return { kind: 'skip', reason: 'secret' };
  }

  if (TEXT_DOTFILES.has(name) || TEXT_FILENAMES.has(name)) {
    return { kind: 'text' };
  }

  const extension = getExtension(name);
  if (TEXT_EXTENSIONS.has(extension)) {
    return { kind: 'text' };
  }
  if (ASSET_EXTENSIONS.has(extension)) {
    return { kind: 'asset' };
  }

  return { kind: 'skip', reason: 'unsupported' };
};

export const languageForPath = (path = '') => {
  switch (getExtension(path)) {
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'ts':
    case 'tsx':
      return 'typescript';
    case 'css':
      return 'css';
    case 'scss':
    case 'sass':
      return 'scss';
    case 'less':
      return 'less';
    case 'json':
      return 'json';
    case 'html':
    case 'htm':
      return 'html';
    case 'md':
    case 'mdx':
      return 'markdown';
    case 'svg':
    case 'xml':
      return 'xml';
    case 'yml':
    case 'yaml':
      return 'yaml';
    case 'py':
    case 'pyi':
      return 'python';
    case 'c':
    case 'h':
      return 'c';
    case 'cpp':
    case 'cc':
    case 'cxx':
    case 'hpp':
    case 'hh':
    case 'hxx':
    case 'inl':
    case 'ipp':
    case 'tpp':
      return 'cpp';
    default:
      return 'plaintext';
  }
};

const stripSingleWrapper = (entries) => {
  let current = entries;

  // Peel off wrapper folders while every file sits under one folder and that
  // folder is not itself a meaningful project folder like "src".
  for (let depth = 0; depth < 3; depth += 1) {
    const firstSegments = new Set(current.map((entry) => entry.path.split('/')[0]));
    const allNested = current.every((entry) => entry.path.includes('/'));
    const [root] = firstSegments;

    if (firstSegments.size !== 1 || !allNested || ['src', 'public', 'app', 'components'].includes(root)) {
      break;
    }

    current = current.map((entry) => ({ ...entry, path: entry.path.slice(root.length + 1) }));
  }

  return current;
};

const readAsText = (file) => (typeof file.text === 'function'
  ? file.text()
  : new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  }));

const readAsDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

const createStats = () => ({
  imported: 0,
  skippedDirectories: new Set(),
  skippedFiles: 0,
  skippedSecrets: 0,
  tooLarge: [],
  truncated: false,
});

// Reads candidate { path, file } entries into a project map, applying filters and limits.
const readCandidates = async (candidates, stats) => {
  const files = {};
  let totalBytes = 0;
  const cleaned = stripSingleWrapper(candidates.map((candidate) => ({
    ...candidate,
    path: candidate.path.replace(/^\/+/, ''),
  })));

  for (const { path, file } of cleaned) {
    if (!path) {
      continue;
    }

    const classification = classifyPath(path);
    if (classification.kind === 'skip') {
      if (classification.reason === 'ignored-directory') {
        const ignored = path.split('/').find((segment) => IGNORED_DIRECTORIES.has(segment));
        stats.skippedDirectories.add(ignored);
      } else if (classification.reason === 'secret') {
        stats.skippedSecrets += 1;
      } else {
        stats.skippedFiles += 1;
      }
      continue;
    }

    const limit = classification.kind === 'asset' ? PROJECT_LIMITS.maxAssetFileBytes : PROJECT_LIMITS.maxTextFileBytes;
    if (file.size > limit) {
      stats.tooLarge.push(path);
      continue;
    }

    if (stats.imported >= PROJECT_LIMITS.maxFiles || totalBytes + file.size > PROJECT_LIMITS.maxTotalBytes) {
      stats.truncated = true;
      break;
    }

    // eslint-disable-next-line no-await-in-loop
    const content = classification.kind === 'asset' ? await readAsDataUrl(file) : await readAsText(file);
    files[path] = content;
    totalBytes += content.length;
    stats.imported += 1;
  }

  return files;
};

const readEntryBatch = (reader) => new Promise((resolve, reject) => reader.readEntries(resolve, reject));

const getFileFromEntry = (entry) => new Promise((resolve, reject) => entry.file(resolve, reject));

const walkEntry = async (entry, path, candidates, stats) => {
  if (entry.isDirectory) {
    // Skip heavy folders without ever opening them.
    if (IGNORED_DIRECTORIES.has(entry.name)) {
      stats.skippedDirectories.add(entry.name);
      return;
    }

    const reader = entry.createReader();
    let batch = await readEntryBatch(reader);
    while (batch.length) {
      for (const child of batch) {
        // eslint-disable-next-line no-await-in-loop
        await walkEntry(child, `${path}/${child.name}`, candidates, stats);
      }
      // readEntries returns results in chunks of ~100 until empty.
      // eslint-disable-next-line no-await-in-loop
      batch = await readEntryBatch(reader);
    }
    return;
  }

  if (classifyPath(path).kind === 'skip') {
    const reason = classifyPath(path).reason;
    if (reason === 'secret') stats.skippedSecrets += 1;
    else stats.skippedFiles += 1;
    return;
  }

  candidates.push({ path, file: await getFileFromEntry(entry) });
};

const finishStats = (stats) => ({
  ...stats,
  skippedDirectories: Array.from(stats.skippedDirectories).filter(Boolean),
});

// Reads a drag-and-drop DataTransfer (folders or files).
export const readDroppedProject = async (dataTransfer) => {
  const stats = createStats();
  const candidates = [];
  const items = Array.from(dataTransfer?.items || []);
  const entries = items
    .map((item) => (typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null))
    .filter(Boolean);

  if (entries.length) {
    for (const entry of entries) {
      // eslint-disable-next-line no-await-in-loop
      await walkEntry(entry, entry.name, candidates, stats);
    }
  } else {
    Array.from(dataTransfer?.files || []).forEach((file) => {
      candidates.push({ path: file.name, file });
    });
  }

  const files = await readCandidates(candidates, stats);
  return { files, stats: finishStats(stats) };
};

// Reads an <input type="file" webkitdirectory multiple> FileList.
export const readFileListProject = async (fileList) => {
  const stats = createStats();
  const candidates = [];

  Array.from(fileList || []).forEach((file) => {
    const path = file.webkitRelativePath || file.name;
    const ignored = path.split('/').find((segment) => IGNORED_DIRECTORIES.has(segment));
    if (ignored) {
      // The browser already listed these, but we never read their contents.
      stats.skippedDirectories.add(ignored);
      return;
    }
    candidates.push({ path, file });
  });

  const files = await readCandidates(candidates, stats);
  return { files, stats: finishStats(stats) };
};

export const describeImport = ({ stats }) => {
  const parts = [`Imported ${stats.imported} file${stats.imported === 1 ? '' : 's'}`];
  if (stats.skippedDirectories.length) {
    parts.push(`skipped ${stats.skippedDirectories.join(', ')}`);
  }
  if (stats.skippedSecrets) {
    parts.push(`left out ${stats.skippedSecrets} .env file${stats.skippedSecrets === 1 ? '' : 's'}`);
  }
  if (stats.tooLarge.length) {
    parts.push(`${stats.tooLarge.length} file${stats.tooLarge.length === 1 ? ' was' : 's were'} too large`);
  }
  if (stats.truncated) {
    parts.push('stopped at the project size limit');
  }
  return parts.join(' · ');
};

// ---------- tree ----------

export const buildFileTree = (files) => {
  const root = { name: '', path: '', type: 'folder', children: new Map() };

  Object.keys(files).forEach((key) => {
    const folderOnly = isFolderKey(key);
    const segments = key.split('/').filter(Boolean);
    let node = root;

    segments.forEach((segment, index) => {
      const isLast = index === segments.length - 1;
      const path = segments.slice(0, index + 1).join('/');
      const isFile = isLast && !folderOnly;

      if (!node.children.has(segment)) {
        node.children.set(segment, isFile
          ? { name: segment, path, type: 'file' }
          : { name: segment, path, type: 'folder', children: new Map() });
      }
      node = node.children.get(segment);
    });
  });

  const toArray = (node) => {
    if (node.type === 'file') {
      return node;
    }
    const children = Array.from(node.children.values())
      .map(toArray)
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    return { ...node, children };
  };

  return toArray(root).children;
};

export const getParentPath = (path = '') => {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
};

export const isValidName = (name = '') => (
  Boolean(name.trim())
  && !name.includes('/')
  && name !== '.'
  && name !== '..'
);

export const pathExists = (files, path) => (
  Object.prototype.hasOwnProperty.call(files, path)
  || Object.keys(files).some((key) => key.startsWith(`${path}/`))
);

export const renamePathInFiles = (files, fromPath, toPath) => {
  const next = {};
  Object.entries(files).forEach(([key, value]) => {
    if (key === fromPath) {
      next[toPath] = value;
    } else if (key.startsWith(`${fromPath}/`)) {
      next[`${toPath}/${key.slice(fromPath.length + 1)}`] = value;
    } else {
      next[key] = value;
    }
  });
  return next;
};

export const deletePathFromFiles = (files, path) => {
  const next = {};
  Object.entries(files).forEach(([key, value]) => {
    if (key !== path && key !== `${path}/` && !key.startsWith(`${path}/`)) {
      next[key] = value;
    }
  });

  // Keep the parent folder visible after its last child is removed.
  const parent = getParentPath(path);
  if (parent && !pathExists(next, parent)) {
    next[`${parent}/`] = '';
  }
  return next;
};

// ---------- entry detection ----------

const ENTRY_CANDIDATES = [
  'src/main.tsx', 'src/main.jsx', 'src/main.ts', 'src/main.js',
  'src/index.tsx', 'src/index.jsx', 'src/index.ts', 'src/index.js',
  'main.tsx', 'main.jsx', 'main.js', 'index.tsx', 'index.jsx', 'index.js',
  'src/App.tsx', 'src/App.jsx', 'src/App.js', 'App.tsx', 'App.jsx', 'App.js',
];

export const findEntryFile = (files) => {
  // Vite: <script type="module" src="/src/main.jsx">
  const html = files['index.html'];
  if (typeof html === 'string') {
    const match = html.match(/<script[^>]*type=["']module["'][^>]*src=["']\/?([^"']+)["']/i)
      || html.match(/<script[^>]*src=["']\/?([^"']+)["'][^>]*type=["']module["']/i);
    if (match && files[match[1]] !== undefined) {
      return match[1];
    }
  }

  return ENTRY_CANDIDATES.find((candidate) => files[candidate] !== undefined)
    || Object.keys(files).find((key) => /\.(jsx|tsx)$/.test(key))
    || null;
};

export const findDefaultOpenFile = (files) => (
  ['src/App.tsx', 'src/App.jsx', 'src/App.js', 'App.jsx', 'App.js'].find((candidate) => files[candidate] !== undefined)
  || findEntryFile(files)
  || Object.keys(files).find((key) => !isFolderKey(key))
  || null
);

// ---------- legacy single-file rooms ----------

const REACT_HOOKS = [
  'Fragment', 'useCallback', 'useContext', 'useDebugValue', 'useDeferredValue', 'useEffect', 'useId',
  'useImperativeHandle', 'useLayoutEffect', 'useMemo', 'useReducer', 'useRef', 'useState', 'useTransition',
];

// Converts the old { react, reactCss } room format into a project.
export const legacyToProjectFiles = (reactSource = '', cssSource = '') => {
  const body = reactSource
    .replace(/^\s*import\s.+?;?\s*$/gm, '')
    .replace(/^\s*export\s+default\s+/gm, '')
    .trim() || 'function App() {\n  return <div />;\n}';

  const destructuresReact = /=\s*React\s*;/.test(body);
  const usedHooks = destructuresReact ? [] : REACT_HOOKS.filter((name) => new RegExp(`\\b${name}\\b`).test(body));
  const reactImport = usedHooks.length
    ? `import React, { ${usedHooks.join(', ')} } from 'react';`
    : "import React from 'react';";
  const hasRenderCall = /ReactDOM\.createRoot|ReactDOM\.render|createRoot\s*\(/.test(body);

  if (hasRenderCall) {
    return {
      'src/index.jsx': `${reactImport}\nimport ReactDOM from 'react-dom';\nimport { createRoot } from 'react-dom/client';\nimport './styles.css';\n\n${body}\n`,
      'src/styles.css': cssSource,
    };
  }

  return {
    'src/App.jsx': `${reactImport}\nimport './styles.css';\n\n${body}\n\nexport default App;\n`,
    'src/index.jsx': "import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App';\n\ncreateRoot(document.getElementById('root')).render(<App />);\n",
    'src/styles.css': cssSource,
  };
};

export const parseProjectFiles = (raw) => {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export const hasProjectFiles = (files) => Boolean(files && Object.keys(files).some((key) => !isFolderKey(key)));

export const serializeProjectFiles = (files) => JSON.stringify(files || {});
