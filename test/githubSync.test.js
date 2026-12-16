const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { createComposioClient } = require('../utils/composio');
const {
  buildRoomCode,
  detectLanguage,
  parseRepoInput,
  pickEntry,
  pushFiles,
  readRepository,
  roomToCommitFiles,
  createGitHub,
} = require('../utils/githubSync');
const { createGitHubSyncRouter } = require('../routes/githubSyncRoutes');

// ---------- A tiny in-memory GitHub, reached through a fake Composio proxy ----------

const sha = (() => { let n = 0; return (prefix) => `${prefix}${(n += 1).toString(16).padStart(6, '0')}`; })();

const createFakeGitHub = ({ login = 'octo' } = {}) => {
  const repos = new Map(); // "owner/name" → { info, refs: Map, commits: Map, trees: Map, blobs: Map }
  const calls = [];

  const addRepo = (fullName, { files = null, defaultBranch = 'main', push = true, isPrivate = true } = {}) => {
    const [owner, name] = fullName.split('/');
    const repo = {
      info: { name, full_name: fullName, owner: { login: owner }, private: isPrivate, default_branch: defaultBranch, html_url: `https://github.com/${fullName}`, permissions: { push } },
      refs: new Map(), commits: new Map(), trees: new Map(), blobs: new Map(),
    };
    repos.set(fullName, repo);
    if (files) {
      const treeSha = writeTree(repo, null, Object.entries(files).map(([path, content]) => ({ path, content })));
      const commitSha = sha('c');
      repo.commits.set(commitSha, { sha: commitSha, tree: { sha: treeSha }, parents: [], message: 'init' });
      repo.refs.set(defaultBranch, commitSha);
    }
    return repo;
  };

  function writeTree(repo, baseSha, entries) {
    const files = new Map(baseSha ? repo.trees.get(baseSha) : []);
    for (const entry of entries) {
      let blobSha = entry.sha;
      if (entry.content !== undefined) {
        blobSha = sha('b');
        repo.blobs.set(blobSha, Buffer.from(entry.content, 'utf8').toString('base64'));
      }
      files.set(entry.path, blobSha);
    }
    // Same content → same sha, like git.
    const key = JSON.stringify([...files.entries()].sort().map(([p, s]) => [p, Buffer.from(repo.blobs.get(s), 'base64').toString('base64')]));
    for (const [existing, map] of repo.trees) {
      const other = JSON.stringify([...map.entries()].sort().map(([p, s]) => [p, Buffer.from(repo.blobs.get(s), 'base64').toString('base64')]));
      if (other === key) return existing;
    }
    const treeSha = sha('t');
    repo.trees.set(treeSha, files);
    return treeSha;
  }

  const filesAt = (fullName, branch) => {
    const repo = repos.get(fullName);
    const commit = repo.commits.get(repo.refs.get(branch));
    const out = {};
    for (const [path, blobSha] of repo.trees.get(commit.tree.sha)) out[path] = Buffer.from(repo.blobs.get(blobSha), 'base64').toString('utf8');
    return out;
  };

  const handle = (method, endpoint, body) => {
    const [path, query = ''] = endpoint.split('?');
    if (method === 'GET' && path === '/user') return [200, { login }];
    if (method === 'GET' && path === '/user/repos') return [200, [...repos.values()].map((r) => r.info)];
    if (method === 'POST' && path === '/user/repos') {
      const full = `${login}/${body.name}`;
      if (repos.has(full)) return [422, { message: 'Repository creation failed.', errors: [{ message: 'name already exists on this account' }] }];
      const repo = addRepo(full, { files: body.auto_init ? { 'README.md': `# ${body.name}\n` } : null, isPrivate: body.private });
      return [201, repo.info];
    }
    const m = path.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
    if (!m) return [404, { message: 'Not Found' }];
    const repo = repos.get(`${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`);
    if (!repo) return [404, { message: 'Not Found' }];
    const rest = m[3] || '';
    const empty = repo.refs.size === 0;
    if (method === 'GET' && rest === '') return [200, repo.info];
    if (method === 'GET' && rest === '/branches') return empty ? [404, { message: 'Not Found' }] : [200, [...repo.refs.keys()].map((name) => ({ name }))];
    let r;
    if (method === 'GET' && (r = rest.match(/^\/git\/ref\/heads\/(.+)$/))) {
      if (empty) return [409, { message: 'Git Repository is empty.' }];
      const head = repo.refs.get(decodeURIComponent(r[1]));
      return head ? [200, { object: { sha: head } }] : [404, { message: 'Not Found' }];
    }
    if (method === 'GET' && (r = rest.match(/^\/git\/commits\/(.+)$/))) return [200, repo.commits.get(r[1])];
    if (method === 'GET' && (r = rest.match(/^\/git\/trees\/(.+)$/))) {
      const tree = repo.trees.get(r[1]);
      return [200, { truncated: false, tree: [...tree.entries()].map(([p, s]) => ({ path: p, sha: s, type: 'blob', mode: '100644', size: Buffer.from(repo.blobs.get(s), 'base64').length })) }];
    }
    if (method === 'GET' && (r = rest.match(/^\/git\/blobs\/(.+)$/))) return [200, { content: repo.blobs.get(r[1]), encoding: 'base64' }];
    if (method === 'POST' && rest === '/git/blobs') {
      const s = sha('b');
      repo.blobs.set(s, body.content);
      return [201, { sha: s }];
    }
    if (method === 'POST' && rest === '/git/trees') return [201, { sha: writeTree(repo, body.base_tree, body.tree) }];
    if (method === 'POST' && rest === '/git/commits') {
      const s = sha('c');
      repo.commits.set(s, { sha: s, tree: { sha: body.tree }, parents: body.parents, message: body.message });
      return [201, { sha: s }];
    }
    if (method === 'PATCH' && (r = rest.match(/^\/git\/refs\/heads\/(.+)$/))) {
      const name = decodeURIComponent(r[1]);
      const commit = repo.commits.get(body.sha);
      if (!commit.parents.includes(repo.refs.get(name))) return [422, { message: 'Update is not a fast forward' }];
      repo.refs.set(name, body.sha);
      return [200, {}];
    }
    if (method === 'POST' && rest === '/git/refs') {
      repo.refs.set(body.ref.replace('refs/heads/', ''), body.sha);
      return [201, {}];
    }
    if (method === 'PUT' && (r = rest.match(/^\/contents\/(.+)$/))) {
      const treeSha = writeTree(repo, null, [{ path: decodeURIComponent(r[1]), content: Buffer.from(body.content, 'base64').toString('utf8') }]);
      const s = sha('c');
      repo.commits.set(s, { sha: s, tree: { sha: treeSha }, parents: [], message: body.message });
      repo.refs.set(body.branch, s);
      return [201, { commit: { sha: s } }];
    }
    return [404, { message: `Not Found: ${method} ${endpoint}` }];
  };

  const client = {
    connections: [{ id: 'ca_gh', toolkit: 'github', status: 'ACTIVE', createdAt: '2026-01-01' }],
    listConnections: async (userId, { toolkits } = {}) => client.connections
      .filter((item) => item.owner === undefined || item.owner === userId)
      .filter((item) => !toolkits || toolkits.includes(item.toolkit)),
    proxy: async ({ userId, connectedAccountId, method, endpoint, body }) => {
      calls.push({ userId, connectedAccountId, method, endpoint, body });
      const [status, data] = handle(method, endpoint, body);
      return { status, data, headers: {} };
    },
  };
  return { client, addRepo, filesAt, repos, calls };
};

