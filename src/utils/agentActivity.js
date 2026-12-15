import React from 'react';
import toast from 'react-hot-toast';

// Shows a short notice when an AI agent connected over MCP changes the room.
// The server emits 'agent-activity' on the /js namespace after each write.
// In rooms with a file tree, pass onOpenFile to add an "Open" button when
// the agent created or edited a single file that still exists.
const describe = ({ agent, action, paths = [] }) => {
  const name = agent || 'An AI agent';
  const target = paths.length === 1 ? paths[0] : `${paths.length} files`;
  return `${name} ${action || 'changed'} ${target}`;
};

export const listenForAgentActivity = (socket, { onOpenFile, fileExists } = {}) => {
  if (!socket) return;
  socket.off('agent-activity');
  socket.on('agent-activity', (event = {}) => {
    const id = `agent-${event.paths?.join('|')}`;
    const path = event.paths?.length === 1 ? event.paths[0] : null;
    const canOpen = typeof onOpenFile === 'function'
      && path
      && (event.action === 'created' || event.action === 'edited')
      && (!fileExists || fileExists(path));

    if (!canOpen) {
      toast(describe(event), { icon: '✦', id, duration: 3000 });
      return;
    }

    toast((t) => (
      <span className="peerToast">
        <span>{describe(event)}</span>
        <button
          type="button"
          className="peerToastButton"
          onClick={() => {
            toast.dismiss(t.id);
            if (!fileExists || fileExists(path)) onOpenFile(path);
          }}
        >
          Open
        </button>
      </span>
    ), { icon: '✦', id, duration: 5000 });
  });
};
