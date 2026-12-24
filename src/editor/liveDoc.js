import * as Y from 'yjs';
import ACTIONS from '../Actions';
import { diffText, replaceText } from './textDiff';

// Connects one Monaco editor to the shared document of the file it shows, so
// people typing at the same moment never overwrite each other. The server's
// side is utils/liveDocs.js.
//
// - Opening a file asks the server for the shared document. The editor stays
//   read-only for that moment.
// - After a dropped connection both sides swap what the other missed; typing
//   offline is kept and merged in.
// - Undo only takes back your own changes, never someone else's.

const TEXT_KEY = 'code';
const LOCAL = 'local';
const REMOTE = 'remote';
const RETRY_MS = 700;
const WATCH_RETRY_MS = 2500;
const ANSWER_TIMEOUT_MS = 8000;

// Turns a Yjs change into Monaco edits. Both describe positions in the text
// as it was before the change.
export const deltaToEdits = (delta) => {
  const edits = [];
  let offset = 0;
  delta.forEach((part) => {
    if (part.retain) offset += part.retain;
    else if (part.insert !== undefined) edits.push({ start: offset, end: offset, text: part.insert });
    else if (part.delete) {
      const last = edits[edits.length - 1];
      if (last && last.end === offset) last.end += part.delete;
      else edits.push({ start: offset, end: offset + part.delete, text: '' });
      offset += part.delete;
    }
  });
  return edits;
};

