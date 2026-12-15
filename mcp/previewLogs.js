// Recent console output and errors from each room's live preview.
//
// The preview runs inside the browsers of people who have the room open; their
// pages forward each console line here over Socket.IO ('preview-log'), so an
// agent can check whether its change rendered or threw. Kept in memory only:
// the last 200 lines per room, for at most an hour.

const MAX_LINES = 200;
const MAX_AGE_MS = 60 * 60 * 1000;
const TYPES = new Set(['console', 'info', 'warn', 'error', 'runtime-error', 'status']);

const store = new Map(); // roomId → [{ at, type, text }]
const waiters = new Map(); // roomId → Set<() => void>

const record = (roomId, type, payload) => {
  if (typeof roomId !== 'string' || !TYPES.has(type)) return;
  const text = String(payload ?? '').slice(0, 2000);
  const lines = store.get(roomId) || [];
  const now = Date.now();
  // Several viewers forward the same line; keep one copy.
  const duplicate = lines.slice(-20).some((line) => line.type === type && line.text === text && now - line.at < 2000);
  if (!duplicate) {
    lines.push({ at: now, type, text });
    store.set(roomId, lines.filter((line) => now - line.at < MAX_AGE_MS).slice(-MAX_LINES));
  }
  (waiters.get(roomId) || new Set()).forEach((wake) => wake());
};

const read = (roomId, sinceMs = 0) => (store.get(roomId) || []).filter((line) => line.at > sinceMs);

// Resolves once the preview has gone quiet after `sinceMs` (no new line for
// `quietMs`) or after `timeoutMs`, whichever comes first.
const waitForSettle = (roomId, sinceMs, { quietMs = 1200, timeoutMs = 8000 } = {}) => new Promise((resolve) => {
  let quietTimer = null;
  const set = waiters.get(roomId) || new Set();
  waiters.set(roomId, set);

  const finish = () => {
    clearTimeout(quietTimer);
    clearTimeout(hardTimer);
    set.delete(onLine);
    resolve(read(roomId, sinceMs));
  };
  const onLine = () => {
    clearTimeout(quietTimer);
    quietTimer = setTimeout(finish, quietMs);
  };
  const hardTimer = setTimeout(finish, timeoutMs);
  set.add(onLine);
  if (read(roomId, sinceMs).length) onLine();
});

module.exports = { record, read, waitForSettle };
