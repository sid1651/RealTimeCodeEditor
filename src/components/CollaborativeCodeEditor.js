import React, { useCallback, useEffect, useRef, useState } from 'react';
import ACTIONS from '../Actions';
import CodeEditor from './CodeEditor';
import { connectLiveDoc } from '../editor/liveDoc';
import { mapLanguageToMonaco } from '../editor/monacoSetup';
import { getUserColor } from '../utils/liveCursors';

const CURSOR_EMIT_THROTTLE_MS = 70;
const FLAG_IDLE_FADE_MS = 2600;

const ignoreChange = () => {};

const cursorToMonacoRange = (cursor) => {
  const anchor = cursor?.anchor;
  const head = cursor?.head;

  if (anchor && head) {
    return {
      startLineNumber: anchor.lineNumber,
      startColumn: anchor.column,
      endLineNumber: head.lineNumber,
      endColumn: head.column,
    };
  }

  if (
    !cursor?.selectionStartLineNumber
    || !cursor?.selectionStartColumn
    || !cursor?.positionLineNumber
    || !cursor?.positionColumn
  ) {
    return null;
  }

  return {
    startLineNumber: cursor.selectionStartLineNumber,
    startColumn: cursor.selectionStartColumn,
    endLineNumber: cursor.positionLineNumber,
    endColumn: cursor.positionColumn,
  };
};

