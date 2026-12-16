// Socket.IO side of room tests: running them, sharing the results with the
// room, and the "Fix with AI" proposals the room leader reviews.
//
//   tests-run            a member asks for a run. Python / C / C++ run here
//                        (utils/testRunner.js); React rooms run in the
//                        browser, which then sends tests-report.
//   tests-run-started    → everyone in the room: someone started a run.
//   tests-results        → everyone: the finished run.
//   tests-fix-proposed   a member shares the AI's proposal (from /api/ai/chat).
//   tests-fix-status     the leader applied or rejected a proposal.
//   tests-proposals      → everyone: the current proposals.
//   tests-state-request  → tests-state: the last run and proposals, for late joiners.
//
// Spectators can watch but not run tests or share proposals; only the room
// leader can apply or reject one. Code is never changed here: the leader's
// page applies an accepted proposal through the normal live-edit path.

const ACTIONS = require('../src/Actions');
const { runTests, summarize } = require('./testRunner');
const { checkProjectLimits } = require('./projectFiles');

const RUN_WINDOW_MS = 60 * 1000;
const RUNS_PER_WINDOW = Math.max(1, Number(process.env.TEST_RUNS_PER_MINUTE) || 8);
const BROWSER_RUN_TIMEOUT_MS = 90 * 1000;
const MAX_PROPOSALS = 10;
const MAX_TESTS = 300;
const ROOM_IDLE_MS = 6 * 60 * 60 * 1000;
const SERVER_LANGUAGES = ['python', 'c', 'cpp'];
const BROWSER_LANGUAGES = ['react'];

const roomTests = new Map();
const runWindows = new Map();

const getState = (roomId) => {
  if (!roomTests.has(roomId)) {
    roomTests.set(roomId, { running: null, last: null, proposals: [], touchedAt: Date.now() });
  }
  const state = roomTests.get(roomId);
  state.touchedAt = Date.now();
  return state;
};

const sweep = setInterval(() => {
  const now = Date.now();
  roomTests.forEach((state, roomId) => {
    if (now - state.touchedAt > ROOM_IDLE_MS) roomTests.delete(roomId);
  });
  runWindows.forEach((window, key) => {
    if (window.resetAt <= now) runWindows.delete(key);
  });
}, 10 * 60 * 1000);
sweep.unref?.();

// The same fixed-window limit style as the AI route.
const consumeRun = (key, now = Date.now()) => {
  const current = runWindows.get(key);
  if (!current || current.resetAt <= now) {
    runWindows.set(key, { count: 1, resetAt: now + RUN_WINDOW_MS });
    return { allowed: true };
  }
  if (current.count >= RUNS_PER_WINDOW) {
    return { allowed: false, retryInSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)) };
  }
  current.count += 1;
  return { allowed: true };
};

const clip = (value, limit) => (typeof value === 'string' ? value.slice(0, limit) : '');

const sanitizeTest = (test = {}) => ({
  file: typeof test.file === 'string' ? test.file.slice(0, 300) : null,
  name: clip(test.name, 200) || 'test',
  status: ['pass', 'fail', 'error', 'skip'].includes(test.status) ? test.status : 'error',
  message: clip(test.message, 4000),
  output: clip(test.output, 4000),
  ms: Math.max(0, Number(test.ms) || 0),
});

// A run reported by a browser (React rooms).
const sanitizeReport = (result = {}) => {
  const tests = (Array.isArray(result.tests) ? result.tests : []).slice(0, MAX_TESTS).map(sanitizeTest);
  return {
    ok: !result.error,
    language: 'react',
    tests,
    ...summarize(tests),
    durationMs: Math.max(0, Number(result.durationMs) || 0),
    output: clip(result.output, 8000),
    error: clip(result.error, 8000),
    files: (Array.isArray(result.files) ? result.files : []).filter((file) => typeof file === 'string').slice(0, 50).map((file) => file.slice(0, 300)),
  };
};

const sanitizeProposal = (proposal = {}, info = {}) => {
  if (typeof proposal.id !== 'string' || !proposal.id || typeof proposal.targetEditor !== 'string') return null;
  if (typeof proposal.proposedCode !== 'string' || typeof proposal.originalCode !== 'string') return null;
  return {
    id: proposal.id.slice(0, 160),
    summary: clip(proposal.summary, 180) || 'Fix failing tests',
    targetEditor: proposal.targetEditor.slice(0, 300),
    targetPath: typeof proposal.targetPath === 'string' ? proposal.targetPath.slice(0, 300) : null,
    originalCode: proposal.originalCode.slice(0, 400 * 1024),
    proposedCode: proposal.proposedCode.slice(0, 400 * 1024),
    additions: Math.max(0, Number(proposal.additions) || 0),
    deletions: Math.max(0, Number(proposal.deletions) || 0),
    baseVersion: Math.max(0, Number(proposal.baseVersion) || 0),
    runId: clip(proposal.runId, 80),
    explanation: clip(proposal.explanation, 4000),
    requestedByName: info.username || 'Room member',
    status: 'ready',
    createdAt: new Date().toISOString(),
  };
};

const statePayload = (state) => ({
  running: state.running,
  last: state.last,
  proposals: state.proposals,
});

