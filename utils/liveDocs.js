const { randomUUID } = require('node:crypto');
const Y = require('yjs');
const ACTIONS = require('../src/Actions');
const { replaceText } = require('../src/editor/textDiff');

// Lets several people type in the same file at once without overwriting each
// other. Each file that is open in someone's editor has one shared Yjs
// document here; editors send small changes to it, and Yjs merges changes made
// at the same moment. The pages' side is src/editor/liveDoc.js.
//
// Whole-file writes (Claude over MCP, snapshots, imports, an AI fix) still
// arrive as text. For an open file they become a change to the shared
// document (setText), so editors follow and nobody's typing is lost.
//
// Editors in a document get DOC_UPDATE. Everyone else in the room still needs
// the text (file list, preview, saving): they get CODE_CHANGE, as before.
//
// Documents live in this process's memory. Like the room leader and waiting
// list in server.js, they are not shared between server instances.

const FILE_PREFIX = 'react-file:';
const TEXT_KEY = 'code';
const SEP = '\u0000';
// How long a document outlives its last editor, so people who lost their
// connection come back to the same one.
const KEEP_MS = 2 * 60 * 1000;
// Others in the room get the whole text at most this often while someone types.
const TEXT_EVERY_MS = 150;

// The way Monaco holds text, so positions mean the same on both sides.
const normalizeText = (text) => String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

