const test = require('node:test');
const assert = require('node:assert/strict');
const {
  interviewStatus,
  isCodeLocked,
  publicInterview,
  normalizeSetup,
  outputsMatch,
  buildRunRequest,
  runTests,
  changedCode,
  replayFrames,
  normalizeScorecard,
} = require('../utils/interview');
const { createInterviewController } = require('../controllers/interviewController');

const OWNER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const CANDIDATE = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const MIN = 60 * 1000;

const liveInterview = (now = Date.now()) => ({
  enabled: true,
  problemTitle: 'Two sum',
  problemStatement: 'Find two numbers that add up to the target.',
  durationMinutes: 30,
  startedAt: new Date(now - 5 * MIN),
  endsAt: new Date(now + 25 * MIN),
  endedAt: null,
});

test('interviewStatus follows the clock', () => {
  const now = Date.now();
  assert.equal(interviewStatus(null), 'none');
  assert.equal(interviewStatus({ enabled: true, durationMinutes: 30 }), 'ready');
  assert.equal(interviewStatus(liveInterview(now), now), 'live');
  assert.equal(interviewStatus(liveInterview(now), now + 26 * MIN), 'ended');
  assert.equal(interviewStatus({ ...liveInterview(now), endedAt: new Date(now) }, now), 'ended');
});

test('only the candidate is locked out, and only when the clock is not running', () => {
  const now = Date.now();
  const room = { owner: OWNER, interview: liveInterview(now) };
  assert.equal(isCodeLocked(room, CANDIDATE, now), false);
  assert.equal(isCodeLocked(room, CANDIDATE, now + 26 * MIN), true);
  assert.equal(isCodeLocked(room, null, now + 26 * MIN), true, 'anonymous saves count as the candidate');
  assert.equal(isCodeLocked(room, OWNER, now + 26 * MIN), false, 'the interviewer can always edit');
  assert.equal(isCodeLocked({ owner: OWNER, interview: { enabled: true } }, CANDIDATE), true, 'locked before the start');
  assert.equal(isCodeLocked({ owner: OWNER }, CANDIDATE), false, 'ordinary rooms are never locked');
});

test('the candidate does not see the problem before the clock starts', () => {
  const ready = { enabled: true, problemTitle: 'Two sum', problemStatement: 'secret until start', durationMinutes: 30 };
  assert.equal(publicInterview(ready).problemStatement, '');
  assert.equal(publicInterview(ready, { isInterviewer: true }).problemStatement, 'secret until start');
  assert.equal(publicInterview(liveInterview()).problemStatement, 'Find two numbers that add up to the target.');
  assert.equal(publicInterview({ enabled: false }), null);
});

test('normalizeSetup validates the problem, the time limit and the tests', () => {
  const missing = normalizeSetup({}, { requireProblem: true });
  assert.ok(missing.errors.length >= 2);

  const bad = normalizeSetup({ durationMinutes: 0 });
  assert.match(bad.errors[0], /between 1 and 600/);

  const { setup, errors } = normalizeSetup({
    problemTitle: '  Reverse  ',
    problemStatement: 'Reverse a string',
    durationMinutes: '20',
    tests: [{ input: 'abc', expectedOutput: 'cba' }, { input: '', expectedOutput: '' }, { testId: 'keep-me', name: 'x', input: '1' }],
  }, { requireProblem: true });
  assert.deepEqual(errors, []);
  assert.equal(setup.problemTitle, 'Reverse');
  assert.equal(setup.durationMinutes, 20);
  assert.equal(setup.tests.length, 2, 'empty tests are dropped');
  assert.equal(setup.tests[0].name, 'Test 1');
  assert.match(setup.tests[0].testId, /^t_/);
  assert.equal(setup.tests[1].testId, 'keep-me');
});

test('outputs match apart from line endings and trailing whitespace', () => {
  assert.ok(outputsMatch('1 2\r\n3  \n\n', '1 2\n3'));
  assert.ok(!outputsMatch('1 2 3', '1 2\n3'));
  assert.ok(!outputsMatch(' 3', '3'), 'leading spaces count');
});

test('buildRunRequest runs compiled rooms from their entry and refuses React rooms', () => {
  const python = buildRunRequest({
    language: 'python',
    code: { projectFiles: JSON.stringify({ 'main.py': 'print(input())', 'util.py': '' }), projectEntry: 'main.py' },
  }, '7');
  assert.deepEqual(python.request, { language: 'python', files: { 'main.py': 'print(input())', 'util.py': '' }, entry: 'main.py', input: '7' });

  const legacyC = buildRunRequest({ language: 'c', code: { c: 'int main(){}' } }, '');
  assert.equal(legacyC.request.entry, 'main.c');

  const js = buildRunRequest({ language: 'vanilla', code: { javascript: 'console.log(1)' } }, '');
  assert.deepEqual(js.request, { language: 'javascript', code: 'console.log(1)', input: '' });

  assert.match(buildRunRequest({ language: 'react', code: {} }, '').error, /React/);
});

