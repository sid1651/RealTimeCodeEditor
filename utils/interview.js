// Interview mode: the rules, kept free of Express and Mongoose so they can be
// tested on their own. The interviewer is the room owner; everyone else in an
// interview room is treated as a candidate.

const crypto = require('crypto');
const { readRoomFiles, roomEntry } = require('./projectFiles');

const LIMITS = {
  title: 160,
  statement: 20000,
  notes: 20000,
  testField: 20000,
  testName: 80,
  tests: 30,
  minMinutes: 1,
  maxMinutes: 600,
  timelineFrames: 3000,
  ratingAreas: 8,
  areaName: 60,
};

const SCORECARD_AREAS = ['Problem solving', 'Code quality', 'Communication', 'Testing & edge cases'];
const RECOMMENDATIONS = ['strong_no', 'no', 'yes', 'strong_yes'];
const TESTABLE_LANGUAGES = new Set(['python', 'c', 'cpp', 'vanilla']);

const toId = (value) => (value?._id || value)?.toString?.() || '';
const isOwner = (room, userId) => Boolean(userId) && toId(room?.owner) === String(userId);
const isInterviewRoom = (room) => Boolean(room?.interview?.enabled);
const time = (value) => (value ? new Date(value).getTime() : null);

// ready: created, clock not started. live: clock running. ended: time ran
// out or the interviewer ended it.
const interviewStatus = (interview, now = Date.now()) => {
  if (!interview?.enabled) return 'none';
  if (interview.endedAt) return 'ended';
  if (!interview.startedAt) return 'ready';
  if (interview.endsAt && now >= time(interview.endsAt)) return 'ended';
  return 'live';
};

// Candidates can only change code while the clock runs. The interviewer can
// always edit (to set up starter code before, or to show a fix after).
const isCodeLocked = (room, userId, now = Date.now()) => {
  if (!isInterviewRoom(room) || isOwner(room, userId)) return false;
  return interviewStatus(room.interview, now) !== 'live';
};

// What anyone in the room may see. The problem stays hidden from the
// candidate until the clock starts.
const publicInterview = (interview, { isInterviewer = false, now = Date.now() } = {}) => {
  if (!interview?.enabled) return null;
  const status = interviewStatus(interview, now);
  const showProblem = isInterviewer || status !== 'ready';
  return {
    enabled: true,
    status,
    problemTitle: interview.problemTitle || '',
    problemStatement: showProblem ? (interview.problemStatement || '') : '',
    durationMinutes: interview.durationMinutes || 45,
    startedAt: interview.startedAt || null,
    endsAt: interview.endsAt || null,
    endedAt: interview.endedAt || (status === 'ended' && interview.endsAt ? interview.endsAt : null),
    serverNow: new Date(now).toISOString(),
  };
};

const clipText = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

const normalizeTests = (list) => {
  if (!Array.isArray(list)) return [];
  return list.slice(0, LIMITS.tests).map((test, index) => ({
    testId: typeof test?.testId === 'string' && /^[\w-]{1,40}$/.test(test.testId)
      ? test.testId
      : `t_${crypto.randomBytes(5).toString('hex')}`,
    name: clipText(test?.name, LIMITS.testName).trim() || `Test ${index + 1}`,
    input: clipText(test?.input, LIMITS.testField),
    expectedOutput: clipText(test?.expectedOutput, LIMITS.testField),
  })).filter((test) => test.input || test.expectedOutput);
};

// Validates the interviewer's setup. Only fields present are returned, so
// the same function serves create (all fields) and update (some fields).
const normalizeSetup = (body = {}, { requireProblem = false } = {}) => {
  const errors = [];
  const setup = {};

  if (body.problemTitle !== undefined || requireProblem) {
    setup.problemTitle = clipText(body.problemTitle, LIMITS.title).trim();
    if (requireProblem && !setup.problemTitle) errors.push('Give the problem a title.');
  }
  if (body.problemStatement !== undefined || requireProblem) {
    setup.problemStatement = clipText(body.problemStatement, LIMITS.statement).trim();
    if (requireProblem && !setup.problemStatement) errors.push('Write the problem statement.');
  }
  if (body.durationMinutes !== undefined || requireProblem) {
    const minutes = Math.round(Number(body.durationMinutes ?? 45));
    if (!Number.isFinite(minutes) || minutes < LIMITS.minMinutes || minutes > LIMITS.maxMinutes) {
      errors.push(`The time limit must be between ${LIMITS.minMinutes} and ${LIMITS.maxMinutes} minutes.`);
    } else {
      setup.durationMinutes = minutes;
    }
  }
  if (body.tests !== undefined) {
    setup.tests = normalizeTests(body.tests);
  }

  return { setup, errors };
};

