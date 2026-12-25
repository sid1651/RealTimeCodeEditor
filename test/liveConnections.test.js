const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const jwt = require('jsonwebtoken');
const { io } = require('socket.io-client');

const SECRET = 'live-connections-test';
const OWNER = 'a'.repeat(24);
const GUEST = 'b'.repeat(24);
const OTHER = 'c'.repeat(24);
const users = [{ _id: OWNER, name: 'Asha' }, { _id: GUEST, name: 'Ravi' }, { _id: OTHER, name: 'Meera' }];
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
const interview = (more = {}) => ({ enabled: true, status: 'ready', durationMinutes: 45, ...more });
const rooms = [
  ...['signin', 'tab', 'approval', 'parts', 'outside', 'role', 'first', 'second', 'owner'].map((name) => ({ roomId: `open-${name}` })),
  { roomId: '__proto__' },
  { roomId: 'private', privacy: 'private' },
  ...['iv-claim', 'iv-name'].map((roomId) => ({ roomId, interview: interview() })),
  {
    roomId: 'iv-over',
    interview: interview({ status: 'live', startedAt: minutesAgo(60), endsAt: minutesAgo(15), candidateUserId: GUEST }),
  },
].map((room) => ({ owner: OWNER, privacy: 'shared', collaborators: [], ...room }));

let server;
let url;
const open = [];

const freePort = () => new Promise((resolve) => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

test.before(async () => {
  const port = await freePort();
  url = `http://127.0.0.1:${port}`;
  const env = { ...process.env, TEST_DATA: JSON.stringify({ rooms, users }), JWT_SECRET: SECRET, SERVER_PORT: String(port) };
  // Empty, not removed: server.js would fill missing ones from a local .env.
  env.REDIS_URL = '';
  server = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers/serverWithoutDatabase.js'), 'server.js'], {
    cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    let log = '';
    const read = (chunk) => {
      log += chunk;
      if (log.includes('Server is running')) resolve();
    };
    server.stdout.on('data', read);
    server.stderr.on('data', read);
    server.on('exit', () => reject(new Error(`The server stopped:\n${log}`)));
  });
});

test.after(() => {
  open.forEach((socket) => socket.disconnect());
  server?.removeAllListeners('exit');
  server?.kill();
});

const tokenOf = (userId, secret = SECRET) => jwt.sign({ userId }, secret);

// Connects as `userId` (or with any token) and records every event.
const connect = async (userId, { namespace = '/js', token = userId && tokenOf(userId) } = {}) => {
  const socket = io(url + namespace, { transports: ['websocket'], forceNew: true, reconnection: false, auth: token ? { token } : {} });
  open.push(socket);
  const seen = [];
  socket.onAny((event, payload) => seen.push({ event, payload }));
  await new Promise((resolve, reject) => { socket.on('connect', resolve); socket.on('connect_error', reject); });
  return { socket, seen, join: (roomId, more = {}) => socket.emit('join', { roomId, participantId: `tab-${socket.id}`, userId, ...more }) };
};

