/** @jest-environment node */
import ACTIONS from '../Actions';
import { connectLiveDoc, deltaToEdits } from './liveDoc';
import { diffText } from './textDiff';

const { createLiveDocs } = require('../../utils/liveDocs');

const ROOM = 'room-1';
const FILE = 'react-file:src/App.jsx';

// The few parts of Monaco the binding uses. Positions are plain offsets.
const monaco = {
  editor: { EndOfLineSequence: { LF: 0 }, EditorOption: { readOnly: 1 } },
  KeyCode: { KeyZ: 'z', KeyY: 'y' },
  Range: function Range(startLine, start, endLine, end) { Object.assign(this, { start, end }); },
};
const createEditor = () => {
  let text = '';
  const onChange = new Set();
  const onKey = new Set();
  const change = (edits) => {
    const changes = [...edits].sort((a, b) => b.start - a.start);
    changes.forEach((edit) => { text = text.slice(0, edit.start) + edit.text + text.slice(edit.end); });
    const event = { isFlush: false, changes: changes.map((e) => ({ rangeOffset: e.start, rangeLength: e.end - e.start, text: e.text })) };
    onChange.forEach((listener) => listener(event));
  };
  const listen = (set) => (listener) => { set.add(listener); return { dispose: () => set.delete(listener) }; };
  const model = {
    getValue: () => text,
    getValueLength: () => text.length,
    setEOL: () => {},
    getPositionAt: (offset) => ({ lineNumber: 1, column: offset }),
    applyEdits: (edits) => change(edits.map(({ range, text: next }) => ({ start: range.start, end: range.end, text: next }))),
    onDidChangeContent: listen(onChange),
  };
  return {
    getModel: () => model,
    getOption: () => false,
    onKeyDown: listen(onKey),
    type: (start, next, removed = 0) => change([{ start, end: start + removed, text: next }]),
    press: (keyCode, extra = {}) => onKey.forEach((listener) => listener({ ctrlKey: true, keyCode, preventDefault() {}, stopPropagation() {}, ...extra })),
    text: () => text,
  };
};

// A server and sockets where every message takes a moment, in order.
const createNetwork = ({ canEdit = () => true } = {}) => {
  const queue = [];
  const sockets = new Map();
  const settle = () => { while (queue.length) queue.shift()(); };
  const step = () => queue.shift()?.();
  const io = {
    of: () => {
      const chain = (targets, except) => ({
        to: (target) => chain([].concat(target), except),
        except: (ids) => chain(targets, ids),
        emit: (event, payload) => sockets.forEach((socket) => {
          const wanted = targets.some((target) => socket.server.rooms.has(target));
          if (wanted && !except.includes(socket.id)) queue.push(() => socket.connected && socket.fire(event, payload));
        }),
      });
      return chain([], []);
    },
  };
  const make = () => createLiveDocs({ io, canEdit: (socket) => canEdit(socket.id), textEveryMs: 5 });
  const net = { live: make(), settle, step, pending: () => queue.length };
  net.restart = () => {
    net.live = make();
    sockets.forEach((socket) => { socket.handlers = {}; net.live.register(socket.server, '/js'); });
  };
  net.connect = (id) => {
    const listeners = {};
    const socket = {
      id,
      connected: true,
      handlers: {},
      seen: [],
      on: (event, listener) => { (listeners[event] ||= new Set()).add(listener); },
      off: (event, listener) => listeners[event]?.delete(listener),
      fire: (event, payload) => { socket.seen.push(event); listeners[event]?.forEach((listener) => listener(payload)); },
      emit: (event, payload, ack) => queue.push(() => {
        if (!socket.connected) return;
        socket.handlers[event]?.(payload, (reply) => queue.push(() => socket.connected && ack?.(reply)));
      }),
      timeout: () => ({ emit: (event, payload, ack) => socket.emit(event, payload, (reply) => ack(null, reply)) }),
      drop: () => { socket.handlers.disconnecting?.(); socket.connected = false; socket.fire('disconnect'); },
      back: () => { socket.connected = true; socket.fire('connect'); },
      server: { id, rooms: new Set([id, ROOM]), on: (event, handler) => { socket.handlers[event] = handler; } },
    };
    sockets.set(id, socket);
    net.live.register(socket.server, '/js');
    return socket;
  };
  net.open = (socket, initial) => {
    const editor = createEditor();
    const page = { editor, texts: [], live: false };
    page.close = connectLiveDoc({
      socket, roomId: ROOM, file: FILE, editor, monaco,
      getInitialText: () => initial,
      onText: (text, info) => page.texts.push({ text, ...info }),
      onLiveChange: (live) => { page.live = live; },
    });
    return page;
  };
  return net;
};
const pair = (options) => {
  const net = createNetwork(options);
  const [a, b] = [net.connect('a'), net.connect('b')];
  const pageA = net.open(a, 'hello world');
  net.settle();
  const pageB = net.open(b, 'an older copy');
  net.settle();
  return { net, a, b, pageA, pageB };
};

test('two people typing at the same moment both keep their text', () => {
  const { net, pageA, pageB } = pair();
  expect(pageB.editor.text()).toBe('hello world');
  pageA.editor.type(0, 'A: ');
  pageB.editor.type(11, ' from B');
  net.settle();
  expect(pageA.editor.text()).toBe('A: hello world from B');
  expect(pageB.editor.text()).toBe('A: hello world from B');
  expect(pageA.texts.at(-1)).toEqual({ text: 'A: hello world from B', remote: true });
});

