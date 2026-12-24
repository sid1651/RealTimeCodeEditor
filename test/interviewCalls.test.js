const test = require('node:test');
const assert = require('node:assert/strict');
const { createInterviewCalls, getIceServers } = require('../utils/interviewCalls');

const ROOM = 'room-1';

const setup = ({ isInterview = true, graceMs = 20 } = {}) => {
  const sockets = new Map();
  const people = new Map();
  const io = {
    of: () => ({
      to: (target) => ({
        emit: (event, payload) => sockets.forEach((socket) => {
          if (socket.id === target || socket.rooms.has(target)) socket.received.push({ event, payload });
        }),
      }),
    }),
  };
  const calls = createInterviewCalls({
    io,
    graceMs,
    getInfo: (id) => people.get(id),
    live: { isInterview: () => isInterview, isInterviewer: (_, userId) => userId === 'owner' },
    iceServers: () => [{ urls: ['stun:test'] }],
  });
  const connect = (id, userId, { inRoom = true } = {}) => {
    const handlers = {};
    const socket = {
      id,
      rooms: new Set(inRoom ? [id, ROOM] : [id]),
      received: [],
      on: (event, handler) => { handlers[event] = handler; },
      send: (event, payload) => { let answer; handlers[event](payload, (value) => { answer = value; }); return answer; },
      got: (event) => socket.received.filter((item) => item.event === event).map((item) => item.payload),
    };
    sockets.set(id, socket);
    people.set(id, { username: userId, userId });
    calls.register(socket);
    return socket;
  };
  return { calls, connect };
};
const join = (socket, callId, media = { audio: true, video: true }) => socket.send('call-join', { roomId: ROOM, callId, media });
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

test('both sides join, see each other and exchange signals', () => {
  const { connect } = setup();
  const owner = connect('a', 'owner');
  const guest = connect('b', 'guest');
  assert.equal(join(owner, 'call-a').role, 'interviewer');
  const reply = join(guest, 'call-b', { audio: true, video: false });
  assert.equal(reply.role, 'candidate');
  assert.deepEqual(reply.iceServers, [{ urls: ['stun:test'] }]);
  assert.deepEqual(reply.participants.map((p) => [p.role, p.callId, p.media.video]), [['interviewer', 'call-a', true], ['candidate', 'call-b', false]]);

  owner.send('call-signal', { roomId: ROOM, toCallId: 'call-b', data: { description: { type: 'offer' } } });
  assert.deepEqual(guest.got('call-signal')[0], { roomId: ROOM, fromCallId: 'call-a', toCallId: 'call-b', data: { description: { type: 'offer' } } });
  // A message for a call that is over goes nowhere.
  owner.send('call-signal', { roomId: ROOM, toCallId: 'old', data: { candidate: {} } });
  assert.equal(guest.got('call-signal').length, 1);

  guest.send('call-media', { roomId: ROOM, media: { audio: false, video: true } });
  assert.deepEqual(owner.got('call-state').at(-1).participants[1].media, { audio: false, video: true });
  guest.send('call-leave', { roomId: ROOM });
  assert.equal(owner.got('call-state').at(-1).participants.length, 1);
  assert.equal(owner.got('call-state').at(-1).left, 'call-b');
});

test('someone not admitted, or in an ordinary room, cannot join or listen', () => {
  const { connect } = setup();
  const waiting = connect('w', 'guest', { inRoom: false });
  assert.equal(join(waiting, 'call-w').ok, false);
  assert.equal(waiting.send('call-state-request', { roomId: ROOM }).ok, false);
  assert.equal(join(setup({ isInterview: false }).connect('a', 'owner'), 'call-a').ok, false);
});

test('joining from another tab takes over the seat', () => {
  const { connect } = setup();
  const first = connect('a1', 'owner');
  const second = connect('a2', 'owner');
  join(first, 'call-1');
  assert.equal(join(second, 'call-2').participants.length, 1);
  assert.equal(first.got('call-replaced')[0].callId, 'call-1');
  // The old tab can no longer speak for, or end, the call.
  first.send('call-leave', { roomId: ROOM });
  assert.equal(second.send('call-state-request', { roomId: ROOM }).participants[0].callId, 'call-2');
});

test('a dropped connection keeps its seat for a moment; leaving the page does not', async () => {
  const { connect } = setup();
  const owner = connect('a', 'owner');
  const guest = connect('b', 'guest');
  join(owner, 'call-a');
  join(guest, 'call-b');
  const people = () => owner.send('call-state-request', { roomId: ROOM }).participants.length;

  guest.send('disconnecting', 'transport close');
  assert.equal(people(), 2);
  const back = connect('b2', 'guest');
  join(back, 'call-b');
  assert.equal(back.got('call-replaced').length, 0);
  await wait(50);
  assert.equal(people(), 2);

  back.send('disconnecting', 'transport close');
  await wait(50);
  assert.equal(people(), 1);

  join(back, 'call-c');
  back.send('disconnecting', 'client namespace disconnect');
  assert.equal(people(), 1);
});

test('TURN servers come from the environment', () => {
  assert.equal(getIceServers({}).length, 1);
  assert.deepEqual(getIceServers({ TURN_URLS: 'turn:a, turns:b', TURN_USERNAME: 'u', TURN_CREDENTIAL: 'c' })[1], {
    urls: ['turn:a', 'turns:b'], username: 'u', credential: 'c',
  });
});