const until = async (person, event, match = () => true) => {
  for (let i = 0; i < 300; i += 1) {
    const found = person.seen.find((item) => item.event === event && match(item.payload));
    if (found) return found.payload;
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  throw new Error(`No ${event}; saw ${person.seen.map((item) => item.event).join(', ') || 'nothing'}`);
};
// Everything sent earlier on this connection has been handled once this returns.
const settle = () => new Promise((resolve) => { setTimeout(resolve, 150); });
const never = async (person, event) => {
  await settle();
  assert.equal(person.seen.some((item) => item.event === event), false, `should not get ${event}`);
};

const enterAs = async (userId, roomId, more) => {
  const person = await connect(userId);
  person.join(roomId, more);
  await until(person, 'joined');
  return person;
};
const tabOf = (person) => `tab-${person.socket.id}`;
const admit = async (leader, person, roomId, participantId = tabOf(person)) => {
  await until(leader, 'join-request', ({ pendingClients }) => pendingClients.some((client) => client.participantId === participantId));
  leader.socket.emit('admit-participant', { roomId, participantId });
  await until(person, 'joined');
};

test('claiming the owner’s id does not make someone the interviewer', async () => {
  const guest = await connect(GUEST);
  guest.join('iv-claim', { userId: OWNER });
  await until(guest, 'join-pending');
  await never(guest, 'joined');
});

test('a private room opens only for its own people', async () => {
  const stranger = await connect(GUEST);
  stranger.join('private');
  await until(stranger, 'join-error');
  const nowhere = await connect(GUEST);
  nowhere.join('no-such-room');
  await until(nowhere, 'join-error');
  await enterAs(OWNER, 'private');
});

test('a connection without a valid sign-in cannot join', async () => {
  const forged = tokenOf(OWNER, 'another-secret');
  for (const token of [undefined, 'nonsense', forged]) {
    const stranger = await connect(null, { token });
    stranger.join('open-signin', { userId: OWNER });
    await until(stranger, 'join-error');
    await never(stranger, 'joined');
  }
});

test('copying the leader’s tab id does not give the leader’s rights', async () => {
  const leader = await enterAs(OWNER, 'open-tab');
  const thief = await connect(GUEST);
  thief.join('open-tab', { participantId: tabOf(leader) });
  await until(thief, 'join-error');
  thief.socket.emit('update-role', { roomId: 'open-tab', participantId: tabOf(leader), role: 'spectator' });
  await never(leader, 'role-changed');
});

test('approval belongs to the account, not the browser tab', async () => {
  const roomId = 'open-approval';
  const leader = await enterAs(OWNER, roomId);
  const guest = await connect(GUEST);
  guest.join(roomId, { participantId: 'shared-tab' });
  await admit(leader, guest, roomId, 'shared-tab');
  guest.socket.disconnect();
  await until(leader, 'disconnected');

  const other = await connect(OTHER);
  other.join(roomId, { participantId: 'shared-tab' });
  await until(other, 'join-pending');
  await never(other, 'joined');

  await enterAs(GUEST, roomId, { participantId: 'new-tab' });
});

test('the interviewer sees the account name of who is asking', async () => {
  const interviewer = await enterAs(OWNER, 'iv-name');
  const guest = await connect(GUEST);
  guest.join('iv-name', { username: 'Someone Famous' });
  const { pendingClients } = await until(interviewer, 'join-request');
  assert.equal(pendingClients[0].username, 'Ravi');
});

test('the candidate cannot edit after the clock stops by claiming to be the interviewer', async () => {
  const interviewer = await enterAs(OWNER, 'iv-over');
  const guest = await connect(GUEST);
  guest.join('iv-over', { userId: OWNER });
  await admit(interviewer, guest, 'iv-over');
  guest.socket.emit('code-change', { roomId: 'iv-over', code: 'late', editorType: 'python' });
  await never(interviewer, 'code-change');
});

test('the HTML and CSS connections open only once the person is in the room', async () => {
  const roomId = 'open-parts';
  const leader = await enterAs(OWNER, roomId);
  const leaderCss = await connect(OWNER, { namespace: '/css' });
  leaderCss.join(roomId);
  await until(leaderCss, 'joined');

  const guestCss = await connect(GUEST, { namespace: '/css' });
  guestCss.join(roomId);
  await until(guestCss, 'join-pending');
  leaderCss.socket.emit('code-change', { roomId, code: 'secret', editorType: 'css' });
  await never(guestCss, 'code-change');

  const guest = await connect(GUEST);
  guest.join(roomId);
  await admit(leader, guest, roomId);
  await until(guestCss, 'joined');
});

test('nothing can be sent into a room from outside, and names come from the server', async () => {
  const roomId = 'open-outside';
  const leader = await enterAs(OWNER, roomId, { username: 'Asha' });
  const outsider = await connect(GUEST);
  outsider.socket.emit('code-change', { roomId, code: 'x', editorType: 'js' });
  outsider.socket.emit('send-message', { roomId, message: 'hi', username: 'Asha' });
  outsider.socket.emit('code-output', { roomId, output: 'x' });
  outsider.socket.emit('sync-code', { socketId: leader.socket.id, code: 'x', editorType: 'js' });
  await never(leader, 'code-change');
  await never(leader, 'receive-message');
  await never(leader, 'code-output');

  outsider.join(roomId);
  await admit(leader, outsider, roomId);
  outsider.socket.emit('send-message', { roomId, message: 'hi', username: 'Asha' });
  assert.equal((await until(leader, 'receive-message')).username, 'Ravi');
});

test('a spectator stays one after joining again', async () => {
  const roomId = 'open-role';
  const leader = await enterAs(OWNER, roomId);
  const guest = await connect(GUEST);
  guest.join(roomId);
  await admit(leader, guest, roomId);
  leader.socket.emit('update-role', { roomId, participantId: tabOf(guest), role: 'spectator' });
  await until(guest, 'role-changed');
  guest.socket.disconnect();

  const again = await enterAs(GUEST, roomId, { role: 'editor' });
  assert.equal((await until(again, 'role-changed')).role, 'spectator');
  again.socket.emit('code-change', { roomId, code: 'x', editorType: 'js' });
  await never(leader, 'code-change');
});

test('the owner leads their room even when someone else got there first', async () => {
  const roomId = 'open-owner';
  const guest = await enterAs(GUEST, roomId);
  const owner = await enterAs(OWNER, roomId);
  const { clients } = await until(owner, 'joined');
  assert.deepEqual(clients.filter((client) => client.isLeader).map((client) => client.userId), [OWNER]);
  guest.socket.emit('update-role', { roomId, participantId: tabOf(owner), role: 'spectator' });
  await never(owner, 'role-changed');
});

test('one connection cannot carry its role into a second room', async () => {
  const person = await enterAs(OWNER, 'open-first');
  person.join('open-second');
  await until(person, 'join-error');
});

test('odd messages do not stop the server', async () => {
  const person = await connect(GUEST);
  person.socket.emit('join', null);
  person.socket.emit('code-output', null);
  person.join('__proto__');
  await until(person, 'joined');
});
