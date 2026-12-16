const { v4: uuidV4 } = require('uuid');
const {
  LIMITS,
  isOwner,
  interviewStatus,
  publicInterview,
  normalizeSetup,
  runTests,
  replayFrames,
  normalizeScorecard,
} = require('../utils/interview');

const LANGUAGES = ['vanilla', 'react', 'python', 'c', 'cpp'];

const getUserId = (req) => req.user?._id?.toString?.() || req.user?.id?.toString?.() || null;

// Built from its dependencies so tests can pass a fake Room model and a fake
// code runner.
const createInterviewController = ({ Room, executeCode, getTemplateCode, live }) => {
  const notify = (room) => live?.remember(room, { broadcast: true });

  const findRoom = (roomId, { withPrivate = false } = {}) => {
    const query = Room.findOne({ roomId });
    return withPrivate ? query.select('+interviewPrivate') : query;
  };

  // Loads an interview room the requester owns, or answers with an error.
  const loadOwnedInterview = async (req, res, options) => {
    const room = await findRoom(req.params.roomId, options);
    if (!room || !room.interview?.enabled) {
      res.status(404).json({ message: 'Interview not found.' });
      return null;
    }
    if (!isOwner(room, getUserId(req))) {
      res.status(403).json({ message: 'Only the interviewer can do this.' });
      return null;
    }
    if (!room.interviewPrivate && options?.withPrivate) {
      room.interviewPrivate = { notes: '', tests: [], timeline: [], lastRun: null, scorecard: null };
    }
    return room;
  };

  const privateView = (room) => {
    const priv = room.interviewPrivate || {};
    return {
      notes: priv.notes || '',
      tests: (priv.tests || []).map(({ testId, name, input, expectedOutput }) => ({ testId, name, input, expectedOutput })),
      lastRun: priv.lastRun || null,
      scorecard: priv.scorecard || null,
      timelineFrames: (priv.timeline || []).length,
      fullscreenExits: priv.fullscreenExits || [],
    };
  };

  const createInterview = async (req, res) => {
    const { title, language = 'python' } = req.body || {};
    if (!LANGUAGES.includes(language)) {
      return res.status(400).json({ message: 'Choose a room language.' });
    }
    const { setup, errors } = normalizeSetup(req.body, { requireProblem: true });
    if (errors.length) return res.status(400).json({ message: errors[0], errors });

    const roomTitle = (typeof title === 'string' && title.trim()) || `Interview: ${setup.problemTitle}`;
    const room = await Room.create({
      roomId: uuidV4(),
      title: roomTitle.slice(0, 120),
      owner: req.user._id,
      collaborators: [{ user: req.user._id, name: req.user.name, email: req.user.email }],
      language,
      // The candidate joins by link, so the room is shared; the leader still
      // admits them before they get in.
      privacy: 'shared',
      template: 'blank',
      code: getTemplateCode(language, 'blank'),
      interview: {
        enabled: true,
        problemTitle: setup.problemTitle,
        problemStatement: setup.problemStatement,
        durationMinutes: setup.durationMinutes,
      },
      interviewPrivate: {
        notes: '',
        tests: setup.tests || [],
        timeline: [],
      },
    });
    live?.remember(room);

    return res.status(201).json({
      room: { roomId: room.roomId, title: room.title, language: room.language },
      interview: publicInterview(room.interview, { isInterviewer: true }),
    });
  };

  const getInterview = async (req, res) => {
    const userId = getUserId(req);
    const room = await findRoom(req.params.roomId, { withPrivate: true });
    if (!room || !room.interview?.enabled) {
      return res.status(404).json({ message: 'This room is not an interview.' });
    }
    const interviewer = isOwner(room, userId);
    const canSee = interviewer
      || room.privacy === 'shared'
      || (room.collaborators || []).some((item) => item.user?.toString() === userId);
    if (!canSee) return res.status(403).json({ message: 'You do not have access to this interview.' });

    return res.json({
      isInterviewer: interviewer,
      interview: publicInterview(room.interview, { isInterviewer: interviewer }),
      ...(interviewer ? { private: privateView(room) } : {}),
    });
  };

  const updateSetup = async (req, res) => {
    const room = await loadOwnedInterview(req, res, { withPrivate: true });
    if (!room) return;
    const { setup, errors } = normalizeSetup(req.body);
    if (errors.length) return res.status(400).json({ message: errors[0], errors });

    const status = interviewStatus(room.interview);
    if (setup.durationMinutes !== undefined && status !== 'ready') {
      // Changing the length of a running clock moves its end.
      if (status === 'live') {
        room.interview.endsAt = new Date(new Date(room.interview.startedAt).getTime() + setup.durationMinutes * 60000);
      } else {
        delete setup.durationMinutes;
      }
    }
    ['problemTitle', 'problemStatement', 'durationMinutes'].forEach((key) => {
      if (setup[key] !== undefined) room.interview[key] = setup[key];
    });
    if (setup.tests) room.interviewPrivate.tests = setup.tests;
    await room.save();
    notify(room);

    return res.json({
      interview: publicInterview(room.interview, { isInterviewer: true }),
      private: privateView(room),
    });
  };

  const startInterview = async (req, res) => {
    const room = await loadOwnedInterview(req, res, { withPrivate: true });
    if (!room) return;
    if (interviewStatus(room.interview) !== 'ready') {
      return res.status(409).json({ message: 'This interview has already started.' });
    }
    const now = new Date();
    room.interview.startedAt = now;
    room.interview.endsAt = new Date(now.getTime() + room.interview.durationMinutes * 60000);
    room.interview.endedAt = null;
    // The first replay frame is the code the candidate starts from.
    room.interviewPrivate.timeline = [{ at: now, by: 'Start', code: { ...((typeof room.toObject === 'function' ? room.toObject().code : room.code) || {}) } }];
    room.markModified('interviewPrivate');
    await room.save();
    notify(room);
    return res.json({ interview: publicInterview(room.interview, { isInterviewer: true }) });
  };

  const endInterview = async (req, res) => {
    const room = await loadOwnedInterview(req, res);
    if (!room) return;
    const status = interviewStatus(room.interview);
    if (status === 'ready') return res.status(409).json({ message: 'The interview has not started.' });
    if (!room.interview.endedAt) {
      const now = new Date();
      const endsAt = room.interview.endsAt ? new Date(room.interview.endsAt) : now;
      room.interview.endedAt = endsAt < now ? endsAt : now;
      await room.save();
    }
    notify(room);
    return res.json({ interview: publicInterview(room.interview, { isInterviewer: true }) });
  };

  const saveNotes = async (req, res) => {
    const room = await loadOwnedInterview(req, res, { withPrivate: true });
    if (!room) return;
    room.interviewPrivate.notes = typeof req.body?.notes === 'string' ? req.body.notes.slice(0, LIMITS.notes) : '';
    room.markModified('interviewPrivate');
    await room.save();
    return res.json({ notes: room.interviewPrivate.notes });
  };

  const runInterviewTests = async (req, res) => {
    const room = await loadOwnedInterview(req, res, { withPrivate: true });
    if (!room) return;
    const tests = room.interviewPrivate.tests || [];
    if (!tests.length) return res.status(400).json({ message: 'Add a test case first.' });

    const { error, results } = await runTests({ room, tests, executeCode });
    if (error) return res.status(400).json({ message: error });

    const lastRun = { at: new Date(), results };
    room.interviewPrivate.lastRun = lastRun;
    room.markModified('interviewPrivate');
    await room.save();
    return res.json({
      lastRun,
      passed: results.filter((result) => result.passed).length,
      total: results.length,
    });
  };

  const getReplay = async (req, res) => {
    const room = await loadOwnedInterview(req, res, { withPrivate: true });
    if (!room) return;
    const frames = replayFrames(room.interviewPrivate.timeline || []);
    return res.json({ language: room.language, frames });
  };

  // The candidate's page reports each time they leave full screen while the
  // clock runs; the interviewer is told at once.
  const reportFullscreenExit = async (req, res) => {
    const room = await findRoom(req.params.roomId, { withPrivate: true });
    if (!room || !room.interview?.enabled) return res.status(404).json({ message: 'Interview not found.' });
    const userId = getUserId(req);
    if (isOwner(room, userId)) return res.json({ recorded: false });
    const candidate = room.interview.candidateUserId;
    if (candidate && String(candidate) !== String(userId)) return res.status(403).json({ message: 'You are not the candidate.' });
    if (interviewStatus(room.interview) !== 'live') return res.json({ recorded: false });
    if (!room.interviewPrivate) room.interviewPrivate = { notes: '', tests: [], timeline: [], fullscreenExits: [] };
    const exits = [...(room.interviewPrivate.fullscreenExits || []), new Date()].slice(-200);
    room.interviewPrivate.fullscreenExits = exits;
    room.markModified('interviewPrivate');
    await room.save();
    const reason = req.body?.reason === 'refused' ? 'refused' : 'left';
    live?.emitAlert?.(room.roomId, { type: 'fullscreen-exit', reason, count: exits.length, at: exits[exits.length - 1] });
    return res.json({ recorded: true, count: exits.length });
  };

  const saveScorecard = async (req, res) => {
    const room = await loadOwnedInterview(req, res, { withPrivate: true });
    if (!room) return;
    const { scorecard, errors } = normalizeScorecard(req.body);
    if (errors.length) return res.status(400).json({ message: errors[0], errors });
    room.interviewPrivate.scorecard = { ...scorecard, savedAt: new Date() };
    room.markModified('interviewPrivate');
    await room.save();
    return res.json({ scorecard: room.interviewPrivate.scorecard });
  };

  // Wraps each handler so a thrown error becomes a 500 reply.
  const safe = (handler, message) => async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      console.error(`[interview] ${message}:`, error.message);
      if (!res.headersSent) res.status(500).json({ message, details: error.message });
    }
  };

  return {
    createInterview: safe(createInterview, 'Unable to create the interview.'),
    getInterview: safe(getInterview, 'Unable to load the interview.'),
    updateSetup: safe(updateSetup, 'Unable to update the interview.'),
    startInterview: safe(startInterview, 'Unable to start the interview.'),
    endInterview: safe(endInterview, 'Unable to end the interview.'),
    saveNotes: safe(saveNotes, 'Unable to save notes.'),
    runInterviewTests: safe(runInterviewTests, 'Unable to run the tests.'),
    getReplay: safe(getReplay, 'Unable to load the replay.'),
    saveScorecard: safe(saveScorecard, 'Unable to save the scorecard.'),
    reportFullscreenExit: safe(reportFullscreenExit, 'Unable to record that.'),
  };
};

// Appends one replay frame (the code fields that changed) while the
// interview is live. Called after a room's code is saved.
const recordInterviewFrame = async (Room, room, changed, by) => {
  if (!room?.interview?.enabled || interviewStatus(room.interview) !== 'live') return;
  if (!changed || !Object.keys(changed).length) return;
  await Room.updateOne(
    { roomId: room.roomId },
    {
      $push: {
        'interviewPrivate.timeline': {
          $each: [{ at: new Date(), by: String(by || '').slice(0, 80), code: changed }],
          $slice: -LIMITS.timelineFrames,
        },
      },
    },
  );
};

module.exports = { createInterviewController, recordInterviewFrame };
