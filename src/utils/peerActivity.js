import React from 'react';
import toast from 'react-hot-toast';

// Notices about what other people in the room do to files: someone starts
// naming a new file, creates, renames or deletes one, or imports a project.
// The files themselves arrive through the normal project sync; this only
// tells you who did what. The server adds the sender's name.

const EVENT = 'peer-activity';

export const emitPeerActivity = (socket, roomId, activity) => {
  if (!socket || !roomId) return;
  socket.emit(EVENT, { roomId, ...activity });
};

const creatingId = (socketId) => `peer-creating-${socketId}`;

const fileName = (path = '') => path.split('/').pop() || path;

export const listenForPeerActivity = (socket, { onOpenFile, fileExists, onRenamed } = {}) => {
  if (!socket) return;
  socket.off(EVENT);
  socket.on(EVENT, (event = {}) => {
    const { socketId, username = 'Someone', action, path = '', toPath = '', kind } = event;
    const what = kind === 'folder' ? 'folder' : 'file';

    if (action === 'creating') {
      const where = path ? ` in ${path}` : '';
      toast.loading(`${username} is creating a new ${what}${where}…`, {
        id: creatingId(socketId),
        duration: 60000,
      });
      return;
    }

    if (action === 'stopped') {
      toast.dismiss(creatingId(socketId));
      return;
    }

    if (action === 'created') {
      toast.dismiss(creatingId(socketId));
      const canOpen = what === 'file' && typeof onOpenFile === 'function';
      toast.success((t) => (
        <span className="peerToast">
          <span>
            <strong>{username}</strong> created <code>{path}</code>
          </span>
          {canOpen && (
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
          )}
        </span>
      ), { id: `peer-created-${path}`, duration: 6000 });
      return;
    }

    if (action === 'renamed') {
      toast.dismiss(creatingId(socketId));
      if (typeof onRenamed === 'function' && path && toPath) onRenamed(path, toPath);
      toast(
        <span><strong>{username}</strong> renamed <code>{fileName(path)}</code> to <code>{fileName(toPath)}</code></span>,
        { icon: '✎', id: `peer-renamed-${path}`, duration: 5000 },
      );
      return;
    }

    if (action === 'deleted') {
      toast(
        <span><strong>{username}</strong> deleted <code>{path}</code></span>,
        { icon: '🗑', id: `peer-deleted-${path}`, duration: 5000 },
      );
      return;
    }

    if (action === 'imported') {
      toast(
        <span><strong>{username}</strong> imported a project{path ? ` (${path})` : ''}</span>,
        { icon: '⇪', duration: 5000 },
      );
    }
  });
};