export const connectLiveDoc = ({ socket, roomId, file, editor, monaco, getInitialText, onText, onLiveChange }) => {
  const model = editor.getModel();
  let doc = null;
  let yText = null;
  let undoManager = null;
  let epoch = null;
  let live = false; // the server has this editor on the document
  let applying = false; // the editor is being changed by us, not by typing
  let opening = false;
  let closed = false;
  let retryTimer = null;

  const editModel = (edits) => {
    if (!edits.length) return;
    applying = true;
    try {
      model.applyEdits(edits.map(({ start, end, text }) => {
        const from = model.getPositionAt(start);
        const to = model.getPositionAt(end);
        return {
          range: new monaco.Range(from.lineNumber, from.column, to.lineNumber, to.column),
          text,
          forceMoveMarkers: true,
        };
      }));
    } finally {
      applying = false;
    }
  };

  const matchModelToDoc = () => {
    const edit = diffText(model.getValue(), yText.toString());
    if (edit) editModel([edit]);
  };

  const forgetDoc = () => {
    undoManager?.destroy();
    doc?.destroy();
    doc = null;
    yText = null;
    undoManager = null;
    epoch = null;
    live = false;
  };

  const retrySoon = (after = RETRY_MS) => {
    clearTimeout(retryTimer);
    if (!closed) retryTimer = setTimeout(open, after); // eslint-disable-line no-use-before-define
  };

  const sendUpdate = (update) => {
    const sentEpoch = epoch;
    socket.emit(ACTIONS.DOC_UPDATE, { roomId, file, epoch, update }, (reply) => {
      if (closed || reply?.ok || sentEpoch !== epoch) return;
      // Not allowed (an interview's clock stopped, now a spectator): go back
      // to what the room has.
      if (reply?.reason !== 'not-open') forgetDoc();
      live = false;
      open(); // eslint-disable-line no-use-before-define
    });
  };

  const adopt = (state) => {
    model.setEOL(monaco.editor.EndOfLineSequence.LF);
    doc = new Y.Doc();
    yText = doc.getText(TEXT_KEY);
    Y.applyUpdate(doc, state, REMOTE);
    undoManager = new Y.UndoManager(yText, { trackedOrigins: new Set([LOCAL]), captureTimeout: 400 });

    yText.observe((event, transaction) => {
      if (transaction.origin !== LOCAL) editModel(deltaToEdits(event.delta));
      onText(yText.toString(), { remote: transaction.origin === REMOTE });
    });
    doc.on('update', (update, origin) => {
      if (origin !== REMOTE && live) sendUpdate(update);
    });
    matchModelToDoc();
  };

  function open() {
    clearTimeout(retryTimer);
    if (closed || opening || !socket.connected) return;
    opening = true;
    const askedWith = doc;
    socket.timeout(ANSWER_TIMEOUT_MS).emit(ACTIONS.DOC_OPEN, {
      roomId,
      file,
      ...(doc ? { epoch, state: Y.encodeStateAsUpdate(doc) } : { text: getInitialText() }),
    }, (error, reply) => {
      opening = false;
      if (closed) return;
      if (reply?.reason === 'no-editor') {
        // Only watching, and nobody who may edit has the file open: show the
        // room's text as it comes in, and look again later.
        forgetDoc();
        onLiveChange(false);
        retrySoon(WATCH_RETRY_MS);
        return;
      }
      if (error || !reply?.ok || askedWith !== doc) {
        retrySoon();
        return;
      }
      const state = new Uint8Array(reply.state);
      if (reply.reset) forgetDoc();
      epoch = reply.epoch;
      if (!doc) {
        adopt(state);
        live = true;
        onText(yText.toString(), { remote: true });
      } else {
        Y.applyUpdate(doc, state, REMOTE);
        live = true;
        // What was typed while the answer was on its way.
        const missing = Y.encodeStateAsUpdate(doc, new Uint8Array(reply.vector));
        if (missing.length > 2) sendUpdate(missing);
      }
      onLiveChange(true);
    });
  }

  const typing = model.onDidChangeContent((event) => {
    if (applying || !doc) return;
    doc.transact(() => {
      if (!event.isFlush) {
        [...event.changes].sort((a, b) => b.rangeOffset - a.rangeOffset).forEach((change) => {
          if (change.rangeLength) yText.delete(change.rangeOffset, change.rangeLength);
          if (change.text) yText.insert(change.rangeOffset, change.text);
        });
      }
      // The document must always say what the editor shows.
      if (event.isFlush || yText.length !== model.getValueLength()) {
        replaceText(yText, model.getValue());
      }
    }, LOCAL);
  });

  // Monaco's own undo would also take back other people's changes.
  const keys = editor.onKeyDown((event) => {
    const isMod = event.ctrlKey || event.metaKey;
    const isUndo = isMod && !event.altKey && event.keyCode === monaco.KeyCode.KeyZ;
    const isRedo = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.keyCode === monaco.KeyCode.KeyY;
    if (!isUndo && !isRedo) return;
    event.preventDefault();
    event.stopPropagation();
    if (!undoManager || editor.getOption(monaco.editor.EditorOption.readOnly)) return;
    if (isRedo || event.shiftKey) undoManager.redo();
    else undoManager.undo();
  });

  const onRemoteUpdate = (payload) => {
    if (payload?.roomId !== roomId || payload.file !== file || !doc) return;
    if (payload.epoch !== epoch) {
      open();
      return;
    }
    Y.applyUpdate(doc, new Uint8Array(payload.update), REMOTE);
  };
  // The page may take over a slightly older copy of this file along with other
  // files; give it the shared text again.
  const onWholeText = () => {
    setTimeout(() => {
      if (!closed && yText) onText(yText.toString(), { remote: true });
    }, 0);
  };
  const onDisconnect = () => { live = false; opening = false; };

  socket.on(ACTIONS.DOC_UPDATE, onRemoteUpdate);
  socket.on(ACTIONS.CODE_CHANGE, onWholeText);
  socket.on(ACTIONS.SYNC_CODE, onWholeText);
  socket.on('connect', open);
  socket.on('disconnect', onDisconnect);
  open();

  return () => {
    closed = true;
    clearTimeout(retryTimer);
    typing.dispose();
    keys.dispose();
    socket.off(ACTIONS.DOC_UPDATE, onRemoteUpdate);
    socket.off(ACTIONS.CODE_CHANGE, onWholeText);
    socket.off(ACTIONS.SYNC_CODE, onWholeText);
    socket.off('connect', open);
    socket.off('disconnect', onDisconnect);
    if (socket.connected) socket.emit(ACTIONS.DOC_CLOSE, { roomId, file });
    forgetDoc();
  };
};