test('undo takes back only your own typing', () => {
  const { net, pageA, pageB } = pair();
  pageA.editor.type(0, 'mine ');
  net.settle();
  pageB.editor.type(16, ' theirs');
  net.settle();
  pageA.editor.press('z');
  net.settle();
  expect(pageA.editor.text()).toBe('hello world theirs');
  expect(pageB.editor.text()).toBe('hello world theirs');
  pageA.editor.press('z', { shiftKey: true });
  net.settle();
  expect(pageB.editor.text()).toBe('mine hello world theirs');
});

test('typing while disconnected is merged, also when the server restarted', () => {
  const { net, a, b, pageA, pageB } = pair();
  a.drop();
  pageA.editor.type(0, 'offline ');
  pageB.editor.type(11, '!');
  net.settle();
  a.back();
  net.settle();
  expect(pageA.editor.text()).toBe('offline hello world!');
  expect(pageB.editor.text()).toBe('offline hello world!');

  a.drop(); b.drop();
  net.restart();
  pageA.editor.type(0, '1');
  pageB.editor.type(20, '2');
  a.back(); b.back();
  net.settle();
  expect(pageA.editor.text()).toBe('1offline hello world!2');
  expect(pageB.editor.text()).toBe(pageA.editor.text());
});

test('a whole-file write reaches open editors and keeps concurrent typing', () => {
  const { net, pageA, pageB } = pair();
  pageA.editor.type(0, '// note\n');
  net.step();
  expect(net.live.setText('/js', ROOM, FILE, `${net.live.getText('/js', ROOM, FILE)}\r\nadded`)).toBe(true);
  pageB.editor.type(0, 'B');
  net.settle();
  expect(pageA.editor.text()).toBe(pageB.editor.text());
  expect(pageA.editor.text()).toContain('// note\n');
  expect(pageA.editor.text()).toContain('hello world\nadded');
  expect(net.live.setText('/js', ROOM, 'react-file:other.js', 'x')).toBe(false);
});

test('a project update keeps open files unless they are listed as changed', () => {
  const { net, pageA } = pair();
  const send = (changed) => JSON.parse(net.live.applyProject('/js', ROOM, JSON.stringify({ 'src/App.jsx': 'stale', 'b.js': 'b' }), changed));
  expect(send(['b.js'])).toEqual({ 'src/App.jsx': 'hello world', 'b.js': 'b' });
  expect(send(['src/App.jsx'])['src/App.jsx']).toBe('stale');
  net.settle();
  expect(pageA.editor.text()).toBe('stale');
});

test('someone who may not edit cannot change or start the document', () => {
  const locked = new Set();
  const { net, pageA, pageB } = pair({ canEdit: (id) => !locked.has(id) });
  locked.add('b');
  pageB.editor.type(0, 'late ');
  net.settle();
  expect(pageA.editor.text()).toBe('hello world');
  expect(pageB.editor.text()).toBe('hello world');

  const other = createNetwork({ canEdit: () => false });
  const watcher = other.open(other.connect('w'), 'made up');
  other.settle();
  expect(watcher.live).toBe(false);
  expect(other.live.size()).toBe(0);
  watcher.close();
});

test('others in the room still get the text, editors do not', async () => {
  const { net, a, pageB } = pair();
  const c = net.connect('c');
  pageB.editor.type(0, 'x');
  net.settle();
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  net.settle();
  expect(c.seen).toContain(ACTIONS.CODE_CHANGE);
  expect(a.seen).not.toContain(ACTIONS.CODE_CHANGE);
});

test('random edits from three people always end the same', () => {
  let seed = 7;
  const random = (max) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; };
  const net = createNetwork();
  const pages = ['a', 'b', 'c'].map((id) => { const page = net.open(net.connect(id), 'start 😀 text'); net.settle(); return page; });
  for (let i = 0; i < 600; i += 1) {
    const { editor } = pages[random(3)];
    const length = editor.text().length;
    // Like Monaco, never start or end inside an emoji.
    const snap = (offset) => (/[\uDC00-\uDFFF]/.test(editor.text()[offset] || '') ? offset - 1 : offset);
    if (random(12) === 0) editor.press('z');
    else if (random(30) === 0) net.live.setText('/js', ROOM, FILE, `w${i}${net.live.getText('/js', ROOM, FILE).slice(random(4))}`);
    else {
      const at = snap(random(length + 1));
      const end = Math.max(at, snap(Math.min(at + random(4), length)));
      editor.type(at, ['a', 'xyz', '\n', '🎉'][random(4)], end - at);
    }
    for (let n = random(6); n; n -= 1) net.step();
  }
  net.settle();
  expect(pages[1].editor.text()).toBe(pages[0].editor.text());
  expect(pages[2].editor.text()).toBe(pages[0].editor.text());
  expect(net.live.getText('/js', ROOM, FILE)).toBe(pages[0].editor.text());
});

test('text differences never cut an emoji in half', () => {
  expect(diffText('a😀b', 'a😁b')).toEqual({ start: 1, end: 3, text: '😁' });
  expect(diffText('same', 'same')).toBe(null);
  expect(deltaToEdits([{ retain: 2 }, { insert: 'x' }, { delete: 3 }])).toEqual([{ start: 2, end: 5, text: 'x' }]);
});