const createLiveDocs = ({ io, canEdit = () => true, keepMs = KEEP_MS, textEveryMs = TEXT_EVERY_MS }) => {
  const docs = new Map(); // namespace, room and file -> entry

  const keyOf = (namespace, roomId, file) => [namespace, roomId, file].join(SEP);
  const find = (namespace, roomId, file) => docs.get(keyOf(namespace, roomId, file));

  const sendText = (entry, exceptSocketId) => {
    clearTimeout(entry.textTimer);
    entry.textTimer = null;
    io.of(entry.namespace).to(entry.roomId).except([...entry.editors, exceptSocketId].filter(Boolean))
      .emit(ACTIONS.CODE_CHANGE, { code: entry.text.toString(), editorType: entry.file });
  };
  const sendTextSoon = (entry) => {
    if (entry.textTimer) return;
    entry.textTimer = setTimeout(() => sendText(entry), textEveryMs);
    entry.textTimer.unref?.();
  };

  const drop = (entry) => {
    clearTimeout(entry.textTimer);
    clearTimeout(entry.keepTimer);
    entry.doc.destroy();
    docs.delete(entry.key);
  };

  const create = ({ namespace, roomId, file, epoch }) => {
    const doc = new Y.Doc();
    const key = keyOf(namespace, roomId, file);
    const entry = {
      key, namespace, roomId, file, doc,
      text: doc.getText(TEXT_KEY),
      // Names this document's history. A page holding a document with another
      // history must not merge it in: the text would appear twice.
      epoch: epoch || randomUUID(),
      editors: new Set(),
      textTimer: null,
      keepTimer: null,
    };
    // origin: the socket id a change came from, or null for the server's own.
    doc.on('update', (update, origin) => {
      const others = [...entry.editors].filter((id) => id !== origin);
      if (!others.length) return;
      io.of(namespace).to(others).emit(ACTIONS.DOC_UPDATE, { roomId, file, epoch: entry.epoch, update: Buffer.from(update) });
    });
    docs.set(key, entry);
    return entry;
  };

  const open = (socket, namespace, { roomId, file, epoch, state, text }) => {
    let entry = find(namespace, roomId, file);
    const mayEdit = canEdit(socket, roomId);
    const hasState = Boolean(state && epoch);
    let reset = false;

    if (!entry) {
      // Someone who may only watch must not decide what the document says.
      if (!mayEdit) return { ok: false, reason: 'no-editor' };
      // After a server restart the first editor back brings the document.
      entry = create({ namespace, roomId, file, epoch: hasState ? String(epoch).slice(0, 64) : null });
      if (hasState) Y.applyUpdate(entry.doc, new Uint8Array(state), socket.id);
      else entry.text.insert(0, normalizeText(text));
    } else if (hasState) {
      if (entry.epoch !== epoch || !mayEdit) reset = true;
      else {
        const before = entry.text.toString();
        Y.applyUpdate(entry.doc, new Uint8Array(state), socket.id);
        if (entry.text.toString() !== before) sendTextSoon(entry);
      }
    }

    entry.editors.add(socket.id);
    clearTimeout(entry.keepTimer);
    entry.keepTimer = null;
    return {
      ok: true,
      reset,
      epoch: entry.epoch,
      state: Buffer.from(Y.encodeStateAsUpdate(entry.doc)),
      vector: Buffer.from(Y.encodeStateVector(entry.doc)),
    };
  };

  const close = (entry, socketId) => {
    if (!entry.editors.delete(socketId) || entry.editors.size) return;
    clearTimeout(entry.keepTimer);
    entry.keepTimer = setTimeout(() => drop(entry), keepMs);
    entry.keepTimer.unref?.();
  };

  // A whole file was written. Returns false when nobody has it open: the
  // caller then sends the text to the room itself.
  const setText = (namespace, roomId, file, code, { from = null } = {}) => {
    const entry = find(namespace, roomId, file);
    if (!entry) return false;
    entry.doc.transact(() => replaceText(entry.text, normalizeText(code)), null);
    sendText(entry, from);
    return true;
  };

  // A whole project was sent. `changed` lists the files the sender changed;
  // for other open files the sender's copy may be a moment old, so the shared
  // document's text is used. Without `changed`, every file counts as changed.
  // Returns the project to pass on.
  const applyProject = (namespace, roomId, code, changed) => {
    const prefix = keyOf(namespace, roomId, FILE_PREFIX);
    const open = [...docs.values()].filter((entry) => entry.key.startsWith(prefix));
    if (!open.length) return code;
    let files;
    try {
      files = JSON.parse(code);
    } catch {
      return code;
    }
    if (!files || typeof files !== 'object' || Array.isArray(files)) return code;
    const written = Array.isArray(changed) ? new Set(changed) : null;
    open.forEach((entry) => {
      const path = entry.file.slice(FILE_PREFIX.length);
      if (typeof files[path] !== 'string') {
        if (!entry.editors.size) drop(entry); // deleted or renamed
        return;
      }
      if (!written || written.has(path)) setText(namespace, roomId, entry.file, files[path]);
      files[path] = entry.text.toString();
    });
    return JSON.stringify(files);
  };

  // What an open file says right now; undefined when nobody has it open.
  const getText = (namespace, roomId, file) => find(namespace, roomId, file)?.text.toString();

  // `files` with the newest text of every file that is open in an editor.
  const withOpenFiles = (namespace, roomId, files) => {
    const next = { ...files };
    Object.keys(files).forEach((path) => {
      next[path] = getText(namespace, roomId, `${FILE_PREFIX}${path}`) ?? files[path];
    });
    return next;
  };

  const register = (socket, namespace) => {
    const valid = ({ roomId, file }) => typeof roomId === 'string' && socket.rooms.has(roomId)
      && typeof file === 'string' && file && file.length <= 600 && !file.includes(SEP);
    const answer = (ack, run) => {
      if (typeof ack !== 'function') return;
      try {
        ack(run());
      } catch (error) {
        console.error('Shared document error:', error.message);
        ack({ ok: false, reason: 'invalid' });
      }
    };

    socket.on(ACTIONS.DOC_OPEN, (payload, ack) => answer(ack, () => (
      valid(payload || {}) ? open(socket, namespace, payload) : { ok: false, reason: 'not-in-room' }
    )));

    socket.on(ACTIONS.DOC_UPDATE, (payload, ack) => answer(ack, () => {
      const { roomId, file, epoch, update } = payload || {};
      const entry = valid(payload || {}) ? find(namespace, roomId, file) : null;
      if (!entry || entry.epoch !== epoch || !entry.editors.has(socket.id)) return { ok: false, reason: 'not-open' };
      if (!canEdit(socket, roomId)) return { ok: false, reason: 'locked' };
      Y.applyUpdate(entry.doc, new Uint8Array(update), socket.id);
      sendTextSoon(entry);
      return { ok: true };
    }));

    socket.on(ACTIONS.DOC_CLOSE, (payload) => {
      const entry = payload && find(namespace, payload.roomId, payload.file);
      if (entry) close(entry, socket.id);
    });

    socket.on('disconnecting', () => {
      docs.forEach((entry) => {
        if (entry.namespace === namespace) close(entry, socket.id);
      });
    });
  };

  return { register, setText, applyProject, getText, withOpenFiles, size: () => docs.size };
};

module.exports = { createLiveDocs, normalizeText, FILE_PREFIX };
