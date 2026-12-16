const test = require('node:test');
const assert = require('node:assert/strict');
const ACTIONS = require('../src/Actions');
const { registerRoomTests, _internal } = require('../utils/roomTests');
const { roomCodeForAI } = require('../utils/codeContext');

// A fake Socket.IO server: one namespace, rooms, and what each socket received.
const createServer = () => {
  const received = new Map();
  const sockets = new Map();
  const push = (id, event, payload) => {
    if (!received.has(id)) received.set(id, []);
    received.get(id).push({ event, payload });
  };
  const io = {
    of: () => ({
      to: (roomId) => ({
        emit: (event, payload) => sockets.forEach((socket) => {
          if (socket.rooms.has(roomId)) push(socket.id, event, payload);
        }),
      }),
    }),
  };
  const connect = (id, roomId) => {
    const handlers = {};
    const socket = {
      id,
      rooms: new Set([id, roomId].filter(Boolean)),
      on: (event, handler) => { handlers[event] = handler; },
      emit: (event, payload) => push(id, event, payload),
      // Calls a handler like a client emit would; resolves with the ack.
      send: (event, payload) => new Promise((resolve) => {
        const result = handlers[event](payload, resolve);
        Promise.resolve(result).then(() => setImmediate(() => resolve(undefined)));
      }),
    };
    sockets.set(id, socket);
    return socket;
  };
  const events = (id, event) => (received.get(id) || []).filter((item) => item.event === event).map((item) => item.payload);
  return { io, connect, events };
};

const setup = ({ run } = {}) => {
  _internal.roomTests.clear();
  _internal.runWindows.clear();
  const server = createServer();
  const people = {
    leader: { username: 'Ada', role: 'editor', participantId: 'p-ada', isLeader: true },
    editor: { username: 'Linus', role: 'editor', participantId: 'p-linus', isLeader: false },
    viewer: { username: 'Grace', role: 'spectator', participantId: 'p-grace', isLeader: false },
  };
  const ids = { leader: 's-ada', editor: 's-linus', viewer: 's-grace' };
  const infoById = Object.fromEntries(Object.entries(ids).map(([key, id]) => [id, people[key]]));
  const runs = [];
  const sockets = {};
  Object.entries(ids).forEach(([key, id]) => {
    sockets[key] = server.connect(id, 'room-1');
    registerRoomTests(sockets[key], {
      io: server.io,
      getInfo: (socketId) => infoById[socketId],
      isLeader: (socket) => Boolean(infoById[socket.id]?.isLeader),
      run: async (options) => {
        runs.push(options);
        return run ? run(options) : {
          ok: true, language: options.language, tests: [{ name: 'test_a', status: 'fail', message: 'boom', ms: 1 }],
          total: 1, passed: 0, failed: 1, skipped: 0, durationMs: 12, output: '', error: '', files: ['tests/test_a.py'],
        };
      },
    });
  });
  const outsider = server.connect('s-out', null);
  registerRoomTests(outsider, { io: server.io, getInfo: () => ({ username: 'Mallory', role: 'editor' }), isLeader: () => false });
  return { server, sockets, outsider, runs, ids };
};

const FILES = { 'main.py': 'x = 1\n', 'tests/test_a.py': 'def test_a():\n    assert False\n' };

test('a run started by a member is shared live with the whole room', async () => {
  const { server, sockets, runs, ids } = setup();
  const ack = await sockets.editor.send(ACTIONS.TESTS_RUN, { roomId: 'room-1', language: 'python', files: FILES, entry: 'main.py' });
  assert.equal(ack.ok, true);
  assert.equal(ack.inBrowser, false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].files, FILES);

  Object.values(ids).forEach((id) => {
    assert.equal(server.events(id, ACTIONS.TESTS_RUN_STARTED)[0].by, 'Linus');
    const [result] = server.events(id, ACTIONS.TESTS_RESULTS);
    assert.equal(result.failed, 1);
    assert.equal(result.ranBy, 'Linus');
  });

  // A late joiner asks for the state and gets the last run.
  await sockets.viewer.send(ACTIONS.TESTS_STATE_REQUEST, { roomId: 'room-1' });
  const [state] = server.events(ids.viewer, ACTIONS.TESTS_STATE);
  assert.equal(state.last.failed, 1);
  assert.equal(state.running, null);
});