const reactRoom = (files) => ({ language: 'react', code: { reactFiles: JSON.stringify(files) } });

// ---------- Units ----------

test('parseRepoInput reads names, URLs and branch links', () => {
  assert.deepEqual(parseRepoInput('octo/app'), { owner: 'octo', repo: 'app', branch: '' });
  assert.deepEqual(parseRepoInput('https://github.com/octo/app.git'), { owner: 'octo', repo: 'app', branch: '' });
  assert.deepEqual(parseRepoInput('github.com/octo/app/tree/feature/x'), { owner: 'octo', repo: 'app', branch: 'feature/x' });
  assert.deepEqual(parseRepoInput('git@github.com:octo/app.git'), { owner: 'octo', repo: 'app', branch: '' });
  assert.equal(parseRepoInput('octo'), null);
  assert.equal(parseRepoInput('octo/../x'), null);
  assert.equal(parseRepoInput('https://gitlab.com/octo/app/blob/x'), null);
});

test('roomToCommitFiles covers every room shape and turns images into base64', () => {
  const react = roomToCommitFiles(reactRoom({ 'src/App.jsx': 'x', 'src/empty/': '', 'logo.png': 'data:image/png;base64,AAAA' }));
  assert.deepEqual(react, [{ path: 'logo.png', base64: 'AAAA' }, { path: 'src/App.jsx', text: 'x' }]);
  const web = roomToCommitFiles({ language: 'vanilla', code: { html: '<p>', css: 'p{}', javascript: '1' } });
  assert.deepEqual(web.map((f) => f.path), ['index.html', 'script.js', 'style.css']);
  const py = roomToCommitFiles({ language: 'python', code: { python: 'print(1)' } });
  assert.deepEqual(py, [{ path: 'main.py', text: 'print(1)' }]);
});

