import React, { useEffect, useRef, useState } from 'react';
import { getUserColor } from '../utils/liveCursors';

const POINTER_EMIT_THROTTLE_MS = 45;
const POINTER_IDLE_HIDE_MS = 4000;

// Figma-style multiplayer mouse pointers. Wrap the workspace with this
// component: it broadcasts the local mouse position (as percentages of the
// workspace, so different window sizes still map sensibly) and renders a
// named, colored arrow for every remote collaborator.
const LiveMousePointers = ({ socketRef, socketRefs, roomId, username, children }) => {
  const containerRef = useRef(null);
  const throttleRef = useRef({ last: 0, timer: null, pending: null });
  const [pointers, setPointers] = useState({});

  // --- broadcast local pointer ---
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const send = (x, y) => {
      const sockets = (socketRefs || [socketRef])
        .map((ref) => ref?.current)
        .filter(Boolean);
      // One socket is enough to reach the room; extras would duplicate events.
      const socket = sockets[0];
      if (!socket) return;
      socket.volatile.emit('pointer-move', { roomId, username, x, y });
    };

    const handleMove = (event) => {
      const rect = container.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const x = ((event.clientX - rect.left) / rect.width) * 100;
      const y = ((event.clientY - rect.top) / rect.height) * 100;

      const throttle = throttleRef.current;
      throttle.pending = { x, y };
      const now = Date.now();

      if (now - throttle.last >= POINTER_EMIT_THROTTLE_MS) {
        throttle.last = now;
        send(x, y);
        throttle.pending = null;
      } else if (!throttle.timer) {
        throttle.timer = setTimeout(() => {
          throttle.timer = null;
          throttle.last = Date.now();
          if (throttle.pending) {
            send(throttle.pending.x, throttle.pending.y);
            throttle.pending = null;
          }
        }, POINTER_EMIT_THROTTLE_MS);
      }
    };

    container.addEventListener('mousemove', handleMove);
    return () => {
      container.removeEventListener('mousemove', handleMove);
      clearTimeout(throttleRef.current.timer);
      throttleRef.current.timer = null;
    };
  }, [roomId, socketRef, socketRefs, username]);

  // --- receive remote pointers ---
  useEffect(() => {
    const sockets = (socketRefs || [socketRef])
      .map((ref) => ref?.current)
      .filter(Boolean);
    if (!sockets.length) return undefined;

    const handlePointerMove = ({ socketId, username: remoteUser, x, y }) => {
      if (!socketId || typeof x !== 'number' || typeof y !== 'number') return;
      setPointers((current) => ({
        ...current,
        [socketId]: { username: remoteUser, x, y, at: Date.now() },
      }));
    };

    const handleDisconnected = ({ socketId }) => {
      setPointers((current) => {
        if (!current[socketId]) return current;
        const next = { ...current };
        delete next[socketId];
        return next;
      });
    };

    sockets.forEach((socket) => {
      socket.on('pointer-move', handlePointerMove);
      socket.on('disconnected', handleDisconnected);
    });

    return () => sockets.forEach((socket) => {
      socket.off('pointer-move', handlePointerMove);
      socket.off('disconnected', handleDisconnected);
    });
    // Re-attach once sockets finish their async init (roster arrival implies
    // the connection exists).
  }, [socketRef, socketRefs, pointersReadyKey(socketRefs, socketRef)]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- hide pointers that stopped moving ---
  useEffect(() => {
    if (!Object.keys(pointers).length) return undefined;
    const timer = setInterval(() => {
      setPointers((current) => {
        const now = Date.now();
        let changed = false;
        const next = {};
        Object.entries(current).forEach(([id, pointer]) => {
          if (now - pointer.at < POINTER_IDLE_HIDE_MS) {
            next[id] = pointer;
          } else {
            changed = true;
          }
        });
        return changed ? next : current;
      });
    }, 1500);
    return () => clearInterval(timer);
  }, [pointers]);

  return (
    <div ref={containerRef} className="livePointerSurface">
      {children}
      <div className="livePointerLayer" aria-hidden="true">
        {Object.entries(pointers).map(([socketId, pointer]) => {
          const identity = getUserColor(pointer.username);
          return (
            <div
              key={socketId}
              className="livePointer"
              style={{ left: `${pointer.x}%`, top: `${pointer.y}%` }}
            >
              <svg width="17" height="21" viewBox="0 0 16 20" fill="none">
                <path d="M1 1L15 8.5L8.5 10.5L6 19L1 1Z" fill={identity.color} stroke="#08080c" strokeWidth="1.2" />
              </svg>
              <span className="livePointerName" style={{ background: identity.color }}>
                {pointer.username}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// Stable-ish key that changes when sockets become available, so the receive
// effect re-attaches after async socket init.
function pointersReadyKey(socketRefs, socketRef) {
  return (socketRefs || [socketRef])
    .map((ref) => (ref?.current ? ref.current.id || 'ready' : 'null'))
    .join('|');
}

export default LiveMousePointers;
