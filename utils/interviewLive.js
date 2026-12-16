// The live side of interview mode: tells everyone in a room when the clock
// starts or stops, and keeps a small in-memory copy of each interview room's
// clock so live code edits from the candidate can be dropped once time is up
// without a database read per keystroke.

const { isCodeLocked, isOwner, publicInterview } = require('./interview');

const INTERVIEW_STATE_EVENT = 'interview-state';

const rooms = new Map(); // roomId -> { owner, interview } (or null: not an interview room)
const endTimers = new Map();
let ioRef = null;

const init = (io) => {
  ioRef = io;
};

const emitState = (roomId, interview) => {
  if (!ioRef) return;
  // The problem is included only once the clock runs; before that the
  // candidate's copy has no statement.
  ioRef.of('/js').to(roomId).emit(INTERVIEW_STATE_EVENT, {
    roomId,
    interview: publicInterview(interview, { isInterviewer: false }),
  });
};

const scheduleEnd = (roomId, interview) => {
  clearTimeout(endTimers.get(roomId));
  endTimers.delete(roomId);
  if (!interview?.endsAt || interview.endedAt) return;
  const delay = new Date(interview.endsAt).getTime() - Date.now();
  if (delay < 0) return;
  // setTimeout caps at ~24.8 days; interviews are at most 10 hours.
  const timer = setTimeout(() => {
    endTimers.delete(roomId);
    emitState(roomId, rooms.get(roomId)?.interview || interview);
  }, delay + 250);
  timer.unref?.();
  endTimers.set(roomId, timer);
};

// Call with a room document (owner + interview) whenever its interview changes.
const remember = (room, { broadcast = false } = {}) => {
  if (!room?.roomId) return;
  if (!room.interview?.enabled) {
    rooms.set(room.roomId, null);
    return;
  }
  const interview = typeof room.interview.toObject === 'function' ? room.interview.toObject() : { ...room.interview };
  rooms.set(room.roomId, { owner: room.owner, interview });
  scheduleEnd(room.roomId, interview);
  if (broadcast) emitState(room.roomId, interview);
};

// Loads a room's clock once, the first time someone joins it.
const load = async (Room, roomId) => {
  if (!roomId || rooms.has(roomId)) return;
  try {
    const room = await Room.findOne({ roomId }).select('roomId owner interview').lean();
    if (room) remember(room);
  } catch (error) {
    console.error(`Failed to load interview state for ${roomId}:`, error.message);
  }
};

// True when a live edit from this user must be dropped.
const blocksEdit = (roomId, userId, now = Date.now()) => {
  const entry = rooms.get(roomId);
  if (!entry) return false;
  return isCodeLocked({ owner: entry.owner, interview: entry.interview }, userId, now);
};

const isInterview = (roomId) => Boolean(rooms.get(roomId));

const isInterviewer = (roomId, userId) => {
  const entry = rooms.get(roomId);
  return Boolean(entry) && isOwner({ owner: entry.owner }, userId);
};

// Interviews are one to one. For someone joining an interview room:
//   'interviewer' – the owner; always the room leader.
//   'candidate'   – may wait to be admitted (or rejoin if admitted before).
//   'full'        – someone else is already the candidate.
// `others` are the user ids of the non-owners already in the room or waiting.
const joinRole = (roomId, userId, others = []) => {
  const entry = rooms.get(roomId);
  if (!entry) return null;
  if (isOwner({ owner: entry.owner }, userId)) return 'interviewer';
  const candidate = entry.interview?.candidateUserId;
  if (candidate) return String(candidate) === String(userId) ? 'candidate' : 'full';
  const someoneElse = others.some((other) => other && String(other) !== String(userId || ''));
  return someoneElse ? 'full' : 'candidate';
};

// Records who the candidate is when the interviewer admits them.
const setCandidate = async (Room, roomId, userId) => {
  const entry = rooms.get(roomId);
  if (!entry || !userId || entry.interview?.candidateUserId) return;
  entry.interview = { ...entry.interview, candidateUserId: String(userId) };
  try {
    await Room.updateOne(
      { roomId, 'interview.candidateUserId': null },
      { $set: { 'interview.candidateUserId': String(userId) } },
    );
  } catch (error) {
    console.error(`Failed to save the candidate for ${roomId}:`, error.message);
  }
};

// Tells the room (the interviewer's page listens) that the candidate left
// full screen.
const INTERVIEW_ALERT_EVENT = 'interview-alert';
const emitAlert = (roomId, alert) => {
  ioRef?.of('/js').to(roomId).emit(INTERVIEW_ALERT_EVENT, { roomId, ...alert });
};

const forget = (roomId) => {
  rooms.delete(roomId);
  clearTimeout(endTimers.get(roomId));
  endTimers.delete(roomId);
};

module.exports = {
  INTERVIEW_STATE_EVENT,
  INTERVIEW_ALERT_EVENT,
  init,
  remember,
  load,
  blocksEdit,
  isInterview,
  isInterviewer,
  joinRole,
  setCandidate,
  emitAlert,
  forget,
};