test('spectators and people outside the room cannot run tests', async () => {
  const { sockets, outsider, runs } = setup();
  const viewer = await sockets.viewer.send(ACTIONS.TESTS_RUN, { roomId: 'room-1', language: 'python', files: FILES });
  assert.equal(viewer.ok, false);
  assert.match(viewer.message, /Spectators/);
  const stranger = await outsider.send(ACTIONS.TESTS_RUN, { roomId: 'room-1', language: 'python', files: FILES });
  assert.equal(stranger.ok, false);
  const vanilla = await sockets.editor.send(ACTIONS.TESTS_RUN, { roomId: 'room-1', language: 'vanilla', files: FILES });
  assert.match(vanilla.message, /not available/);
  assert.equal(runs.length, 0);
});

test('runs are rate limited per person and one at a time per room', async () => {
  // The first run waits until released; later runs finish at once.
  let release;
  let calls = 0;
  const empty = { tests: [], total: 0, passed: 0, failed: 0, skipped: 0 };
  const { sockets } = setup({
    run: () => {
      calls += 1;
      return calls === 1 ? new Promise((resolve) => { release = () => resolve(empty); }) : empty;
    },
  });
  const first = await sockets.editor.send(ACTIONS.TESTS_RUN, { roomId: 'room-1', language: 'python', files: FILES });
  assert.equal(first.ok, true);
  const second = await sockets.leader.send(ACTIONS.TESTS_RUN, { roomId: 'room-1', language: 'python', files: FILES });
  assert.match(second.message, /Linus is already running/);
  release();
  await new Promise((resolve) => setImmediate(resolve));

  for (let index = 1; index < _internal.RUNS_PER_WINDOW; index += 1) {
    // eslint-disable-next-line no-await-in-loop
    await sockets.editor.send(ACTIONS.TESTS_RUN, { roomId: 'room-1', language: 'python', files: FILES });
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setImmediate(resolve));
  }
  const limited = await sockets.editor.send(ACTIONS.TESTS_RUN, { roomId: 'room-1', language: 'python', files: FILES });
  assert.match(limited.message, /Too many test runs/);
  // Someone else still can.
  const other = await sockets.leader.send(ACTIONS.TESTS_RUN, { roomId: 'room-1', language: 'python', files: FILES });
  assert.equal(other.ok, true);
});

test('oversized projects are refused before running', async () => {
  const { sockets, runs } = setup();
  const big = { 'main.py': 'x'.repeat(3.5 * 1024 * 1024), 'tests/test_a.py': '' };
  const ack = await sockets.editor.send(ACTIONS.TESTS_RUN, { roomId: 'room-1', language: 'python', files: big });
  assert.equal(ack.ok, false);
  assert.match(ack.message, /limit is 3 MB/);
  assert.equal(runs.length, 0);
});

test('React rooms run in the browser and report back; only the runner can report', async () => {
  const { server, sockets, runs, ids } = setup();
  const ack = await sockets.editor.send(ACTIONS.TESTS_RUN, { roomId: 'room-1', language: 'react' });
  assert.equal(ack.inBrowser, true);
  assert.equal(runs.length, 0);

  // Someone else cannot report for this run.
  sockets.leader.send(ACTIONS.TESTS_REPORT, { roomId: 'room-1', runId: ack.runId, result: { tests: [] } });
  assert.equal(server.events(ids.viewer, ACTIONS.TESTS_RESULTS).length, 0);

  sockets.editor.send(ACTIONS.TESTS_REPORT, {
    roomId: 'room-1',
    runId: ack.runId,
    result: { tests: [{ name: 'adds', status: 'pass', ms: 2 }, { name: 'subtracts', status: 'weird', message: 7 }], durationMs: 40, files: ['src/a.test.js'] },
  });
  const [result] = server.events(ids.viewer, ACTIONS.TESTS_RESULTS);
  assert.equal(result.language, 'react');
  assert.equal(result.total, 2);
  assert.equal(result.passed, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.tests[1].status, 'error');
  assert.equal(result.tests[1].message, '');
});