// Program output matches when it is the same apart from line endings and
// trailing spaces / blank lines.
const normalizeOutput = (value = '') => String(value)
  .replace(/\r\n?/g, '\n')
  .split('\n')
  .map((line) => line.replace(/\s+$/, ''))
  .join('\n')
  .replace(/\n+$/, '');

const outputsMatch = (actual, expected) => normalizeOutput(actual) === normalizeOutput(expected);

// What to send to executeCode for one test of this room, or an error.
const buildRunRequest = (room, input) => {
  const language = room.language || 'vanilla';
  if (!TESTABLE_LANGUAGES.has(language)) {
    return { error: 'Test cases run for Python, C, C++ and JavaScript rooms. React rooms have no program output to compare.' };
  }
  if (language === 'vanilla') {
    return { request: { language: 'javascript', code: room.code?.javascript || '', input } };
  }
  const { files } = readRoomFiles(room);
  const entry = roomEntry(room, files);
  if (!entry) return { error: 'This room has no file to run.' };
  return { request: { language, files, entry, input } };
};

// Runs every test, one after another (the execution service is rate
// limited), and compares output.
const runTests = async ({ room, tests, executeCode }) => {
  const results = [];
  for (const test of tests) {
    const built = buildRunRequest(room, test.input || '');
    if (built.error) {
      return { error: built.error, results: [] };
    }
    let status = 'error';
    let output = '';
    let error = '';
    let runTime = '';
    try {
      const { status: httpStatus, body } = await executeCode(built.request);
      if (httpStatus >= 400) {
        error = body?.message || 'The program could not be run.';
      } else {
        output = body?.output || '';
        error = body?.error || '';
        runTime = body?.time || '';
        status = body?.status || 'unknown';
      }
    } catch (runError) {
      error = runError.message || 'The program could not be run.';
    }
    const passed = !error && outputsMatch(output, test.expectedOutput);
    results.push({
      testId: test.testId,
      name: test.name,
      passed,
      status: passed ? 'passed' : (error ? 'error' : 'failed'),
      output: output.slice(0, 4000),
      expectedOutput: (test.expectedOutput || '').slice(0, 4000),
      error: String(error).slice(0, 2000),
      time: String(runTime || ''),
    });
    if (status === 'error' && !results[results.length - 1].error) {
      results[results.length - 1].error = 'The program failed to run.';
    }
  }
  return { results };
};

// The code fields a save changed, compared with what the room held before.
const changedCode = (before = {}, incoming = {}) => {
  const changed = {};
  Object.entries(incoming || {}).forEach(([key, value]) => {
    if (typeof value !== 'string') return;
    if ((before?.[key] ?? '') !== value) changed[key] = value;
  });
  return changed;
};

// Rebuilds the full code at each frame from the change-only timeline.
const replayFrames = (timeline = []) => {
  let state = {};
  return timeline
    .filter((frame) => frame && frame.code && typeof frame.code === 'object')
    .sort((a, b) => time(a.at) - time(b.at))
    .map((frame) => {
      state = { ...state, ...frame.code };
      return { at: frame.at, by: frame.by || '', changed: Object.keys(frame.code), code: state };
    });
};

const normalizeScorecard = (body = {}) => {
  const errors = [];
  const seen = new Set();
  const ratings = (Array.isArray(body.ratings) ? body.ratings : [])
    .slice(0, LIMITS.ratingAreas)
    .map((rating) => ({
      area: clipText(rating?.area, LIMITS.areaName).trim(),
      score: Math.round(Number(rating?.score)),
    }))
    .filter((rating) => {
      if (!rating.area || seen.has(rating.area.toLowerCase())) return false;
      seen.add(rating.area.toLowerCase());
      return true;
    });

  ratings.forEach((rating) => {
    if (!Number.isFinite(rating.score) || rating.score < 1 || rating.score > 5) {
      errors.push(`Rate "${rating.area}" from 1 to 5.`);
    }
  });
  if (!ratings.length) errors.push('Rate at least one area.');

  const recommendation = RECOMMENDATIONS.includes(body.recommendation) ? body.recommendation : '';

  return {
    errors,
    scorecard: {
      ratings,
      notes: clipText(body.notes, LIMITS.notes),
      recommendation,
    },
  };
};

module.exports = {
  LIMITS,
  SCORECARD_AREAS,
  RECOMMENDATIONS,
  isOwner,
  isInterviewRoom,
  interviewStatus,
  isCodeLocked,
  publicInterview,
  normalizeTests,
  normalizeSetup,
  normalizeOutput,
  outputsMatch,
  buildRunRequest,
  runTests,
  changedCode,
  replayFrames,
  normalizeScorecard,
};