// socket: a connection on the room namespace. helpers:
//   io, namespace, getInfo(socketId) → { username, role, participantId, isLeader }
//   isLeader(socket, roomId) → boolean, from the server's own leader record.
//   run(options) → test result (defaults to utils/testRunner.runTests; tests swap it).
const registerRoomTests = (socket, { io, namespace = '/js', getInfo, isLeader, run = runTests }) => {
  const room = (roomId) => io.of(namespace).to(roomId);
  const fail = (message, ack) => {
    socket.emit(ACTIONS.TESTS_ERROR, { message });
    if (typeof ack === 'function') ack({ ok: false, message });
  };
  const member = (roomId) => {
    const info = getInfo(socket.id);
    if (!info || typeof roomId !== 'string' || !socket.rooms.has(roomId)) return null;
    return info;
  };

  socket.on(ACTIONS.TESTS_STATE_REQUEST, ({ roomId } = {}) => {
    if (!member(roomId)) return;
    socket.emit(ACTIONS.TESTS_STATE, statePayload(getState(roomId)));
  });

  socket.on(ACTIONS.TESTS_RUN, async ({ roomId, language, files, entry } = {}, ack) => {
    const info = member(roomId);
    if (!info) return fail('Join the room to run its tests.', ack);
    if (info.role === 'spectator') return fail('Spectators can watch test runs, but cannot start them.', ack);
    const inBrowser = BROWSER_LANGUAGES.includes(language);
    if (!inBrowser && !SERVER_LANGUAGES.includes(language)) return fail('Tests are not available in this room.', ack);

    const state = getState(roomId);
    if (state.running && Date.now() - state.running.startedAt < BROWSER_RUN_TIMEOUT_MS) {
      return fail(`${state.running.by} is already running the tests.`, ack);
    }

    const limit = consumeRun(info.participantId || socket.id);
    if (!limit.allowed) return fail(`Too many test runs. Try again in ${limit.retryInSeconds}s.`, ack);

    if (!inBrowser) {
      if (!files || typeof files !== 'object' || Array.isArray(files)) return fail('The project files are missing.', ack);
      const tooBig = checkProjectLimits(files);
      if (tooBig) return fail(tooBig, ack);
    }

    const runId = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    state.running = { id: runId, by: info.username || 'Someone', participantId: info.participantId, startedAt: Date.now(), inBrowser };
    room(roomId).emit(ACTIONS.TESTS_RUN_STARTED, state.running);
    if (typeof ack === 'function') ack({ ok: true, runId, inBrowser });
    if (inBrowser) return undefined;

    let result;
    try {
      result = await run({ language, files, entry });
    } catch (error) {
      result = { ok: false, language, tests: [], ...summarize([]), durationMs: 0, output: '', error: error.message || 'The tests could not be run.' };
    }
    state.last = { ...result, id: runId, ranBy: info.username || 'Someone', finishedAt: new Date().toISOString() };
    if (state.running?.id === runId) state.running = null;
    room(roomId).emit(ACTIONS.TESTS_RESULTS, state.last);
    return undefined;
  });

  // Results of a run made in the browser (React rooms).
  socket.on(ACTIONS.TESTS_REPORT, ({ roomId, runId, result } = {}) => {
    const info = member(roomId);
    if (!info || info.role === 'spectator') return;
    const state = getState(roomId);
    if (!state.running || state.running.id !== runId || state.running.participantId !== info.participantId) return;
    state.last = { ...sanitizeReport(result), id: runId, ranBy: info.username || 'Someone', finishedAt: new Date().toISOString() };
    state.running = null;
    room(roomId).emit(ACTIONS.TESTS_RESULTS, state.last);
  });

  socket.on(ACTIONS.TESTS_FIX_PROPOSED, ({ roomId, proposal } = {}, ack) => {
    const info = member(roomId);
    if (!info) return fail('Join the room to share a proposal.', ack);
    if (info.role === 'spectator') return fail('Spectators cannot share proposals.', ack);
    const clean = sanitizeProposal(proposal, info);
    if (!clean) return fail('That proposal is incomplete.', ack);
    const state = getState(roomId);
    state.proposals = [...state.proposals.filter((item) => item.id !== clean.id), clean].slice(-MAX_PROPOSALS);
    room(roomId).emit(ACTIONS.TESTS_PROPOSALS, state.proposals);
    if (typeof ack === 'function') ack({ ok: true });
    return undefined;
  });

  socket.on(ACTIONS.TESTS_FIX_STATUS, ({ roomId, proposalId, status } = {}, ack) => {
    if (!member(roomId)) return fail('Join the room first.', ack);
    if (!isLeader(socket, roomId)) return fail('Only the room leader can apply or reject AI proposals.', ack);
    if (!['applied', 'rejected', 'conflict'].includes(status)) return fail('Unknown proposal status.', ack);
    const state = getState(roomId);
    const proposal = state.proposals.find((item) => item.id === proposalId);
    if (!proposal) return fail('That proposal is no longer available.', ack);
    proposal.status = status;
    proposal.decidedBy = getInfo(socket.id)?.username || 'Room leader';
    proposal.decidedAt = new Date().toISOString();
    room(roomId).emit(ACTIONS.TESTS_PROPOSALS, state.proposals);
    if (typeof ack === 'function') ack({ ok: true });
    return undefined;
  });
};

module.exports = {
  registerRoomTests,
  _internal: { roomTests, runWindows, consumeRun, sanitizeProposal, sanitizeReport, RUNS_PER_WINDOW },
};