test('runTests compares each output and reports run errors', async () => {
  const room = { language: 'python', code: { python: 'x' } };
  const outputs = { 1: { status: 200, body: { output: '2\n', status: 'success' } }, 2: { status: 200, body: { output: '5', status: 'success' } }, 3: { status: 502, body: { message: 'down' } } };
  const seen = [];
  const executeCode = async (request) => {
    seen.push(request.input);
    return outputs[request.input];
  };
  const { results } = await runTests({
    room,
    executeCode,
    tests: [
      { testId: 'a', name: 'ok', input: '1', expectedOutput: '2' },
      { testId: 'b', name: 'wrong', input: '2', expectedOutput: '4' },
      { testId: 'c', name: 'broken', input: '3', expectedOutput: '6' },
    ],
  });
  assert.deepEqual(seen, ['1', '2', '3'], 'tests run in order');
  assert.deepEqual(results.map((result) => result.status), ['passed', 'failed', 'error']);
  assert.equal(results[2].error, 'down');
});

test('replay frames rebuild the full code from changes only', () => {
  const before = { python: 'a', pythonInput: '' };
  assert.deepEqual(changedCode(before, { python: 'a', pythonInput: '' }), {});
  assert.deepEqual(changedCode(before, { python: 'ab', extra: 5 }), { python: 'ab' });

  const frames = replayFrames([
    { at: new Date(3000), by: 'Ann', code: { python: 'abc' } },
    { at: new Date(1000), by: 'Start', code: { python: 'a', pythonInput: '1' } },
    { at: new Date(2000), by: 'Ann', code: { pythonInput: '2' } },
  ]);
  assert.deepEqual(frames.map((frame) => frame.code), [
    { python: 'a', pythonInput: '1' },
    { python: 'a', pythonInput: '2' },
    { python: 'abc', pythonInput: '2' },
  ]);
  assert.deepEqual(frames[2].changed, ['python']);
});