const PROPOSAL = {
  id: 'prop-1',
  summary: 'Return a + b',
  targetEditor: 'mathx.py',
  targetPath: 'mathx.py',
  originalCode: 'def add(a, b):\n    return a - b\n',
  proposedCode: 'def add(a, b):\n    return a + b\n',
  additions: 0,
  deletions: 0,
};

test('AI proposals are shared with the room; only the leader decides', async () => {
  const { server, sockets, ids } = setup();
  const viewerShare = await sockets.viewer.send(ACTIONS.TESTS_FIX_PROPOSED, { roomId: 'room-1', proposal: PROPOSAL });
  assert.equal(viewerShare.ok, false);
  const incomplete = await sockets.editor.send(ACTIONS.TESTS_FIX_PROPOSED, { roomId: 'room-1', proposal: { id: 'x' } });
  assert.equal(incomplete.ok, false);

  const shared = await sockets.editor.send(ACTIONS.TESTS_FIX_PROPOSED, { roomId: 'room-1', proposal: { ...PROPOSAL, status: 'applied' } });
  assert.equal(shared.ok, true);
  const [proposals] = server.events(ids.leader, ACTIONS.TESTS_PROPOSALS);
  assert.equal(proposals.length, 1);
  // The sender cannot mark it applied, or pick who asked.
  assert.equal(proposals[0].status, 'ready');
  assert.equal(proposals[0].requestedByName, 'Linus');

  const notLeader = await sockets.editor.send(ACTIONS.TESTS_FIX_STATUS, { roomId: 'room-1', proposalId: 'prop-1', status: 'applied' });
  assert.match(notLeader.message, /Only the room leader/);
  const bogus = await sockets.leader.send(ACTIONS.TESTS_FIX_STATUS, { roomId: 'room-1', proposalId: 'prop-1', status: 'merged' });
  assert.equal(bogus.ok, false);

  const applied = await sockets.leader.send(ACTIONS.TESTS_FIX_STATUS, { roomId: 'room-1', proposalId: 'prop-1', status: 'applied' });
  assert.equal(applied.ok, true);
  const latest = server.events(ids.viewer, ACTIONS.TESTS_PROPOSALS).pop();
  assert.equal(latest[0].status, 'applied');
  assert.equal(latest[0].decidedBy, 'Ada');
});

test('the room AI sees project files by path', () => {
  const room = {
    language: 'python',
    code: {
      python: 'print(1)\n',
      projectEntry: 'main.py',
      projectFiles: JSON.stringify({ 'main.py': 'print(1)\n', 'pkg/mathx.py': 'def add(a, b):\n    return a - b\n', 'pkg/': '', 'img.png': 'data:image/png;base64,AA' }),
    },
  };
  const { code, paths } = roomCodeForAI(room);
  assert.deepEqual(paths, ['main.py', 'pkg/mathx.py']);
  assert.equal(code['pkg/mathx.py'], room.code.projectFiles && 'def add(a, b):\n    return a - b\n');
  assert.equal(code.python, 'print(1)\n');
  assert.equal(code.projectFiles, undefined);

  const vanilla = roomCodeForAI({ language: 'vanilla', code: { html: '<p></p>' } });
  assert.deepEqual(vanilla.paths, []);
  assert.equal(vanilla.code.html, '<p></p>');
});
