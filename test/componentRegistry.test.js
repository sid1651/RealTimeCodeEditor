const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const {
  allocateComponentCode,
  baseComponentCode,
  buildComponentPackage,
  parseComponentCode,
  slugify,
} = require('../utils/componentRegistry');
const { createRegistryRouter } = require('../routes/registryRoutes');
const cli = require('../packages/kodikos/lib/cli');

const get = (obj, key) => key.split('.').reduce((value, part) => value?.[part], obj);

// A stand-in for the Room model: findOne(filter).populate() over plain objects.
const fakeRoomModel = (rooms) => {
  const updates = [];
  return {
    updates,
    findOne(filter) {
      const found = rooms.find((room) => Object.entries(filter).every(([key, value]) => get(room, key) === value));
      return { populate: async () => found || null };
    },
    async updateOne(filter, update) { updates.push({ filter, update }); },
  };
};

const listedRoom = (overrides = {}) => ({
  _id: 'id1',
  roomId: 'room-abc123',
  title: 'Dashboard',
  language: 'react',
  owner: { name: 'Siddhu', email: 'private@example.com' },
  code: { reactFiles: JSON.stringify({ 'src/App.jsx': 'export default 1;', 'src/styles.css': 'a{}', 'src/empty/': '' }) },
  community: { component: { isListed: true, code: 'dashboard/siddhu', framework: 'react', dependencies: ['recharts'] } },
  ...overrides,
});