test('scorecards need ratings from 1 to 5', () => {
  assert.match(normalizeScorecard({}).errors[0], /at least one/);
  assert.match(normalizeScorecard({ ratings: [{ area: 'Code', score: 9 }] }).errors[0], /1 to 5/);
  const { scorecard, errors } = normalizeScorecard({
    ratings: [{ area: 'Code', score: 4 }, { area: 'code', score: 2 }, { area: '', score: 3 }],
    notes: 'Good',
    recommendation: 'yes',
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(scorecard.ratings, [{ area: 'Code', score: 4 }], 'duplicates and blank areas are dropped');
  assert.equal(scorecard.recommendation, 'yes');
  assert.equal(normalizeScorecard({ ratings: [{ area: 'A', score: 3 }], recommendation: 'maybe' }).scorecard.recommendation, '');
});

// ----- The controller, against an in-memory Room model -----

const makeRoomModel = () => {
  const docs = new Map();
  const wrap = (data) => {
    const doc = {
      ...data,
      toObject() {
        const { toObject, save, markModified, ...rest } = this;
        return JSON.parse(JSON.stringify(rest));
      },
      async save() {
        docs.set(this.roomId, this);
        return this;
      },
      markModified() {},
    };
    return doc;
  };
  // Like a Mongoose query: chainable select(), awaitable. The same document
  // comes back every time, so saves are seen by later calls.
  const query = (value) => ({
    select() {
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    },
  });
  return {
    docs,
    async create(data) {
      const doc = wrap(data);
      docs.set(doc.roomId, doc);
      return doc;
    },
    findOne({ roomId }) {
      return query(docs.get(roomId) || null);
    },
  };
};

const fakeRes = () => {
  const res = { statusCode: 200, body: null, headersSent: false };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    res.body = body;
    res.headersSent = true;
    return res;
  };
  return res;
};

const call = async (handler, { user, params = {}, body = {} }) => {
  const res = fakeRes();
  await handler({ user, params, body }, res);
  return res;
};

const owner = { _id: OWNER, name: 'Iris Interviewer', email: 'iris@example.com' };
const candidate = { _id: CANDIDATE, name: 'Cam Candidate', email: 'cam@example.com' };

const setup = () => {
  const Room = makeRoomModel();
  const broadcasts = [];
  const live = { remember: (room, options) => broadcasts.push({ roomId: room.roomId, ...options }) };
  const executeCode = async ({ input }) => ({ status: 200, body: { output: String(Number(input) * 2), status: 'success' } });
  const controller = createInterviewController({
    Room,
    executeCode,
    getTemplateCode: () => ({ python: 'print(int(input()) * 2)', pythonInput: '' }),
    live,
  });
  return { Room, controller, broadcasts };
};

test('an interviewer creates, starts, tests, ends and scores an interview', async () => {
  const { Room, controller, broadcasts } = setup();

  const created = await call(controller.createInterview, {
    user: owner,
    body: {
      language: 'python',
      problemTitle: 'Double it',
      problemStatement: 'Print twice the input.',
      durationMinutes: 30,
      tests: [{ name: 'one', input: '1', expectedOutput: '2' }, { name: 'three', input: '3', expectedOutput: '7' }],
    },
  });
  assert.equal(created.statusCode, 201);
  const { roomId } = created.body.room;
  assert.equal(Room.docs.get(roomId).privacy, 'shared', 'candidates join by link');
  assert.equal(created.body.interview.status, 'ready');

  // The candidate sees the title but not the statement, tests or notes.
  const candidateView = await call(controller.getInterview, { user: candidate, params: { roomId } });
  assert.equal(candidateView.statusCode, 200);
  assert.equal(candidateView.body.isInterviewer, false);
  assert.equal(candidateView.body.interview.problemStatement, '');
  assert.equal(candidateView.body.private, undefined);

  const interviewerView = await call(controller.getInterview, { user: owner, params: { roomId } });
  assert.equal(interviewerView.body.private.tests.length, 2);

  // Only the interviewer may start, run tests or end.
  assert.equal((await call(controller.startInterview, { user: candidate, params: { roomId } })).statusCode, 403);
  assert.equal((await call(controller.runInterviewTests, { user: candidate, params: { roomId } })).statusCode, 403);

  const started = await call(controller.startInterview, { user: owner, params: { roomId } });
  assert.equal(started.statusCode, 200);
  assert.equal(started.body.interview.status, 'live');
  assert.ok(broadcasts.some((entry) => entry.broadcast), 'the room hears that the clock started');
  assert.equal((await call(controller.startInterview, { user: owner, params: { roomId } })).statusCode, 409);
  assert.equal(Room.docs.get(roomId).interviewPrivate.timeline.length, 1, 'the starting code is the first replay frame');

  const liveCandidateView = await call(controller.getInterview, { user: candidate, params: { roomId } });
  assert.equal(liveCandidateView.body.interview.problemStatement, 'Print twice the input.');

  const run = await call(controller.runInterviewTests, { user: owner, params: { roomId } });
  assert.equal(run.statusCode, 200);
  assert.equal(run.body.passed, 1);
  assert.equal(run.body.total, 2);

  const notes = await call(controller.saveNotes, { user: owner, params: { roomId }, body: { notes: 'Asked good questions.' } });
  assert.equal(notes.body.notes, 'Asked good questions.');
  assert.equal((await call(controller.saveNotes, { user: candidate, params: { roomId }, body: { notes: 'x' } })).statusCode, 403);

  const ended = await call(controller.endInterview, { user: owner, params: { roomId } });
  assert.equal(ended.body.interview.status, 'ended');

  const replay = await call(controller.getReplay, { user: owner, params: { roomId } });
  assert.equal(replay.body.frames[0].code.python, 'print(int(input()) * 2)');

  const badScore = await call(controller.saveScorecard, { user: owner, params: { roomId }, body: { ratings: [] } });
  assert.equal(badScore.statusCode, 400);
  const score = await call(controller.saveScorecard, {
    user: owner,
    params: { roomId },
    body: { ratings: [{ area: 'Problem solving', score: 4 }], notes: 'Solid', recommendation: 'yes' },
  });
  assert.equal(score.statusCode, 200);
  assert.equal(Room.docs.get(roomId).interviewPrivate.scorecard.ratings[0].score, 4);
  assert.equal((await call(controller.saveScorecard, { user: candidate, params: { roomId }, body: {} })).statusCode, 403);
});

test('creating an interview needs a problem and a valid language', async () => {
  const { controller } = setup();
  const noProblem = await call(controller.createInterview, { user: owner, body: { language: 'python' } });
  assert.equal(noProblem.statusCode, 400);
  const badLanguage = await call(controller.createInterview, {
    user: owner,
    body: { language: 'cobol', problemTitle: 'x', problemStatement: 'y' },
  });
  assert.equal(badLanguage.statusCode, 400);
});

test('changing the time limit of a live interview moves its end', async () => {
  const { controller } = setup();
  const created = await call(controller.createInterview, {
    user: owner,
    body: { language: 'c', problemTitle: 'p', problemStatement: 's', durationMinutes: 10 },
  });
  const { roomId } = created.body.room;
  const started = await call(controller.startInterview, { user: owner, params: { roomId } });
  const updated = await call(controller.updateSetup, { user: owner, params: { roomId }, body: { durationMinutes: 40 } });
  const startMs = new Date(started.body.interview.startedAt).getTime();
  assert.equal(new Date(updated.body.interview.endsAt).getTime() - startMs, 40 * MIN);
});

test('the room AI and agents are closed to the candidate in interview rooms', () => {
  const { canAccessRoom } = require('../mcp/roomService');
  const shared = { owner: OWNER, privacy: 'shared', collaborators: [{ user: CANDIDATE }] };
  assert.equal(canAccessRoom(shared, CANDIDATE), true);
  assert.equal(canAccessRoom({ ...shared, interview: { enabled: true } }, CANDIDATE), false);
  assert.equal(canAccessRoom({ ...shared, interview: { enabled: true } }, OWNER), true);
});

test('interviews are one to one: the owner leads, one candidate, nobody else', async () => {
  const live = require('../utils/interviewLive');
  const roomId = 'one-to-one-room';
  const saved = [];
  const Room = { updateOne: async (filter, update) => saved.push({ filter, update }) };
  live.remember({ roomId, owner: OWNER, interview: { enabled: true, durationMinutes: 30 } });

  assert.equal(live.joinRole(roomId, OWNER, [CANDIDATE]), 'interviewer');
  assert.equal(live.joinRole(roomId, CANDIDATE, []), 'candidate');
  assert.equal(live.joinRole(roomId, CANDIDATE, [CANDIDATE]), 'candidate', 'a second tab of the same person is fine');
  assert.equal(live.joinRole(roomId, 'cccccccccccccccccccccccc', [CANDIDATE]), 'full', 'someone else is already waiting');

  await live.setCandidate(Room, roomId, CANDIDATE);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].update.$set['interview.candidateUserId'], CANDIDATE);
  assert.equal(live.joinRole(roomId, CANDIDATE, []), 'candidate', 'the candidate can come back');
  assert.equal(live.joinRole(roomId, 'cccccccccccccccccccccccc', []), 'full', 'nobody else, even when the room is empty');

  await live.setCandidate(Room, roomId, 'cccccccccccccccccccccccc');
  assert.equal(saved.length, 1, 'the candidate is set once');

  assert.equal(live.joinRole('not-an-interview', CANDIDATE, [OWNER]), null, 'ordinary rooms are unchanged');
  live.forget(roomId);
});