// Typing goes through a shared document (editor/liveDoc.js), so people can
// work in the same file at once. `value` only fills the editor until that
// document is there; onCodeChange(text, { remote }) reports every change.
const CollaborativeCodeEditor = ({
  socketRef,
  roomId,
  onCodeChange,
  value = '',
  username = 'Anonymous',
  readOnly = false,
  editorType,
  mode,
}) => {
  const editorRef = useRef(null);
  const monacoRef = useRef(null);
  const remoteCursors = useRef({});
  const readOnlyRef = useRef(readOnly);
  const onChangeRef = useRef(onCodeChange);
  const valueRef = useRef(value);
  valueRef.current = value;
  const [mountedEditor, setMountedEditor] = useState(null);
  const [isLive, setIsLive] = useState(false);
  const emitThrottleRef = useRef({ timer: null, lastSent: 0, pending: null });

  useEffect(() => {
    onChangeRef.current = onCodeChange;
  }, [onCodeChange]);

  useEffect(() => {
    readOnlyRef.current = readOnly;
  }, [readOnly]);

  const removeRemoteCursor = useCallback((socketId) => {
    const editor = editorRef.current;
    const data = remoteCursors.current[socketId];
    if (!data) return;

    if (editor && data.decorations) {
      editor.deltaDecorations(data.decorations, []);
    }
    if (editor && data.widget) {
      editor.removeContentWidget(data.widget);
    }
    clearTimeout(data.idleTimer);
    delete remoteCursors.current[socketId];
  }, []);

  const updateRemoteCursor = useCallback((socketId, remoteUser, cursor) => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const range = cursorToMonacoRange(cursor);

    if (!editor || !monaco || !socketId || !range) {
      return;
    }

    const identity = getUserColor(remoteUser);
    const data = remoteCursors.current[socketId] || {};
    clearTimeout(data.idleTimer);

    // --- decorations: selection highlight + caret ---
    const decorations = [];
    const isSelection = range.startLineNumber !== range.endLineNumber || range.startColumn !== range.endColumn;

    if (isSelection) {
      decorations.push({
        range: new monaco.Range(range.startLineNumber, range.startColumn, range.endLineNumber, range.endColumn),
        options: {
          className: `remoteSel remoteSel-${identity.id}`,
          hoverMessage: { value: remoteUser || 'Collaborator' },
        },
      });
    }

    decorations.push({
      range: new monaco.Range(range.endLineNumber, range.endColumn, range.endLineNumber, range.endColumn),
      options: {
        beforeContentClassName: `remoteCaret remoteCaret-${identity.id}`,
        hoverMessage: { value: remoteUser || 'Collaborator' },
        stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      },
    });

    const nextDecorations = editor.deltaDecorations(data.decorations || [], decorations);

    // --- name flag: a content widget pinned above the caret ---
    let widget = data.widget;
    const position = { lineNumber: range.endLineNumber, column: range.endColumn };

    if (!widget) {
      const domNode = document.createElement('div');
      domNode.className = `remoteCursorFlag remoteCursorFlag-${identity.id}`;
      domNode.textContent = remoteUser || 'Collaborator';

      widget = {
        domNode,
        position,
        getId: () => `remote-cursor-flag-${editorType}-${socketId}`,
        getDomNode() { return this.domNode; },
        getPosition() {
          return {
            position: this.position,
            preference: [
              monaco.editor.ContentWidgetPositionPreference.ABOVE,
              monaco.editor.ContentWidgetPositionPreference.BELOW,
            ],
          };
        },
      };
      editor.addContentWidget(widget);
    } else {
      widget.position = position;
      widget.domNode.textContent = remoteUser || 'Collaborator';
      widget.domNode.classList.remove('idle');
      editor.layoutContentWidget(widget);
    }

    remoteCursors.current[socketId] = {
      decorations: nextDecorations,
      widget,
      // Caret stays visible; only the name flag fades once the user goes quiet.
      idleTimer: setTimeout(() => {
        widget.domNode.classList.add('idle');
      }, FLAG_IDLE_FADE_MS),
    };
  }, [editorType]);

  const emitCursor = useCallback((selection) => {
    const socket = socketRef.current;
    if (!socket) return;

    socket.volatile.emit('cursor-change', {
      roomId,
      username,
      color: getUserColor(username).color,
      cursor: {
        selectionStartLineNumber: selection.selectionStartLineNumber,
        selectionStartColumn: selection.selectionStartColumn,
        positionLineNumber: selection.positionLineNumber,
        positionColumn: selection.positionColumn,
      },
      editorType,
    });
  }, [editorType, roomId, socketRef, username]);

  const handleMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    setMountedEditor(editor);

    editor.onDidChangeCursorSelection((event) => {
      if (!socketRef.current || readOnlyRef.current) return;

      // Throttle: send at most one update per window, always flushing the latest.
      const throttle = emitThrottleRef.current;
      throttle.pending = event.selection;
      const now = Date.now();

      if (now - throttle.lastSent >= CURSOR_EMIT_THROTTLE_MS) {
        throttle.lastSent = now;
        emitCursor(throttle.pending);
        throttle.pending = null;
      } else if (!throttle.timer) {
        throttle.timer = setTimeout(() => {
          throttle.timer = null;
          throttle.lastSent = Date.now();
          if (throttle.pending) {
            emitCursor(throttle.pending);
            throttle.pending = null;
          }
        }, CURSOR_EMIT_THROTTLE_MS);
      }
    });
  }, [emitCursor, socketRef]);

  useEffect(() => {
    const socket = socketRef.current;
    if (!mountedEditor || !socket) return undefined;
    const disconnect = connectLiveDoc({
      socket,
      roomId,
      file: editorType,
      editor: mountedEditor,
      monaco: monacoRef.current,
      getInitialText: () => valueRef.current || '',
      onText: (text, info) => onChangeRef.current?.(text, info),
      onLiveChange: setIsLive,
    });
    return () => {
      disconnect();
      setIsLive(false);
    };
  }, [editorType, mountedEditor, roomId, socketRef]);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket) return undefined;

    const handleCursorChange = ({ socketId, username: remoteUser, cursor, editorType: incomingEditorType }) => {
      if (incomingEditorType && incomingEditorType !== editorType) {
        // The collaborator moved to a different pane — clear their cursor here.
        removeRemoteCursor(socketId);
        return;
      }

      updateRemoteCursor(socketId, remoteUser, cursor);
    };

    const handleUserDisconnected = ({ socketId }) => {
      removeRemoteCursor(socketId);
    };

    socket.on('cursor-change', handleCursorChange);
    socket.on(ACTIONS.DISCONNECTED, handleUserDisconnected);

    return () => {
      socket.off('cursor-change', handleCursorChange);
      socket.off(ACTIONS.DISCONNECTED, handleUserDisconnected);
    };
  }, [editorType, removeRemoteCursor, socketRef, updateRemoteCursor]);

  useEffect(() => () => {
    Object.keys(remoteCursors.current).forEach((socketId) => {
      const data = remoteCursors.current[socketId];
      clearTimeout(data?.idleTimer);
    });
    remoteCursors.current = {};
    clearTimeout(emitThrottleRef.current.timer);
  }, []);

  return (
    <div
      className="codeEditorShell monacoEditorShell"
      style={{
        height: '100%',
        width: '100%',
        minHeight: 0,
        borderRadius: '6px',
        overflow: 'hidden',
        transition: 'width 200ms ease',
      }}
    >
      <CodeEditor
        code={isLive ? undefined : value || ''}
        setCode={ignoreChange}
        language={mapLanguageToMonaco(mode || editorType)}
        readOnly={readOnly || !isLive}
        onMount={handleMount}
      />
    </div>
  );
};

export default CollaborativeCodeEditor;