test('detectLanguage and pickEntry choose the room type and the file to run', () => {
  assert.equal(detectLanguage(['package.json', 'src/main.js'], '{"dependencies":{"react":"^19"}}'), 'react');
  assert.equal(detectLanguage(['a.py', 'b.py', 'x.c']), 'python');
  assert.equal(detectLanguage(['src/a.cpp', 'include/a.hpp', 'b.c']), 'cpp');
  assert.equal(detectLanguage(['index.html', 'app.js']), 'vanilla');
  assert.equal(detectLanguage(['README.md']), null);
  assert.equal(pickEntry('python', { 'lib/x.py': '', 'app/run.py': "if __name__ == '__main__':\n  pass" }), 'app/run.py');
  assert.equal(pickEntry('c', { 'src/util.c': '', 'src/main.c': 'int main(void){}' }), 'src/main.c');
  const web = buildRoomCode('vanilla', { 'docs/index.html': 'd', 'index.html': 'root', 'css/style.css': 's', 'js/app.js': 'j', 'README.md': 'r' });
  assert.deepEqual(web.code, { html: 'root', css: 's', javascript: 'j' });
});

test('Composio proxy sends user_id with the connected account and passes GitHub status through', async () => {
  const sent = [];
  const fetchImpl = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: { message: 'Not Found' }, status: 404, headers: {} }) };
  };
  const client = createComposioClient({ apiKey: 'k', fetchImpl });
  const gh = createGitHub({ client, userId: 'u1', connectionId: 'ca_1' });
  await assert.rejects(gh('GET', '/repos/a/b'), (error) => error.status === 404 && /Not Found/.test(error.message));
  assert.ok(sent[0].url.endsWith('/tools/execute/proxy'));
  assert.deepEqual(sent[0].body, { endpoint: '/repos/a/b', method: 'GET', connected_account_id: 'ca_1', user_id: 'u1' });
});

// ---------- Push and import against the fake GitHub ----------

test('pushFiles commits on top of the branch, keeps or removes other files, and skips no-op pushes', async () => {
  const fake = createFakeGitHub();
  fake.addRepo('octo/site', { files: { 'README.md': 'hi', 'old.txt': 'old' } });
  const gh = createGitHub({ client: fake.client, userId: 'u1', connectionId: 'ca_gh' });
  const files = [{ path: 'src/App.jsx', text: 'app' }, { path: 'logo.png', base64: Buffer.from('PNG').toString('base64') }];

  const first = await pushFiles(gh, { owner: 'octo', repo: 'site', branch: '', message: 'one', files });
  assert.equal(first.branch, 'main');
  assert.equal(first.unchanged, false);
  assert.match(first.commitUrl, /^https:\/\/github\.com\/octo\/site\/commit\/c/);
  assert.deepEqual(Object.keys(fake.filesAt('octo/site', 'main')).sort(), ['README.md', 'logo.png', 'old.txt', 'src/App.jsx']);

  const again = await pushFiles(gh, { owner: 'octo', repo: 'site', branch: 'main', message: 'two', files });
  assert.equal(again.unchanged, true);

  await pushFiles(gh, { owner: 'octo', repo: 'site', branch: 'main', message: 'three', files, replace: true });
  assert.deepEqual(Object.keys(fake.filesAt('octo/site', 'main')).sort(), ['logo.png', 'src/App.jsx']);

  // A new branch starts from the default branch.
  await pushFiles(gh, { owner: 'octo', repo: 'site', branch: 'kodikos/test', message: 'four', files: [{ path: 'new.txt', text: 'n' }] });
  assert.ok(fake.filesAt('octo/site', 'kodikos/test')['new.txt']);
  assert.equal(fake.filesAt('octo/site', 'main')['new.txt'], undefined);
});