test('leaving full screen during the interview is recorded and reported', async () => {
  const Room = makeRoomModel();
  const alerts = [];
  const controller = createInterviewController({
    Room,
    executeCode: async () => ({ status: 200, body: {} }),
    getTemplateCode: () => ({ python: '' }),
    live: { remember() {}, emitAlert: (roomId, alert) => alerts.push(alert) },
  });
  const created = await call(controller.createInterview, {
    user: owner,
    body: { language: 'python', problemTitle: 'p', problemStatement: 's', durationMinutes: 10 },
  });
  const { roomId } = created.body.room;

  const beforeStart = await call(controller.reportFullscreenExit, { user: candidate, params: { roomId } });
  assert.equal(beforeStart.body.recorded, false, 'nothing to record before the clock starts');

  await call(controller.startInterview, { user: owner, params: { roomId } });
  Room.docs.get(roomId).interview.candidateUserId = CANDIDATE;

  const first = await call(controller.reportFullscreenExit, { user: candidate, params: { roomId } });
  assert.equal(first.body.count, 1);
  assert.equal(alerts[0].type, 'fullscreen-exit');
  assert.equal(alerts[0].reason, 'left');

  await call(controller.reportFullscreenExit, { user: candidate, params: { roomId }, body: { reason: 'refused' } });
  assert.equal(alerts[1].reason, 'refused', 'a browser that refused full screen is reported as such');

  const stranger = { _id: 'cccccccccccccccccccccccc', name: 'Someone' };
  assert.equal((await call(controller.reportFullscreenExit, { user: stranger, params: { roomId } })).statusCode, 403);

  const view = await call(controller.getInterview, { user: owner, params: { roomId } });
  assert.equal(view.body.private.fullscreenExits.length, 2);
});
