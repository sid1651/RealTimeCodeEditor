const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');

const { McpAuthRequest, McpClient, McpToken } = require('../models/McpAuth');
const Room = require('../models/Room');
const User = require('../models/User');
const {
  createPersonalToken,
  createProvider,
  decideAuthorizationRequest,
  describeAuthorizationRequest,
  hashToken,
} = require('../mcp/oauthProvider');
const { createRoomService, ToolError } = require('../mcp/roomService');
const { createMcpServer } = require('../mcp/server');

// Lightweight Mongoose model stubs so tests run hermetically without MongoDB.
const createQuery = (value) => {
  const query = {
    sort() { return query; },
    limit() { return query; },
    select() { return query; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
  return query;
};

const withStubs = async (patches, fn) => {
  const restores = patches.map(([obj, key, replacement]) => {
    const original = obj[key];
    obj[key] = replacement;
    return () => { obj[key] = original; };
  });
  try {
    return await fn();
  } finally {
    restores.reverse().forEach((restore) => restore());
  }
};

test('OAuth provider supports dynamic registration, consent, PKCE code exchange, replay revocation, refresh rotation, and PATs', async () => {
  const clients = [];
  const authRequests = [];
  const tokens = [];

  const matches = (row, filter = {}) => Object.entries(filter).every(([key, expected]) => {
    const val = row[key];
    if (expected && typeof expected === 'object' && !Array.isArray(expected) && !(expected instanceof Date)) {
      if ('$in' in expected) return expected.$in.includes(val);
      if ('$gt' in expected) return val > expected.$gt;
    }
    return String(val) === String(expected);
  });

  await withStubs([
    [McpClient, 'create', async (doc) => { clients.push(doc); return doc; }],
    [McpClient, 'findOne', (filter) => createQuery(clients.find((c) => matches(c, filter)) || null)],
    [McpAuthRequest, 'create', async (doc) => {
      const row = { status: 'pending', ...doc };
      authRequests.push(row);
      return row;
    }],
    [McpAuthRequest, 'findOne', (filter) => createQuery(authRequests.find((r) => matches(r, filter)) || null)],
    [McpAuthRequest, 'findOneAndUpdate', (filter, update) => {
      const row = authRequests.find((r) => matches(r, filter));
      if (!row) return createQuery(null);
      Object.assign(row, update.$set);
      return createQuery({ ...row });
    }],
    [McpToken, 'create', async (doc) => {
      const row = { _id: crypto.randomUUID(), usedAt: null, revokedAt: null, lastUsedAt: null, ...doc };
      tokens.push(row);
      return row;
    }],
    [McpToken, 'insertMany', async (docs) => {
      const created = docs.map((d) => ({ _id: crypto.randomUUID(), usedAt: null, revokedAt: null, lastUsedAt: null, ...d }));
      tokens.push(...created);
      return created;
    }],
    [McpToken, 'findOne', (filter) => createQuery(tokens.find((t) => matches(t, filter)) || null)],
    [McpToken, 'findOneAndUpdate', (filter, update, opts) => {
      const row = tokens.find((t) => matches(t, filter));
      if (!row) return createQuery(null);
      const before = { ...row };
      Object.assign(row, update.$set);
      return createQuery(opts?.new === false ? before : { ...row });
    }],
    [McpToken, 'updateOne', async (filter, update) => {
      const row = tokens.find((t) => matches(t, filter));
      if (row && update.$set) Object.assign(row, update.$set);
      return { modifiedCount: row ? 1 : 0 };
    }],
    [McpToken, 'updateMany', async (filter, update) => {
      let modifiedCount = 0;
      tokens.forEach((row) => {
        if (matches(row, filter)) {
          Object.assign(row, update.$set);
          modifiedCount += 1;
        }
      });
      return { modifiedCount };
    }],
  ], async () => {
    const provider = createProvider({ consentUrl: () => 'http://localhost:3000/connect/authorize' });
    const client = { client_id: 'cid-1', client_name: 'Claude Code', redirect_uris: ['http://127.0.0.1:4321/cb'] };
    await provider.clientsStore.registerClient(client);
    assert.equal((await provider.clientsStore.getClient('cid-1')).client_name, 'Claude Code');

    let redirectedTo = '';
    const res = { redirect(_status, url) { redirectedTo = url; } };
    await provider.authorize(client, {
      redirectUri: 'http://127.0.0.1:4321/cb',
      codeChallenge: 'challenge-abc',
      state: 'xyz',
      scopes: ['rooms:read', 'rooms:write', 'ignored:scope'],
      resource: new URL('http://localhost:5001/mcp'),
    }, res);

    const requestId = new URL(redirectedTo).searchParams.get('request');
    assert.ok(requestId);
    const described = await describeAuthorizationRequest(requestId);
    assert.equal(described.clientName, 'Claude Code');
    assert.deepEqual(described.scopes, ['rooms:read', 'rooms:write']);

    const { redirectUrl } = await decideAuthorizationRequest({ requestId, userId: 'user-1', approve: true });
    const code = new URL(redirectUrl).searchParams.get('code');
    assert.ok(code.startsWith('kdk_code_'));
    assert.equal(await provider.challengeForAuthorizationCode(client, code), 'challenge-abc');

    const pair = await provider.exchangeAuthorizationCode(client, code, undefined, 'http://127.0.0.1:4321/cb');
    assert.ok(pair.access_token.startsWith('kdk_at_'));
    assert.ok(pair.refresh_token.startsWith('kdk_rt_'));

    const authInfo = await provider.verifyAccessToken(pair.access_token);
    assert.equal(authInfo.extra.userId, 'user-1');
    assert.deepEqual(authInfo.scopes, ['rooms:read', 'rooms:write']);

    // Refresh rotation narrows scopes and rejects invalid scopes.
    const rotated = await provider.exchangeRefreshToken(client, pair.refresh_token, ['rooms:read']);
    assert.equal(rotated.scope, 'rooms:read');
    const pair2 = await provider.exchangeRefreshToken(client, rotated.refresh_token);
    await assert.rejects(() => provider.exchangeRefreshToken(client, pair2.refresh_token, ['unknown:scope']), /scope/);

    // Code replay revokes the grant's issued tokens.
    const { redirectUrl: redirectUrl2 } = await (async () => {
      let url2 = '';
      await provider.authorize(client, {
        redirectUri: 'http://127.0.0.1:4321/cb',
        codeChallenge: 'challenge-def',
        scopes: ['rooms:read'],
      }, { redirect(_s, u) { url2 = u; } });
      const reqId2 = new URL(url2).searchParams.get('request');
      return decideAuthorizationRequest({ requestId: reqId2, userId: 'user-1', approve: true });
    })();
    const code2 = new URL(redirectUrl2).searchParams.get('code');
    const pair3 = await provider.exchangeAuthorizationCode(client, code2, undefined, 'http://127.0.0.1:4321/cb');
    await assert.rejects(() => provider.exchangeAuthorizationCode(client, code2, undefined, 'http://127.0.0.1:4321/cb'), /already used/);
    await assert.rejects(() => provider.verifyAccessToken(pair3.access_token), /revoked/);

    // Personal access token works and can be verified.
    const pat = await createPersonalToken({ userId: 'user-2', name: '  Laptop Codex  ', days: 30 });
    assert.equal(pat.record.name, 'Laptop Codex');
    const patAuth = await provider.verifyAccessToken(pat.token);
    assert.equal(patAuth.extra.userId, 'user-2');
    assert.equal(tokens.some((t) => t.tokenHash === hashToken(pat.token)), true);
  });
});

const makeRoomDoc = (data) => ({
  ...data,
  markModified() {},
  async save() { return this; },
});

test('roomService reads, searches, writes, edits, renames, deletes, and broadcasts Socket.IO events', async () => {
  const emitted = [];
  const io = {
    of(namespace) {
      return {
        to(roomId) {
          return {
            emit(event, payload) {
              emitted.push({ namespace, roomId, event, payload });
            },
          };
        },
      };
    },
  };


  const reactRoom = makeRoomDoc({
    roomId: 'room-react',
    title: 'Landing Page',
    language: 'react',
    privacy: 'private',
    owner: { toString: () => 'user-1' },
    collaborators: [],
    editCount: 0,
    updatedAt: new Date(),
    code: {
      reactFiles: JSON.stringify({
        'src/App.jsx': 'export default function App() {\n  return <h1>Hi</h1>;\n}\n',
        'src/logo.png': 'data:image/png;base64,AAAA',
      }),
    },
  });

  const vanillaRoom = makeRoomDoc({
    roomId: 'room-web',
    title: 'Web Sandbox',
    language: 'vanilla',
    privacy: 'private',
    owner: { toString: () => 'user-1' },
    collaborators: [],
    editCount: 0,
    updatedAt: new Date(),
    code: { html: '<h1>Hello</h1>', css: 'h1 { color: blue; }', javascript: '' },
  });

  const pythonRoom = makeRoomDoc({
    roomId: 'room-py',
    title: 'Python Project',
    language: 'python',
    privacy: 'private',
    owner: { toString: () => 'user-1' },
    collaborators: [],
    editCount: 0,
    updatedAt: new Date(),
    code: { python: 'print("hi")', pythonInput: '' },
  });

  const roomsDb = [reactRoom, vanillaRoom, pythonRoom];

  await withStubs([
    [Room, 'find', () => createQuery(roomsDb)],
    [Room, 'findOne', ({ roomId }) => createQuery(roomsDb.find((r) => r.roomId === roomId) || null)],
    [Room, 'create', async (doc) => {
      const created = makeRoomDoc({ ...doc, owner: { toString: () => String(doc.owner) }, updatedAt: new Date() });
      roomsDb.push(created);
      return created;
    }],
  ], async () => {
    const service = createRoomService({ io });

    const listed = await service.listRooms({ userId: 'user-1', appUrl: 'http://localhost:3000', query: 'landing' });
    assert.equal(listed.length, 1);
    assert.equal(listed[0].url, 'http://localhost:3000/react-studio/room-react');

    const tree = await service.getRoom({ userId: 'user-1', roomId: 'room-react', appUrl: 'http://localhost:3000' });
    assert.equal(tree.files.find((f) => f.path === 'src/logo.png').type, 'asset');

    const search = await service.searchFiles({ userId: 'user-1', roomId: 'room-react', query: '<h1>Hi</h1>' });
    assert.equal(search.matches.length, 1);
    assert.equal(search.matches[0].line, 2);

    // Edit existing react file
    const editRes = await service.editFile({
      userId: 'user-1',
      roomId: 'room-react',
      path: 'src/App.jsx',
      oldText: '<h1>Hi</h1>',
      newText: '<h1>Hello</h1>',
      agent: 'Claude Code',
    });
    assert.equal(editRes.replacements, 1);
    assert.equal(emitted.some((e) => e.namespace === '/js' && e.payload.editorType === 'react-file:src/App.jsx'), true);
    assert.equal(emitted.some((e) => e.event === 'agent-activity' && e.payload.agent === 'Claude Code'), true);

    // Reject editing binary asset
    await assert.rejects(
      () => service.editFile({ userId: 'user-1', roomId: 'room-react', path: 'src/logo.png', oldText: 'AA', newText: 'BB', agent: 'Claude' }),
      ToolError
    );

    // Write, rename, reject self-nesting, and delete
    await service.writeFile({ userId: 'user-1', roomId: 'room-react', path: 'src/ui/Card.jsx', content: 'export const Card = () => null;', agent: 'Claude' });
    await assert.rejects(
      () => service.renamePath({ userId: 'user-1', roomId: 'room-react', from: 'src/ui', to: 'src/ui/nested', agent: 'Claude' }),
      /into itself/
    );
    await service.renamePath({ userId: 'user-1', roomId: 'room-react', from: 'src/ui/Card.jsx', to: 'src/ui/Panel.jsx', agent: 'Claude' });
    const deleted = await service.deletePath({ userId: 'user-1', roomId: 'room-react', path: 'src/ui/Panel.jsx', agent: 'Claude' });
    assert.deepEqual(deleted.deleted, ['src/ui/Panel.jsx']);

    // Vanilla fixed-layout write broadcasts to /html namespace
    await service.writeFile({ userId: 'user-1', roomId: 'room-web', path: 'index.html', content: '<main>Hi</main>', agent: 'Codex' });
    assert.equal(emitted.some((e) => e.namespace === '/html' && e.payload.editorType === 'html' && e.payload.code === '<main>Hi</main>'), true);

    // Python rooms are projects: an older single-file room shows up as main.py.
    const pyTree = await service.getRoom({ userId: 'user-1', roomId: 'room-py', appUrl: 'http://localhost:3000' });
    assert.equal(pyTree.entry, 'main.py');
    assert.deepEqual(pyTree.files.map((f) => f.path), ['main.py']);
    assert.match(pyTree.editableStructure, /Python project/);

    await service.writeFile({ userId: 'user-1', roomId: 'room-py', path: 'utils/greet.py', content: 'def hi():\n    return 1\n', agent: 'Claude' });
    assert.equal(emitted.some((e) => e.payload.editorType === 'react-files' && e.payload.code.includes('utils/greet.py')), true);
    assert.equal(pythonRoom.code.python, 'print("hi")');

    // Renaming the entry file keeps it the entry, and code.python follows it.
    await service.writeFile({ userId: 'user-1', roomId: 'room-py', path: 'main.py', content: 'import utils.greet', agent: 'Claude' });
    assert.equal(pythonRoom.code.python, 'import utils.greet');
    pythonRoom.code.projectEntry = 'main.py';
    await service.renamePath({ userId: 'user-1', roomId: 'room-py', from: 'main.py', to: 'app.py', agent: 'Claude' });
    assert.equal(pythonRoom.code.projectEntry, 'app.py');
    assert.equal(emitted.some((e) => e.payload.editorType === 'project-entry' && e.payload.code === 'app.py'), true);
    assert.equal(pythonRoom.code.python, 'import utils.greet');

    // Deleting the entry clears it.
    await service.deletePath({ userId: 'user-1', roomId: 'room-py', path: 'app.py', agent: 'Claude' });
    assert.equal(pythonRoom.code.projectEntry, '');
    assert.equal(pythonRoom.code.python, '');
    assert.equal(emitted.some((e) => e.payload.editorType === 'project-entry' && e.payload.code === ''), true);

    // Reject unknown file in vanilla room
    await assert.rejects(
      () => service.writeFile({ userId: 'user-1', roomId: 'room-web', path: 'src/App.jsx', content: 'x', agent: 'Codex' }),
      /only has/
    );
  });
});

test('MCP server enforces scopes and executes tools over InMemoryTransport', async () => {
  const mockRooms = {
    async listRooms({ userId, query }) {
      return [{ roomId: 'r1', title: `Room for ${userId}`, query: query || null }];
    },
    async createRoom({ userId, title, language }) {
      return { roomId: 'r2', title, language, privacy: 'private', owner: { toString: () => userId }, updatedAt: new Date() };
    },
    summarizeRoom(room, _userId, appUrl) {
      return { roomId: room.roomId, title: room.title, language: room.language, url: `${appUrl}/react-studio/${room.roomId}` };
    },
  };

  await withStubs([
    [User, 'findById', () => createQuery({ name: 'Ada', email: 'ada@example.com' })],
  ], async () => {
    const server = createMcpServer({
      rooms: mockRooms,
      getTemplateCode: (lang) => ({ lang }),
      appUrl: () => 'http://localhost:3000',
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const originalSend = serverTransport.send.bind(serverTransport);
    serverTransport.send = (msg) => originalSend(msg);

    // Inject authInfo on incoming requests like StreamableHTTPServerTransport does.
    let activeScopes = ['rooms:read'];
    const origOnMessage = serverTransport;
    await server.connect(serverTransport);
    const wrappedReceive = serverTransport.onmessage;
    serverTransport.onmessage = (message, extra) => wrappedReceive(message, {
      ...extra,
      authInfo: {
        scopes: activeScopes,
        extra: { userId: 'user-42', clientName: 'Test Agent' },
      },
    });

    const client = new Client({ name: 'test-client', version: '1.0.0' });
    await client.connect(clientTransport);

    const readRes = await client.callTool({ name: 'list_rooms', arguments: {} });
    assert.equal(readRes.isError, undefined);
    assert.match(readRes.content[0].text, /Room for user-42/);

    // Write tool denied without rooms:write scope.
    const deniedRes = await client.callTool({ name: 'create_room', arguments: { title: 'Blocked Room' } });
    assert.equal(deniedRes.isError, true);
    assert.match(deniedRes.content[0].text, /rooms:write/);

    // Grant rooms:write and verify default language 'react'.
    activeScopes = ['rooms:read', 'rooms:write'];
    const createdRes = await client.callTool({ name: 'create_room', arguments: { title: 'New Studio' } });
    assert.equal(createdRes.isError, undefined);
    const parsed = JSON.parse(createdRes.content[0].text);
    assert.equal(parsed.language, 'react');
    assert.equal(parsed.url, 'http://localhost:3000/react-studio/r2');

    await client.close();
  });
});

test('Claude edits what is being typed, not the last save, and open editors follow', async () => {
  const { createLiveDocs } = require('../utils/liveDocs');
  const ACTIONS = require('../src/Actions');
  const sent = [];
  const chain = (targets) => ({
    to: (target) => chain(target),
    except: () => chain(targets),
    emit: (event, payload) => sent.push({ targets, event, payload }),
  });
  const io = { of: () => chain(null) };
  const liveDocs = createLiveDocs({ io });
  const room = makeRoomDoc({
    roomId: 'room-live',
    title: 'Live',
    language: 'react',
    privacy: 'private',
    owner: { toString: () => 'user-1' },
    collaborators: [],
    editCount: 0,
    updatedAt: new Date(),
    code: { reactFiles: JSON.stringify({ 'src/App.jsx': 'const a = 1;\n', 'src/b.js': 'b' }) },
  });

  // Someone has App.jsx open and typed a line that is not saved yet.
  const handlers = {};
  liveDocs.register({ id: 's1', rooms: new Set(['s1', 'room-live']), on: (event, handler) => { handlers[event] = handler; } }, '/js');
  handlers[ACTIONS.DOC_OPEN]({ roomId: 'room-live', file: 'react-file:src/App.jsx', text: 'const a = 1;\n// typing\n' }, () => {});

  await withStubs([[Room, 'findOne', () => createQuery(room)]], async () => {
    const service = createRoomService({ io, liveDocs });
    await service.editFile({ userId: 'user-1', roomId: 'room-live', path: 'src/App.jsx', oldText: 'a = 1', newText: 'a = 2', agent: 'Claude' });
    assert.equal(liveDocs.getText('/js', 'room-live', 'react-file:src/App.jsx'), 'const a = 2;\n// typing\n');
    assert.equal(JSON.parse(room.code.reactFiles)['src/App.jsx'], 'const a = 2;\n// typing\n');
    assert.ok(sent.some((item) => item.event === ACTIONS.DOC_UPDATE && item.targets.includes('s1')));

    // A new file brings the whole project along, with the open file as it is.
    await service.writeFile({ userId: 'user-1', roomId: 'room-live', path: 'src/c.js', content: 'c', agent: 'Claude' });
    const project = JSON.parse(sent.filter((item) => item.payload.editorType === 'react-files').at(-1).payload.code);
    assert.equal(project['src/App.jsx'], 'const a = 2;\n// typing\n');
    assert.equal(project['src/c.js'], 'c');
  });
});