const startServer = async (Room, ensureComponentCode) => {
  const app = express();
  app.use('/api/registry', createRegistryRouter({ Room, ensureComponentCode, siteUrl: 'https://kodikos.example' }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  return { server, base: `http://127.0.0.1:${server.address().port}` };
};

test('slugify and baseComponentCode make readable name/author codes', () => {
  assert.equal(slugify('  Sales Dashboard!! v2 ', 'x'), 'sales-dashboard-v2');
  assert.equal(slugify('Café Déjà', 'x'), 'cafe-deja');
  assert.equal(slugify('!!!', 'fallback'), 'fallback');
  assert.equal(slugify('a'.repeat(60), 'x').length, 40);
  assert.equal(baseComponentCode('Dashboard', 'Siddhu'), 'dashboard/siddhu');
  assert.equal(baseComponentCode('', ''), 'component/creator');
});

test('parseComponentCode accepts name/author only', () => {
  assert.equal(parseComponentCode(' Dashboard/Sid1651/ '), 'dashboard/sid1651');
  assert.equal(parseComponentCode('dashboard'), null);
  assert.equal(parseComponentCode('a/b/c'), null);
  assert.equal(parseComponentCode('../etc'), null);
  assert.equal(parseComponentCode('dash board/x'), null);
});

test('allocateComponentCode skips codes that are taken', async () => {
  const taken = new Set(['dashboard/siddhu', 'dashboard-2/siddhu']);
  assert.equal(await allocateComponentCode('Dashboard', 'Siddhu', async (c) => taken.has(c)), 'dashboard-3/siddhu');
  assert.equal(await allocateComponentCode('Navbar', 'Siddhu', async (c) => taken.has(c)), 'navbar/siddhu');
});

test('buildComponentPackage lists files, drops folders and private fields', () => {
  const pkg = buildComponentPackage(listedRoom(), { siteUrl: 'https://kodikos.example/' });
  assert.deepEqual(pkg.files.map((f) => f.path), ['src/App.jsx', 'src/styles.css']);
  assert.equal(pkg.installCommand, 'npx kodikos add dashboard/siddhu');
  assert.equal(pkg.url, 'https://kodikos.example/community/components/room-abc123');
  assert.equal(pkg.author, 'Siddhu');
  assert.ok(!JSON.stringify(pkg).includes('private@example.com'));

  const vanilla = buildComponentPackage({ roomId: 'r', title: 'T', language: 'vanilla', code: { html: '<p/>', css: '', javascript: '' }, community: { component: { code: 't/a' } } });
  assert.deepEqual(vanilla.files.map((f) => f.path), ['index.html', 'script.js', 'style.css']);
});

test('registry serves published components by code or room id, and nothing else', async () => {
  const Room = fakeRoomModel([
    listedRoom(),
    listedRoom({ _id: 'id2', roomId: 'room-hidden1', community: { component: { isListed: false, code: 'secret/siddhu' } } }),
  ]);
  const { server, base } = await startServer(Room);
  try {
    let res = await fetch(`${base}/api/registry/components/Dashboard/Siddhu`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.component.code, 'dashboard/siddhu');
    assert.equal(body.component.files.length, 2);

    res = await fetch(`${base}/api/registry/components/room-abc123`);
    assert.equal(res.status, 200);

    res = await fetch(`${base}/api/registry/components/secret/siddhu`);
    assert.equal(res.status, 404);
    res = await fetch(`${base}/api/registry/components/room-hidden1`);
    assert.equal(res.status, 404);
    res = await fetch(`${base}/api/registry/components/bad%20code/x`);
    assert.equal(res.status, 400);
    res = await fetch(`${base}/api/registry/components/x`);
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('registry gives an install code to a listed component that has none yet', async () => {
  const room = listedRoom({ community: { component: { isListed: true, framework: 'react' } } });
  const Room = fakeRoomModel([room]);
  const ensure = async (r) => { r.community.component.code = 'dashboard/siddhu'; return true; };
  const { server, base } = await startServer(Room, ensure);
  try {
    const res = await fetch(`${base}/api/registry/components/room-abc123`);
    assert.equal((await res.json()).component.code, 'dashboard/siddhu');
    assert.equal(Room.updates.length, 1);
  } finally {
    server.close();
  }
});

test('cli resolves codes, links and room ids', () => {
  assert.equal(cli.resolveCode('Dashboard/Sid1651'), 'components/dashboard/sid1651');
  assert.equal(cli.resolveCode('kodikos/dashboard/sid1651'), 'components/dashboard/sid1651');
  assert.equal(cli.resolveCode('https://kodikos.onrender.com/community/components/room-abc123'), 'components/room-abc123');
  assert.equal(cli.resolveCode('room-abc123'), 'components/room-abc123');
  assert.throws(() => cli.resolveCode('a/b/c'));
  assert.throws(() => cli.resolveCode('../x'));
});

test('cli refuses paths outside the target folder', () => {
  const root = path.resolve('/tmp/x');
  assert.equal(cli.safeTarget(root, 'src/App.jsx'), path.join(root, 'src/App.jsx'));
  assert.equal(cli.safeTarget(root, '../evil.js'), null);
  assert.equal(cli.safeTarget(root, '/etc/passwd'), null);
  assert.equal(cli.safeTarget(root, 'C:/x'), null);
});

test('npx kodikos add downloads a component into the project', async () => {
  const Room = fakeRoomModel([listedRoom()]);
  const { server, base } = await startServer(Room);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kodikos-cli-'));
  const lines = [];
  const errors = [];
  const io = { cwd, env: { KODIKOS_API_URL: base }, log: (l) => lines.push(l), error: (l) => errors.push(l) };
  try {
    assert.equal(await cli.run(['add', 'dashboard/siddhu'], io), 0, errors.join('\n'));
    assert.equal(fs.readFileSync(path.join(cwd, 'kodikos/dashboard/src/App.jsx'), 'utf8'), 'export default 1;');
    assert.match(lines.join('\n'), /npm install recharts/);

    // A second add keeps the user's edits unless --overwrite is given.
    fs.writeFileSync(path.join(cwd, 'kodikos/dashboard/src/App.jsx'), 'mine');
    assert.equal(await cli.run(['add', 'dashboard/siddhu'], io), 0);
    assert.equal(fs.readFileSync(path.join(cwd, 'kodikos/dashboard/src/App.jsx'), 'utf8'), 'mine');
    assert.equal(await cli.run(['add', 'dashboard/siddhu', '--overwrite', '--dir', 'ui'], io), 0);
    assert.ok(fs.existsSync(path.join(cwd, 'ui/src/styles.css')));

    assert.equal(await cli.run(['add', 'nope/siddhu'], io), 1);
    assert.match(errors.join('\n'), /No published component/);
    assert.equal(await cli.run(['info', 'dashboard/siddhu'], io), 0);
  } finally {
    server.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
