// Face-to-face calls in interview rooms: the interviewer and the candidate
// talk over video or voice while they work.
//
// Sound and picture go straight between the two browsers (WebRTC). This server
// only says who is in the call and passes on the messages the browsers use to
// find each other. Interviews are one to one, so a call has two seats:
// 'interviewer' (the room owner) and 'candidate'.

const EVENTS = {
  JOIN: 'call-join',
  LEAVE: 'call-leave',
  MEDIA: 'call-media',
  SIGNAL: 'call-signal',
  STATE: 'call-state',
  STATE_REQUEST: 'call-state-request',
  REPLACED: 'call-replaced',
};

// A dropped connection keeps its seat this long, so a short network blip does
// not end a call that is still running between the browsers.
const SEAT_GRACE_MS = 15 * 1000;
const MAX_SIGNAL_CHARS = 64 * 1024;

const DEFAULT_STUN = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'];

// STUN lets two browsers find a direct route. Some company and mobile networks
// block direct routes; those need a TURN relay, set with TURN_URLS,
// TURN_USERNAME and TURN_CREDENTIAL.
const getIceServers = (env = process.env) => {
  const list = (value) => String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
  const stun = list(env.STUN_URLS);
  const turn = list(env.TURN_URLS);
  const servers = [{ urls: stun.length ? stun : DEFAULT_STUN }];
  if (turn.length) {
    servers.push({ urls: turn, username: env.TURN_USERNAME || '', credential: env.TURN_CREDENTIAL || '' });
  }
  return servers;
};

const createInterviewCalls = ({ io, getInfo, live, graceMs = SEAT_GRACE_MS, iceServers = getIceServers }) => {
  const calls = new Map(); // roomId -> { interviewer: seat|null, candidate: seat|null }
  const namespace = () => io.of('/js');

  const cleanMedia = (media) => ({ audio: Boolean(media?.audio), video: Boolean(media?.video) });
  const publicState = (roomId) => {
    const call = calls.get(roomId) || {};
    return {
      roomId,
      participants: ['interviewer', 'candidate'].filter((role) => call[role]).map((role) => ({
        role,
        callId: call[role].callId,
        username: call[role].username,
        media: call[role].media,
      })),
    };
  };
  // left: the callId of someone who just hung up, so the other side stops at once.
  const broadcast = (roomId, left) => namespace().to(roomId)
    .emit(EVENTS.STATE, { ...publicState(roomId), ...(left ? { left } : {}) });

  // The seat this socket may use, or null when it is not in an interview room.
  const roleOf = (socket, roomId) => {
    if (typeof roomId !== 'string' || !socket.rooms.has(roomId) || !live.isInterview(roomId)) return null;
    const info = getInfo(socket.id);
    if (!info) return null;
    return live.isInterviewer(roomId, info.userId) ? 'interviewer' : 'candidate';
  };
  const seatOf = (socket, roomId) => {
    const role = roleOf(socket, roomId);
    const seat = role && calls.get(roomId)?.[role];
    return seat && seat.socketId === socket.id ? { role, seat } : null;
  };

  const leave = (roomId, role, callId) => {
    const call = calls.get(roomId);
    if (!call?.[role] || call[role].callId !== callId) return;
    clearTimeout(call[role].timer);
    call[role] = null;
    if (!call.interviewer && !call.candidate) calls.delete(roomId);
    broadcast(roomId, callId);
  };

  const register = (socket) => {
    const reply = (ack, value) => { if (typeof ack === 'function') ack(value); };

    socket.on(EVENTS.STATE_REQUEST, ({ roomId } = {}, ack) => {
      reply(ack, roleOf(socket, roomId) ? { ok: true, ...publicState(roomId) } : { ok: false });
    });

    socket.on(EVENTS.JOIN, ({ roomId, callId, media } = {}, ack) => {
      const role = roleOf(socket, roomId);
      if (!role || typeof callId !== 'string' || !callId || callId.length > 64) {
        reply(ack, { ok: false, message: 'You can only join the call of an interview you are in.' });
        return;
      }
      const call = calls.get(roomId) || { interviewer: null, candidate: null };
      const previous = call[role];
      clearTimeout(previous?.timer);
      // The same person joined from another tab: that one takes over.
      if (previous && previous.callId !== callId) {
        namespace().to(previous.socketId).emit(EVENTS.REPLACED, { roomId, callId: previous.callId });
      }
      call[role] = { socketId: socket.id, callId, username: getInfo(socket.id)?.username || 'Guest', media: cleanMedia(media), timer: null };
      calls.set(roomId, call);
      reply(ack, { ok: true, role, iceServers: iceServers(), ...publicState(roomId) });
      broadcast(roomId);
    });

    socket.on(EVENTS.MEDIA, ({ roomId, media } = {}) => {
      const mine = seatOf(socket, roomId);
      if (!mine) return;
      mine.seat.media = cleanMedia(media);
      broadcast(roomId);
    });

    socket.on(EVENTS.SIGNAL, ({ roomId, toCallId, data } = {}) => {
      const mine = seatOf(socket, roomId);
      if (!mine || !data || typeof data !== 'object') return;
      const other = calls.get(roomId)[mine.role === 'interviewer' ? 'candidate' : 'interviewer'];
      if (!other || other.callId !== toCallId || JSON.stringify(data).length > MAX_SIGNAL_CHARS) return;
      namespace().to(other.socketId).emit(EVENTS.SIGNAL, { roomId, fromCallId: mine.seat.callId, toCallId, data });
    });

    socket.on(EVENTS.LEAVE, ({ roomId } = {}) => {
      const mine = seatOf(socket, roomId);
      if (mine) leave(roomId, mine.role, mine.seat.callId);
    });

    socket.on('disconnecting', (reason) => {
      calls.forEach((call, roomId) => ['interviewer', 'candidate'].forEach((role) => {
        const seat = call[role];
        if (!seat || seat.socketId !== socket.id) return;
        // Leaving the page is final; anything else may come back.
        if (reason === 'client namespace disconnect') {
          leave(roomId, role, seat.callId);
          return;
        }
        clearTimeout(seat.timer);
        seat.timer = setTimeout(() => leave(roomId, role, seat.callId), graceMs);
        seat.timer.unref?.();
      }));
    });
  };

  return { register, publicState };
};

module.exports = { createInterviewCalls, getIceServers, CALL_EVENTS: EVENTS };
