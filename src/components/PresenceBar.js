import React, { useEffect, useMemo, useState } from 'react';
import { getUserColor, getUserInitials, getPaneLabel } from '../utils/liveCursors';

const MAX_VISIBLE_AVATARS = 5;
const ACTIVE_WINDOW_MS = 5000;

// Colored avatar stack for everyone in the room. Users whose cursor moved in
// the last few seconds get a pulsing ring plus a tooltip naming their pane.
// Accepts one socket ref or several (rooms with per-language namespaces).
const PresenceBar = ({ clients = [], socketRef, socketRefs, selfUsername }) => {
  const [activity, setActivity] = useState({});

  useEffect(() => {
    const sockets = (socketRefs || [socketRef])
      .map((ref) => ref?.current)
      .filter(Boolean);
    if (!sockets.length) return undefined;

    const handleCursorChange = ({ username, editorType }) => {
      if (!username) return;
      setActivity((current) => ({
        ...current,
        [username]: { editorType, at: Date.now() },
      }));
    };

    sockets.forEach((socket) => socket.on('cursor-change', handleCursorChange));
    return () => sockets.forEach((socket) => socket.off('cursor-change', handleCursorChange));
    // `clients` re-runs this effect after the async socket init completes
    // (the roster only populates once the socket has joined the room).
  }, [socketRef, socketRefs, clients]);

  // Tick so pulses expire even when no new events arrive.
  useEffect(() => {
    if (!Object.keys(activity).length) return undefined;
    const timer = setInterval(() => {
      setActivity((current) => {
        const now = Date.now();
        const next = {};
        let changed = false;
        Object.entries(current).forEach(([name, info]) => {
          if (now - info.at < ACTIVE_WINDOW_MS) {
            next[name] = info;
          } else {
            changed = true;
          }
        });
        return changed ? next : current;
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [activity]);

  const members = useMemo(() => {
    const seen = new Set();
    return clients.filter((client) => {
      if (!client?.username || seen.has(client.username)) return false;
      seen.add(client.username);
      return true;
    });
  }, [clients]);

  if (!members.length) return null;

  const visible = members.slice(0, MAX_VISIBLE_AVATARS);
  const overflow = members.length - visible.length;
  const activeCount = members.filter((member) => activity[member.username]).length;

  return (
    <div className="presenceBar" aria-label={`${members.length} people in this room`}>
      <div className="presenceAvatars">
        {visible.map((member) => {
          const identity = getUserColor(member.username);
          const memberActivity = activity[member.username];
          const isSelf = member.username === selfUsername;
          const paneLabel = memberActivity ? getPaneLabel(memberActivity.editorType) : '';
          const tooltip = [
            member.username,
            isSelf ? '(you)' : '',
            member.role === 'spectator' ? '· spectator' : '',
            paneLabel ? `· editing ${paneLabel}` : '',
          ].filter(Boolean).join(' ');

          return (
            <span
              key={member.username}
              className={`presenceAvatar ${memberActivity ? 'active' : ''}`}
              style={{ '--presence-color': identity.color }}
              data-tooltip={tooltip}
            >
              {getUserInitials(member.username)}
            </span>
          );
        })}
        {overflow > 0 ? (
          <span className="presenceAvatar presenceOverflow" data-tooltip={`${overflow} more in this room`}>
            +{overflow}
          </span>
        ) : null}
      </div>
      <span className="presenceStatus">
        <span className={`presenceStatusDot ${activeCount ? 'live' : ''}`} />
        {activeCount ? `${activeCount} editing` : `${members.length} online`}
      </span>
    </div>
  );
};

export default PresenceBar;
