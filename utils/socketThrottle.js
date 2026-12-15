// Per-socket throttle for CODE_CHANGE floods.
//
// A CODE_CHANGE carries the whole file, so only the latest one matters. Up to
// `limit` changes per `windowMs` are relayed straight away; past that, the
// newest change for each room + editor is held and sent when the window ends.
// Nothing is lost: the room always ends on the sender's latest code.

const DEFAULT_LIMIT = Number(process.env.SOCKET_CODE_CHANGES_PER_SECOND) || 40;

const createCodeChangeThrottle = ({ limit = DEFAULT_LIMIT, windowMs = 1000, now = Date.now } = {}) => {
  let windowStart = 0;
  let count = 0;
  let timer = null;
  const held = new Map(); // `${roomId}\u0000${editorType}` → send()

  const flush = () => {
    timer = null;
    windowStart = now();
    count = 0;
    const pending = [...held.values()];
    held.clear();
    pending.forEach((send) => {
      count += 1;
      send();
    });
  };

  // Relays now, or holds `send` until the window ends. Returns true when sent now.
  const submit = (key, send) => {
    const time = now();
    if (time - windowStart >= windowMs && !timer) {
      windowStart = time;
      count = 0;
    }
    if (count < limit && !timer) {
      count += 1;
      send();
      return true;
    }
    held.set(key, send);
    if (!timer) {
      timer = setTimeout(flush, Math.max(0, windowStart + windowMs - time));
      if (typeof timer.unref === 'function') timer.unref();
    }
    return false;
  };

  // On disconnect: send what is held right away, so the last edit still lands.
  const close = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const pending = [...held.values()];
    held.clear();
    pending.forEach((send) => send());
  };

  return { submit, close, get heldCount() { return held.size; } };
};

module.exports = { createCodeChangeThrottle };