test('pushFiles makes the first commit of an empty repository', async () => {
  const fake = createFakeGitHub();
  fake.addRepo('octo/empty');
  const gh = createGitHub({ client: fake.client, userId: 'u1', connectionId: 'ca_gh' });
  await pushFiles(gh, { owner: 'octo', repo: 'empty', message: 'init', files: [{ path: 'a.py', text: 'a' }, { path: 'b.py', text: 'b' }] });
  assert.deepEqual(fake.filesAt('octo/empty', 'main'), { 'a.py': 'a', 'b.py': 'b' });
});

test('pushFiles refuses repositories the account cannot push to', async () => {
  const fake = createFakeGitHub();
  fake.addRepo('other/lib', { files: { a: 'a' }, push: false });
  const gh = createGitHub({ client: fake.client, userId: 'u1', connectionId: 'ca_gh' });
  await assert.rejects(pushFiles(gh, { owner: 'other', repo: 'lib', message: 'x', files: [{ path: 'a', text: 'b' }] }), (e) => e.status === 403);
});

test('readRepository skips dependencies, lock files and secrets, and detects React', async () => {
  const fake = createFakeGitHub();
  fake.addRepo('octo/app', { files: {
    'package.json': '{"dependencies":{"react":"19"}}',
    'package-lock.json': '{}',
    'src/App.jsx': 'export default 1',
    'node_modules/x/index.js': 'x',
    '.env': 'SECRET=1',
    'tool.exe': 'bin',
  } });
  const gh = createGitHub({ client: fake.client, userId: 'u1', connectionId: 'ca_gh' });
  const result = await readRepository(gh, { owner: 'octo', repo: 'app', language: 'auto' });
  assert.equal(result.language, 'react');
  assert.deepEqual(Object.keys(result.files), ['package.json', 'src/App.jsx']);
  assert.equal(result.stats.skippedSecrets, 1);
  await assert.rejects(readRepository(gh, { owner: 'octo', repo: 'app', branch: 'nope' }), (e) => e.status === 404);
});

// ---------- Routes ----------

