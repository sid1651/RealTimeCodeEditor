import toast from 'react-hot-toast';
import ACTIONS from '../Actions';

// Keeps a room socket in its room when the network drops and comes back.
//
// - A short drop (up to two minutes) is recovered by Socket.IO itself: the
//   server replays the events this user missed and the socket keeps its
//   rooms. Nothing to send.
// - A longer drop gets a new socket, so this joins the room again. People
//   the leader already let in rejoin without waiting, and a peer sends the
//   current code back (the normal "newcomer" sync).
// - Edits typed while offline are queued by Socket.IO and sent on reconnect.
// - A connection error only leaves the room if the first connection fails;
//   later errors are retries, shown as "Reconnecting…".
//
// Only the room's main socket should pass notify: true, so one notice shows.

const NOTICE_ID = 'room-connection';

export const watchRoomConnection = (socket, {
  getJoinPayload,
  onFirstConnectFailed,
  onReconnected,
  notify = false,
} = {}) => {
  if (!socket) return () => {};

  let connectedOnce = socket.connected;
  let dropped = false;
  // Someone still waiting to be admitted is not in the room on the server,
  // so recovery alone would leave them stuck: they ask again.
  let waitingForAdmit = false;
  const handlePending = () => { waitingForAdmit = true; };
  const handleApproved = () => { waitingForAdmit = false; };
  const handleJoined = ({ clients = [] } = {}) => {
    const me = getJoinPayload?.()?.participantId;
    if (me && clients.some((client) => client.participantId === me)) waitingForAdmit = false;
  };

  const handleConnect = () => {
    if (!connectedOnce) {
      connectedOnce = true;
      return;
    }

    const recovered = socket.recovered === true;
    if (!recovered || waitingForAdmit) {
      const payload = getJoinPayload?.();
      if (payload) socket.emit(ACTIONS.JOIN, payload);
    }

    if (dropped && notify) {
      toast.success(
        recovered ? 'Back online. Caught up on what you missed.' : 'Back online. Syncing with the room…',
        { id: NOTICE_ID, duration: 3000 },
      );
    }
    dropped = false;
    onReconnected?.({ recovered });
  };

  const handleDisconnect = (reason) => {
    // The page closed the socket itself (leaving the room): nothing to do.
    if (reason === 'io client disconnect') {
      if (notify) toast.dismiss(NOTICE_ID);
      return;
    }
    dropped = true;
    if (notify) {
      toast.loading('Connection lost. Reconnecting… your edits will be sent when you are back.', {
        id: NOTICE_ID,
        duration: Infinity,
      });
    }
  };

  const handleConnectError = (err) => {
    if (!connectedOnce) {
      onFirstConnectFailed?.(err);
      return;
    }
    dropped = true;
    if (notify) {
      toast.loading('Still reconnecting… check your internet connection.', { id: NOTICE_ID, duration: Infinity });
    }
  };

  socket.on('connect', handleConnect);
  socket.on('disconnect', handleDisconnect);
  socket.on('connect_error', handleConnectError);
  socket.on(ACTIONS.JOIN_PENDING, handlePending);
  socket.on(ACTIONS.JOIN_APPROVED, handleApproved);
  socket.on(ACTIONS.JOINED, handleJoined);

  return () => {
    socket.off(ACTIONS.JOIN_PENDING, handlePending);
    socket.off(ACTIONS.JOIN_APPROVED, handleApproved);
    socket.off(ACTIONS.JOINED, handleJoined);
    socket.off('connect', handleConnect);
    socket.off('disconnect', handleDisconnect);
    socket.off('connect_error', handleConnectError);
    toast.dismiss(NOTICE_ID);
  };
};