const startApp = async ({ fake, rooms, user = { _id: 'u1', id: 'u1', name: 'Ana', email: 'ana@example.com' }, getClient } = {}) => {
  const app = express();
  app.use(express.json());
  app.use('/api/github', createGitHubSyncRouter({
    getClient: getClient || (() => fake.client),
    auth: (req, res, next) => { req.user = user; next(); },
    rooms,
  }));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/github`;
  const call = async (method, path, body) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { call, close: () => new Promise((resolve) => server.close(resolve)) };
};

const roomStore = (initial = []) => {
  const list = [...initial];
  return {
    list,
    findByRoomId: async (roomId) => list.find((room) => room.roomId === roomId) || null,
    create: async (doc) => { list.push(doc); return doc; },
  };
};

test('routes send the user to /connectors when GitHub is not connected', async () => {
  const fake = createFakeGitHub();
  fake.client.connections = [{ id: 'ca_old', toolkit: 'github', status: 'EXPIRED' }];
  const app = await startApp({ fake, rooms: roomStore() });
  try {
    const status = await app.call('GET', '/status');
    assert.deepEqual(status.body, { configured: true, connected: false, connectUrl: '/connectors' });
    const push = await app.call('POST', '/rooms/r1/push', { message: 'x', owner: 'a', repo: 'b' });
    assert.equal(push.status, 409);
    assert.equal(push.body.code, 'github_not_connected');
    assert.equal(push.body.connectUrl, '/connectors');
  } finally {
    await app.close();
  }
});

test('routes report an unconfigured server', async () => {
  const app = await startApp({ getClient: () => null, rooms: roomStore() });
  try {
    assert.deepEqual((await app.call('GET', '/status')).body, { configured: false, connected: false });
    assert.equal((await app.call('POST', '/import', { repo: 'a/b' })).status, 503);
  } finally {
    await app.close();
  }
});

test('push route creates a repository and only lets people with room access push', async () => {
  const fake = createFakeGitHub({ login: 'ana-gh' });
  const rooms = roomStore([
    { roomId: 'mine', owner: 'u1', privacy: 'private', collaborators: [], ...reactRoom({ 'src/App.jsx': 'hello' }) },
    { roomId: 'theirs', owner: 'u2', privacy: 'private', collaborators: [{ user: 'u3' }], ...reactRoom({ 'a.js': '1' }) },
  ]);
  const app = await startApp({ fake, rooms });
  try {
    const status = await app.call('GET', '/status');
    assert.deepEqual(status.body, { configured: true, connected: true, login: 'ana-gh' });

    const denied = await app.call('POST', '/rooms/theirs/push', { message: 'x', create: { name: 'nope' } });
    assert.equal(denied.status, 403);
    assert.equal(fake.repos.has('ana-gh/nope'), false);

    assert.equal((await app.call('POST', '/rooms/missing/push', { message: 'x', create: { name: 'r' } })).status, 404);
    assert.equal((await app.call('POST', '/rooms/mine/push', { message: '  ', create: { name: 'r' } })).status, 400);
    assert.equal((await app.call('POST', '/rooms/mine/push', { message: 'x', create: { name: 'bad name!' } })).status, 400);

    const pushed = await app.call('POST', '/rooms/mine/push', { message: 'First push', create: { name: 'my-room', private: true } });
    assert.equal(pushed.status, 201);
    assert.equal(pushed.body.created, true);
    assert.equal(pushed.body.owner, 'ana-gh');
    assert.deepEqual(fake.filesAt('ana-gh/my-room', 'main'), { 'README.md': '# my-room\n', 'src/App.jsx': 'hello' });
    // Every GitHub call used the user's own connection.
    assert.ok(fake.calls.every((call) => call.userId === 'u1' && call.connectedAccountId === 'ca_gh'));

    const duplicate = await app.call('POST', '/rooms/mine/push', { message: 'x', create: { name: 'my-room' } });
    assert.equal(duplicate.status, 422);

    const repos = await app.call('GET', '/repos');
    assert.equal(repos.body.items[0].fullName, 'ana-gh/my-room');
    const branches = await app.call('GET', '/repos/ana-gh/my-room/branches');
    assert.deepEqual(branches.body.items, ['main']);
  } finally {
    await app.close();
  }
});

test('import route makes a room of the detected type, owned by the user', async () => {
  const fake = createFakeGitHub();
  fake.addRepo('octo/algos', { files: { 'README.md': '# a', 'solver/run.py': "if __name__ == '__main__':\n    print(1)\n", 'solver/util.py': 'x = 1' } });
  fake.addRepo('octo/tiny', { files: { 'notes.txt': 'n' } });
  const rooms = roomStore();
  const app = await startApp({ fake, rooms });
  try {
    const bad = await app.call('POST', '/import', { repo: 'not a repo' });
    assert.equal(bad.status, 400);

    const unknown = await app.call('POST', '/import', { repo: 'octo/tiny' });
    assert.equal(unknown.status, 422);

    const result = await app.call('POST', '/import', { repo: 'https://github.com/octo/algos' });
    assert.equal(result.status, 201);
    assert.equal(result.body.language, 'python');
    assert.equal(result.body.entry, 'solver/run.py');
    assert.match(result.body.room.path, /^\/python-room\//);
    const room = rooms.list[0];
    assert.equal(room.owner, 'u1');
    assert.equal(room.title, 'algos');
    assert.equal(room.code.projectEntry, 'solver/run.py');
    assert.deepEqual(Object.keys(JSON.parse(room.code.projectFiles)), ['README.md', 'solver/run.py', 'solver/util.py']);

    const asWeb = await app.call('POST', '/import', { repo: 'octo/tiny', language: 'vanilla' });
    assert.equal(asWeb.status, 422, 'a web room needs an html, css or js file');
  } finally {
    await app.close();
  }
});
