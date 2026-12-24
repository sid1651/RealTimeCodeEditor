import React, { useEffect, useMemo, useRef, useState } from 'react';
import Editor from '../components/Editor';
import EditorHTML from '../components/Editorhtml';
import EditorCSS from '../components/Editorcss';
import Chat from '../components/Chat';
import EditorSidebar from '../components/EditorSidebar';
import EditorTopbar from '../components/EditorTopbar';
import RoomAgentPanel from '../components/RoomAgentPanel';
import InterviewPanel from '../components/InterviewPanel';
import useInterview from '../hooks/useInterview';
import LiveMousePointers from '../components/LiveMousePointers';
import RoomCodeLoader from '../components/RoomCodeLoader';
import RoomWaitingScreen from '../components/RoomWaitingScreen';
import PreviewPanelHeader from '../components/PreviewPanelHeader';
import { listenForAgentActivity } from '../utils/agentActivity';
import { watchRoomConnection } from '../utils/roomConnection';
import { initSocketJS, initSocketHTML, initSocketCSS } from '../socket';
import { useLocation, useParams, useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import ACTIONS from '../Actions';
import { ChevronDown, ChevronUp, Code2, Play, Save, RotateCcw, UserPlus } from '../icons';
import { useAuth } from '../context/AuthContext';
import { api } from '../utils/api';
import { getRoomById, inviteUserToRoom, updateRoom } from '../utils/roomApi';
import { checkoutRoomSnapshot, createRoomSnapshot, getRoomSnapshots } from '../utils/snapshotApi';
import { getRoomParticipantId } from '../utils/roomParticipant';

const sanitizePreviewScript = (value = '') => `${value}`.replace(/<\/script>/gi, '<\\/script>');

// Runs first inside the preview: forwards console output and uncaught errors to
// the editor page, which passes them on for connected AI agents.
const PREVIEW_CONSOLE_BRIDGE = `(function () {
  var send = function (type, args) {
    try {
      var text = Array.prototype.map.call(args, function (value) {
        if (value instanceof Error) return value.stack || value.message;
        if (typeof value === 'object') { try { return JSON.stringify(value); } catch (e) { return String(value); } }
        return String(value);
      }).join(' ');
      parent.postMessage({ source: 'kodikos-web-preview', type: type, payload: text }, '*');
    } catch (e) {}
  };
  ['log', 'info', 'warn', 'error'].forEach(function (level) {
    var original = console[level];
    console[level] = function () { send(level === 'log' ? 'console' : level, arguments); return original.apply(console, arguments); };
  });
  window.addEventListener('error', function (event) { send('runtime-error', [event.message + (event.lineno ? ' (line ' + event.lineno + ')' : '')]); });
  window.addEventListener('unhandledrejection', function (event) { send('runtime-error', ['Unhandled promise rejection: ' + (event.reason && event.reason.message || event.reason)]); });
  window.addEventListener('load', function () { send('status', ['Preview loaded']); });
})();`;

const buildPreviewDocument = ({ html = '', css = '', javascript = '' }) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Live Preview</title>
  <style>${css}</style>
  <script>${PREVIEW_CONSOLE_BRIDGE}</script>
</head>
<body>
  ${html}
  <script>${sanitizePreviewScript(javascript)}</script>
</body>
</html>`;

const EditorPage = () => {
  const socketJSRef = useRef(null);
  const socketHTMLRef = useRef(null);
  const socketCSSRef = useRef(null);
  const presenceSocketRefs = useMemo(
    () => [socketJSRef, socketHTMLRef, socketCSSRef],
    [socketJSRef, socketHTMLRef, socketCSSRef],
  );
  const roomLoadedRef = useRef(false);
  const latestCodeRef = useRef({ javascript: '', html: '', css: '' });

  const codeRef = useRef({ javascript: '', htmlmixed: '', css: '' });

  const { roomId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryRole = new URLSearchParams(location.search).get('role');
  const username = location.state?.username || user?.name || 'Anonymous';
  const initialRoleRef = useRef(location.state?.role === 'spectator' || queryRole === 'spectator' ? 'spectator' : 'editor');
  const participantIdRef = useRef(getRoomParticipantId(roomId, location.state?.participantId));
  const [userRole, setUserRole] = useState(initialRoleRef.current);
  const userRoleRef = useRef(initialRoleRef.current);
  // Interview rooms: the candidate's editor is read-only outside the clock.
  const [interviewRoom, setInterviewRoom] = useState(null);
  const interviewMode = useInterview({ roomId, room: interviewRoom, socketRef: socketJSRef });
  const isSpectator = userRole === 'spectator' || interviewMode.isLocked;

  // ROOM-SPECIFIC LOCAL STORAGE STATE
  const [jsCode, setJsCode] = useState(localStorage.getItem(`jsCode_${roomId}`) || '');
  const [htmlCode, setHtmlCode] = useState(localStorage.getItem(`htmlCode_${roomId}`) || '');
  const [cssCode, setCssCode] = useState(localStorage.getItem(`cssCode_${roomId}`) || '');

  const [clients, setClients] = useState([]);
  const [pendingClients, setPendingClients] = useState([]);
  const [socketsReady, setSocketsReady] = useState(false);
  const [joinStatus, setJoinStatus] = useState('connecting');
  const [isRoomLoading, setIsRoomLoading] = useState(true);
  const [roomLoadError, setRoomLoadError] = useState('');
  const [roomLoadRetryKey, setRoomLoadRetryKey] = useState(0);
  const [isCollapsed, setIsCollapsed] = useState(false); // Sidebar collapsed
  const [Colaps] = useState(false); // Preview collapsed

  // ✅ New state for individual editor collapse
  const [collapseEditor, setCollapseEditor] = useState({
    js: false,
    html: false,
    css: false,
  });
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [hasUnreadChatMessage, setHasUnreadChatMessage] = useState(false);

  // ✅ Terminal & Code Execution State
  const [activeTab, setActiveTab] = useState('preview'); // 'preview' | 'terminal'
  const [output, setOutput] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [snapshots, setSnapshots] = useState([]);
  const [commitMessage, setCommitMessage] = useState('');
  const [isSnapshotsLoading, setIsSnapshotsLoading] = useState(false);
  const [isSnapshotSaving, setIsSnapshotSaving] = useState(false);
  const [isCheckingOutSnapshot, setIsCheckingOutSnapshot] = useState(false);
  const [currentSnapshotId, setCurrentSnapshotId] = useState(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [isInviteSending, setIsInviteSending] = useState(false);

  useEffect(() => {
    if (isChatOpen) {
      setHasUnreadChatMessage(false);
    }
  }, [isChatOpen]);

  const applyRoomCode = (nextCode = {}) => {
    const nextJs = nextCode.javascript || '';
    const nextHtml = nextCode.html || '';
    const nextCss = nextCode.css || '';

    codeRef.current.javascript = nextJs;
    codeRef.current.htmlmixed = nextHtml;
    codeRef.current.css = nextCss;
    latestCodeRef.current = {
      javascript: nextJs,
      html: nextHtml,
      css: nextCss,
    };

    setJsCode(nextJs);
    setHtmlCode(nextHtml);
    setCssCode(nextCss);
  };

  // --- SAVE CODE PER ROOM IN LOCAL STORAGE ---
  useEffect(() => {
    localStorage.setItem(`jsCode_${roomId}`, jsCode);
    codeRef.current.javascript = jsCode;
    latestCodeRef.current.javascript = jsCode;
  }, [jsCode, roomId]);

  useEffect(() => {
    localStorage.setItem(`htmlCode_${roomId}`, htmlCode);
    codeRef.current.htmlmixed = htmlCode;
    latestCodeRef.current.html = htmlCode;
  }, [htmlCode, roomId]);

  useEffect(() => {
    localStorage.setItem(`cssCode_${roomId}`, cssCode);
    codeRef.current.css = cssCode;
    latestCodeRef.current.css = cssCode;
  }, [cssCode, roomId]);

  useEffect(() => {
    userRoleRef.current = userRole;
  }, [userRole]);

  useEffect(() => {
    let cancelled = false;

    const loadRoom = async () => {
      roomLoadedRef.current = false;
      setRoomLoadError('');
      setIsRoomLoading(true);

      try {
        const data = await getRoomById(roomId);
        if (cancelled) {
          return;
        }

        const room = data.room;
        if (!room) {
          setRoomLoadError('This room could not be found. Please check the link or go back to the dashboard.');
          return;
        }
        setInterviewRoom(room.interview?.enabled ? { interview: room.interview } : null);

        const nextCode = room.code || {};
        applyRoomCode(nextCode);
        roomLoadedRef.current = true;
      } catch (error) {
        if (!cancelled) {
          const message = error.response?.data?.message || 'Unable to load room data.';
          setRoomLoadError(message);
          toast.error(message);
        }
      } finally {
        if (!cancelled) {
          setIsRoomLoading(false);
        }
      }
    };

    loadRoom();

    return () => {
      cancelled = true;
    };
  }, [roomId, roomLoadRetryKey]);

  useEffect(() => {
    const loadSnapshots = async () => {
      setIsSnapshotsLoading(true);
      try {
        const data = await getRoomSnapshots(roomId);
        setSnapshots(data.snapshots || []);
        setCurrentSnapshotId(data.headSnapshotId || null);
      } catch (error) {
        console.error('Failed to load room snapshots', error);
      } finally {
        setIsSnapshotsLoading(false);
      }
    };

    loadSnapshots();
  }, [roomId]);

  useEffect(() => {
    if (!roomLoadedRef.current) {
      return undefined;
    }

    const timeout = setTimeout(async () => {
      try {
        await updateRoom(roomId, {
          lastOpenedAt: new Date().toISOString(),
          code: {
            javascript: jsCode,
            html: htmlCode,
            css: cssCode,
          },
        });
      } catch (error) {
        console.error('Failed to persist room', error);
      }
    }, 900);

    return () => clearTimeout(timeout);
  }, [cssCode, htmlCode, jsCode, roomId]);

  useEffect(() => {
    const flushRoomState = async () => {
      if (!roomLoadedRef.current) {
        return;
      }

      try {
        await updateRoom(roomId, {
          lastOpenedAt: new Date().toISOString(),
          code: {
            javascript: latestCodeRef.current.javascript,
            html: latestCodeRef.current.html,
            css: latestCodeRef.current.css,
          },
        });
      } catch (error) {
        console.error('Failed to flush room state on exit', error);
      }
    };

    const handlePageHide = () => {
      flushRoomState();
    };

    window.addEventListener('pagehide', handlePageHide);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      flushRoomState();
    };
  }, [roomId]);

  // --- INIT SOCKETS AND JOIN ROOM ---
  useEffect(() => {
    if (isRoomLoading || !roomLoadedRef.current) {
      return undefined;
    }

    let cancelled = false;

    const initSecondarySockets = async () => {
      if (socketHTMLRef.current && socketCSSRef.current) {
        setSocketsReady(true);
        return;
      }

      socketHTMLRef.current = await initSocketHTML();
      socketCSSRef.current = await initSocketCSS();

      if (cancelled) {
        return;
      }

      const handleErrors = (err) => {
        console.error('Socket connection error:', err);
        toast.error('Socket connection failed. Please try again.');
        navigate('/');
      };

      const secondaryJoinPayload = () => ({ roomId, username, role: userRoleRef.current, participantId: participantIdRef.current, userId: user?.id || null });
      watchRoomConnection(socketHTMLRef.current, { getJoinPayload: secondaryJoinPayload, onFirstConnectFailed: handleErrors });
      watchRoomConnection(socketCSSRef.current, { getJoinPayload: secondaryJoinPayload, onFirstConnectFailed: handleErrors });

      // --- SYNC CODE FROM SERVER (HTML/CSS) ---
      socketHTMLRef.current.on(ACTIONS.SYNC_CODE, payload => {
        if (typeof payload?.code === 'string') {
          codeRef.current.htmlmixed = payload.code;
          setHtmlCode(payload.code);
        }
      });
      socketCSSRef.current.on(ACTIONS.SYNC_CODE, payload => {
        if (typeof payload?.code === 'string') {
          codeRef.current.css = payload.code;
          setCssCode(payload.code);
        }
      });

      // --- LIVE CODE CHANGES (HTML/CSS) ---
      socketHTMLRef.current.on(ACTIONS.CODE_CHANGE, payload => {
        if (typeof payload?.code === 'string') setHtmlCode(payload.code);
      });
      socketCSSRef.current.on(ACTIONS.CODE_CHANGE, payload => {
        if (typeof payload?.code === 'string') setCssCode(payload.code);
      });

      const joinPayload = { roomId, username, role: userRoleRef.current, participantId: participantIdRef.current, userId: user?.id || null };
      socketHTMLRef.current.emit(ACTIONS.JOIN, joinPayload);
      socketCSSRef.current.emit(ACTIONS.JOIN, joinPayload);
      setSocketsReady(true);
    };

    const initAll = async () => {
      try {
        socketJSRef.current = await initSocketJS();

        const handleErrors = (err) => {
          console.error('Socket connection error:', err);
          toast.error('Socket connection failed. Please try again.');
          navigate('/');
        };

        watchRoomConnection(socketJSRef.current, {
          notify: true,
          getJoinPayload: () => ({ roomId, username, role: userRoleRef.current, participantId: participantIdRef.current, userId: user?.id || null }),
          onFirstConnectFailed: handleErrors,
        });
        socketJSRef.current.on(ACTIONS.JOIN_ERROR, ({ message }) => {
          toast.error(message || 'Unable to join this room.');
          navigate('/home');
        });
        socketJSRef.current.on(ACTIONS.JOIN_PENDING, ({ pendingClients: incomingPendingClients }) => {
          setJoinStatus('pending');
          setPendingClients(incomingPendingClients || []);
        });
        socketJSRef.current.on(ACTIONS.JOIN_REQUEST, ({ pendingClients: incomingPendingClients }) => {
          setPendingClients(incomingPendingClients || []);
        });
        socketJSRef.current.on(ACTIONS.JOIN_APPROVED, async () => {
          setJoinStatus('approved');
          await initSecondarySockets();
        });

        const joinPayload = { roomId, username, role: initialRoleRef.current, participantId: participantIdRef.current, userId: user?.id || null };
        socketJSRef.current.emit(ACTIONS.JOIN, joinPayload);

        // --- JOINED EVENT ---
        socketJSRef.current.on(ACTIONS.JOINED, async ({ clients: joinedClients, pendingClients: incomingPendingClients, username: joinedUsername, socketId, participantId }) => {
          if (joinedUsername && joinedUsername !== username) {
            toast.success(`${joinedUsername} has joined the room!`);
          }
          setClients(joinedClients);
          setPendingClients(incomingPendingClients || []);

          if (joinedClients.some(client => client.participantId === participantIdRef.current)) {
            setJoinStatus('approved');
            await initSecondarySockets();
          }

          // Hand a newcomer (or someone rejoining) the current code. All three
          // go over the JS connection: socketId is that connection's id, and
          // ids differ between the /html and /css connections.
          if (socketId && socketId !== socketJSRef.current?.id) {
            socketJSRef.current.emit(ACTIONS.SYNC_CODE, { code: codeRef.current.javascript, socketId, participantId, editorType: 'js' });
            socketJSRef.current.emit(ACTIONS.SYNC_CODE, { code: codeRef.current.htmlmixed, socketId, participantId, editorType: 'html' });
            socketJSRef.current.emit(ACTIONS.SYNC_CODE, { code: codeRef.current.css, socketId, participantId, editorType: 'css' });
          }
        });

        // HTML and CSS handed over on the JS connection (see the sync above).
        socketJSRef.current.on(ACTIONS.CODE_CHANGE, (payload) => {
          if (typeof payload?.code !== 'string') return;
          if (payload.editorType === 'html') {
            codeRef.current.htmlmixed = payload.code;
            setHtmlCode(payload.code);
          } else if (payload.editorType === 'css') {
            codeRef.current.css = payload.code;
            setCssCode(payload.code);
          }
        });

        // --- DISCONNECTED EVENT ---
        socketJSRef.current.on(ACTIONS.DISCONNECTED, ({ socketId, username, clients: updatedClients, pendingClients: incomingPendingClients }) => {
          toast.success(`${username} has left the room`);
          setPendingClients(incomingPendingClients || []);
          if (updatedClients) {
            setClients(updatedClients);
          } else {
            setClients(prev => prev.filter(client => client.socketId !== socketId));
          }
        });

        socketJSRef.current.on(ACTIONS.ROLE_CHANGED, ({ clients: updatedClients, pendingClients: incomingPendingClients, participantId, role, username: changedUsername }) => {
          setClients(updatedClients);
          setPendingClients(incomingPendingClients || []);

          if (participantId === participantIdRef.current) {
            setUserRole(role);
            toast.success(`You are now an ${role}.`);
            return;
          }

          toast.success(`${changedUsername} is now an ${role}.`);
        });

        // --- SYNC CODE FROM SERVER ---
        socketJSRef.current.on(ACTIONS.SYNC_CODE, payload => {
          if (typeof payload?.code === 'string') {
            codeRef.current.javascript = payload.code;
            setJsCode(payload.code);
          }
        });

        // --- LIVE CODE CHANGES ---
        socketJSRef.current.on(ACTIONS.CODE_CHANGE, payload => {
          // HTML and CSS also arrive here (see above) and are not JavaScript.
          if (typeof payload?.code !== 'string' || (payload.editorType && payload.editorType !== 'js')) return;
          codeRef.current.javascript = payload.code;
          setJsCode(payload.code);
        });
        listenForAgentActivity(socketJSRef.current);

        // --- LIVE TERMINAL OUTPUT (From other users) ---
        socketJSRef.current.on('code-output', ({ output: remoteOutput, username: remoteUsername }) => {
          setOutput(`--- Executed by ${remoteUsername} ---\n\n${remoteOutput}`);
          setActiveTab('terminal'); // Auto-switch to show what they executed
        });

      } catch (err) {
        console.error('Failed to init sockets', err);
        toast.error('Failed to connect to collaboration servers.');
        navigate('/');
      }
    };

    initAll();

    return () => {
      cancelled = true;
      setSocketsReady(false);
      setJoinStatus('connecting');
      socketJSRef.current?.disconnect();
      socketHTMLRef.current?.disconnect();
      socketCSSRef.current?.disconnect();
      socketJSRef.current = null;
      socketHTMLRef.current = null;
      socketCSSRef.current = null;
    };
  }, [isRoomLoading, navigate, roomId, username, user?.id]);

  const isLeader = clients.some(client => client.participantId === participantIdRef.current && client.isLeader);

  const handleRoleChange = (targetParticipantId, nextRole) => {
    if (!socketJSRef.current || !isLeader) {
      return;
    }

    socketJSRef.current.emit(ACTIONS.UPDATE_ROLE, {
      roomId,
      participantId: targetParticipantId,
      role: nextRole,
    });
  };

  const admitParticipant = (targetParticipantId) => {
    if (!socketJSRef.current || !isLeader) {
      return;
    }

    socketJSRef.current.emit(ACTIONS.ADMIT_PARTICIPANT, {
      roomId,
      participantId: targetParticipantId,
    });
  };

  const saveSnapshot = async () => {
    const nextMessage = commitMessage.trim();

    if (isSpectator) {
      toast.error('Spectators can review history, but cannot create snapshots.');
      return;
    }

    if (!nextMessage) {
      toast.error('Write a commit message before saving a snapshot.');
      return;
    }

    setIsSnapshotSaving(true);

    try {
      const payload = {
        message: nextMessage,
        authorName: username,
        code: {
          javascript: latestCodeRef.current.javascript,
          html: latestCodeRef.current.html,
          css: latestCodeRef.current.css,
        },
      };

      const data = await createRoomSnapshot(roomId, payload);
      setSnapshots((current) => [data.snapshot, ...current]);
      setCurrentSnapshotId(data.snapshot.snapshotId);
      setCommitMessage('');
      toast.success('Snapshot saved.');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to save snapshot.');
    } finally {
      setIsSnapshotSaving(false);
    }
  };

  const checkoutSnapshot = async (snapshot) => {
    setIsCheckingOutSnapshot(true);

    try {
      const data = await checkoutRoomSnapshot(roomId, snapshot.snapshotId);
      applyRoomCode(data.room.code || snapshot.code || {});
      setCurrentSnapshotId(snapshot.snapshotId);

      if (socketJSRef.current) {
        socketJSRef.current.emit(ACTIONS.CODE_CHANGE, {
          roomId,
          code: data.room.code?.javascript || snapshot.code?.javascript || '',
          editorType: 'js',
        });
      }

      if (socketHTMLRef.current) {
        socketHTMLRef.current.emit(ACTIONS.CODE_CHANGE, {
          roomId,
          code: data.room.code?.html || snapshot.code?.html || '',
          editorType: 'html',
        });
      }

      if (socketCSSRef.current) {
        socketCSSRef.current.emit(ACTIONS.CODE_CHANGE, {
          roomId,
          code: data.room.code?.css || snapshot.code?.css || '',
          editorType: 'css',
        });
      }

      toast.success(`Checked out "${snapshot.message}".`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to checkout snapshot.');
    } finally {
      setIsCheckingOutSnapshot(false);
    }
  };

  const previewDocument = useMemo(() => buildPreviewDocument({
    html: htmlCode || '',
    css: cssCode || '',
    javascript: jsCode || '',
  }), [cssCode, htmlCode, jsCode]);

  // Pass preview console lines to the server for connected AI agents.
  useEffect(() => {
    const handleMessage = (event) => {
      if (event.data?.source !== 'kodikos-web-preview') return;
      socketJSRef.current?.emit('preview-log', { roomId, type: event.data.type, payload: event.data.payload });
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [roomId]);

  // --- RUN CODE (PISTON API) ---
  const runCode = async () => {
    if (isSpectator) {
      toast.error('Spectators can watch live, but cannot run code.');
      return;
    }

    if (!jsCode.trim()) {
      setActiveTab('terminal');
      setOutput('No JavaScript code to execute.');
      return;
    }

    setIsRunning(true);
    setActiveTab('terminal');
    setOutput('Executing code...');
    try {
      const res = await api.post('/api/execute', {
        code: jsCode,
      });
      
      const finalOutput =
        [res.data?.output, res.data?.error].filter(Boolean).join('\n').trim() ||
        res.data?.message ||
        'Execution finished with no output.';
      setOutput(finalOutput);

      // Broadcast output to everyone in the room
      if (socketJSRef.current) {
        socketJSRef.current.emit('code-output', { roomId, output: finalOutput, username });
      }

    } catch (error) {
      const errMsg = 'Error executing code: ' + (error.response?.data?.message || error.message);
      setOutput(errMsg);
    } finally {
      setIsRunning(false);
    }
  };

  // --- LEAVE ROOM ---
  const leaveRoom = () => {
    localStorage.removeItem(`jsCode_${roomId}`);
    localStorage.removeItem(`htmlCode_${roomId}`);
    localStorage.removeItem(`cssCode_${roomId}`);
    navigate('/');
  };

  // --- COPY SPECTATOR INVITE ---
  const copySpectatorInvite = async () => {
    try {
      const link = `${window.location.origin}/editor/${roomId}?role=spectator`;
      await navigator.clipboard.writeText(link);
      toast.success('Spectator Invite copied!');
    } catch {
      toast.error('Failed to copy invite');
    }
  };

  const openInviteModal = () => {
    if (!user?.email) {
      toast.error('Sign in to send room invites.');
      return;
    }

    if (isSpectator) {
      toast.error('Spectators can view the room, but cannot send invites.');
      return;
    }

    setIsInviteModalOpen(true);
  };

  const submitEmailInvite = async (event) => {
    event.preventDefault();

    const nextEmail = inviteEmail.trim().toLowerCase();

    if (!nextEmail) {
      toast.error('Enter an email address to invite.');
      return;
    }

    setIsInviteSending(true);

    console.debug('[editor:invite:start]', {
      roomId,
      email: nextEmail,
      sender: user?.email || null,
    });

    try {
      const data = await inviteUserToRoom(roomId, { email: nextEmail });
      console.info('[editor:invite:success]', data);
      setInviteEmail('');
      setIsInviteModalOpen(false);
      toast.success(data.message || 'Invite sent successfully.');
    } catch (error) {
      console.error('[editor:invite:error]', {
        roomId,
        email: nextEmail,
        message: error.response?.data?.message || error.message,
        details: error.response?.data || null,
      });
      toast.error(error.response?.data?.message || 'Unable to send invite.');
    } finally {
      setIsInviteSending(false);
    }
  };

  if (isRoomLoading || roomLoadError) {
    return (
      <RoomCodeLoader
        title="Opening room"
        subtitle="Restoring the saved workspace before live collaboration starts."
        status="Loading saved room state"
        error={roomLoadError}
        onRetry={() => setRoomLoadRetryKey((key) => key + 1)}
        onBack={() => navigate('/dashboard')}
      />
    );
  }

  if (joinStatus !== 'approved') {
    return (
      <RoomWaitingScreen
        isWaitingForHost={joinStatus === 'pending'}
        username={username}
        roomId={roomId}
        roomLabel="web room"
        onCancel={leaveRoom}
      />
    );
  }

  const visibleEditors = Object.values(collapseEditor).filter(c => !c).length;
  const formatSnapshotTime = (timestamp) => {
    const created = new Date(timestamp).getTime();
    const diffMinutes = Math.max(1, Math.floor((Date.now() - created) / 60000));

    if (diffMinutes < 60) {
      return `${diffMinutes}m ago`;
    }

    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours < 24) {
      return `${diffHours}h ago`;
    }

    return `${Math.floor(diffHours / 24)}d ago`;
  };

  return (
    <div className={`mainWrape ${isCollapsed ? 'collapsed' : ''} ${interviewMode.isInterview ? 'has-interview' : ''} ${interviewMode.isInterview && !interviewMode.isInterviewer ? 'interview-candidate' : ''}`}>
      <EditorSidebar
        roomLabel="Web room"
        isCollapsed={isCollapsed}
        onToggleCollapsed={() => setIsCollapsed((prev) => !prev)}
        roomId={roomId}
        isSpectator={isSpectator}
        isLeader={isLeader}
        pendingClients={pendingClients}
        clients={clients}
        hasUnreadChatMessage={hasUnreadChatMessage}
        onOpenChat={() => setIsChatOpen(true)}
        onCopyInvite={copySpectatorInvite}
        onLeaveRoom={leaveRoom}
        onOpenHistory={() => setIsHistoryOpen(true)}
        onAdmitParticipant={admitParticipant}
        onToggleRole={(client) => handleRoleChange(client.participantId, client.role === 'spectator' ? 'editor' : 'spectator')}
      />

      {/* Editors + Preview */}
      <div className="workspacePane">
        <EditorTopbar
          roomId={roomId}
          eyebrow="Web room"
          onOpenHistory={() => setIsHistoryOpen(true)}
          onOpenInvite={openInviteModal}
          clients={clients}
          socketRefs={presenceSocketRefs}
          selfUsername={username}
          extraActions={interviewMode.hidesAI ? null : <RoomAgentPanel roomId={roomId} socketRef={socketJSRef} username={username} />}
        />

        <LiveMousePointers socketRefs={presenceSocketRefs} roomId={roomId} username={username}>
        <div className="editorWrap">
          <div className='editorholder'>
            {/* JavaScript Editor */}
            {!collapseEditor.js && (
              <div style={{ flex: visibleEditors > 0 ? '1 1 0' : '0 0 auto' }} className="editorContainer">
                <div className="editorHeader">
                  <span className="editorHeaderTitle"><Code2 size={16} color="#facc15" /> JavaScript</span>
                  <button className="collapse-editor-btn" onClick={() => setCollapseEditor(prev => ({ ...prev, js: true }))}><ChevronUp size={18} /></button>
                </div>
                {socketsReady && (
                  <Editor
                    socketRef={socketJSRef}
                    roomId={roomId}
                    username={username}
                    value={jsCode}
                    readOnly={isSpectator}
                    isClientCollapsed={isCollapsed}
                    isPreviewCollapsed={Colaps}
                    onCodeChange={code => setJsCode(code)}
                  />
                )}
              </div>
            )}
            {collapseEditor.js && (
              <div className="collapsed-tab" onClick={() => setCollapseEditor(prev => ({ ...prev, js: false }))}>
                <span className="editorHeaderTitle"><Code2 size={16} color="#facc15" /> JS</span> <ChevronDown size={18} />
              </div>
            )}

            {/* HTML Editor */}
            {!collapseEditor.html && (
              <div style={{ flex: visibleEditors > 0 ? '1 1 0' : '0 0 auto' }} className="editorContainer">
                <div className="editorHeader">
                  <span className="editorHeaderTitle"><Code2 size={16} color="#ef4444" /> HTML</span>
                  <button className="collapse-editor-btn" onClick={() => setCollapseEditor(prev => ({ ...prev, html: true }))}><ChevronUp size={18} /></button>
                </div>
                {socketsReady && (
                  <EditorHTML
                    socketRef={socketHTMLRef}
                    roomId={roomId}
                    username={username}
                    value={htmlCode}
                    readOnly={isSpectator}
                    isClientCollapsed={isCollapsed}
                    isPreviewCollapsed={Colaps}
                    onCodeChange={code => setHtmlCode(code)}
                  />
                )}
              </div>
            )}
            {collapseEditor.html && (
              <div className="collapsed-tab" onClick={() => setCollapseEditor(prev => ({ ...prev, html: false }))}>
                <span className="editorHeaderTitle"><Code2 size={16} color="#ef4444" /> HTML</span> <ChevronDown size={18} />
              </div>
            )}

            {/* CSS Editor */}
            {!collapseEditor.css && (
              <div style={{ flex: visibleEditors > 0 ? '1 1 0' : '0 0 auto' }} className="editorContainer">
                <div className="editorHeader">
                  <span className="editorHeaderTitle"><Code2 size={16} color="#3b82f6" /> CSS</span>
                  <button className="collapse-editor-btn" onClick={() => setCollapseEditor(prev => ({ ...prev, css: true }))}><ChevronUp size={18} /></button>
                </div>
                {socketsReady && (
                  <EditorCSS
                    socketRef={socketCSSRef}
                    roomId={roomId}
                    username={username}
                    value={cssCode}
                    readOnly={isSpectator}
                    isClientCollapsed={isCollapsed}
                    isPreviewCollapsed={Colaps}
                    onCodeChange={code => setCssCode(code)}
                  />
                )}
              </div>
            )}
            {collapseEditor.css && (
              <div className="collapsed-tab" onClick={() => setCollapseEditor(prev => ({ ...prev, css: false }))}>
                <span className="editorHeaderTitle"><Code2 size={16} color="#3b82f6" /> CSS</span> <ChevronDown size={18} />
              </div>
            )}
          </div>

          {/* Live Preview */}
          <div className={`previwcolapsstyle ${Colaps ? 'collapsed' : ''}`}>
            <PreviewPanelHeader activeTab={activeTab} onTabChange={setActiveTab} consoleLabel="Terminal">
              <button
                type="button"
                className="btn-primary runBtn"
                onClick={runCode}
                disabled={isRunning || isSpectator}
              >
                <Play size={13} /> {isSpectator ? 'Read only' : isRunning ? 'Running…' : 'Run JS'}
              </button>
            </PreviewPanelHeader>
            {!Colaps && activeTab === 'preview' && (
              <iframe
                title="Live Preview"
                className="previewFrame"
                srcDoc={previewDocument}
              />
            )}
            {!Colaps && activeTab === 'terminal' && (
              <div className="previewConsole">
                {output || 'Click "Run JS" to see the output here...'}
              </div>
            )}
          </div>
        </div>
        </LiveMousePointers>
      </div>

      {interviewMode.isInterview ? (
        <InterviewPanel roomId={roomId} interview={interviewMode} socketRef={socketJSRef} clients={clients} onOpenChat={() => setIsChatOpen(true)} hasUnreadChat={hasUnreadChatMessage} language="vanilla" />
      ) : null}

      {isInviteModalOpen && <div className="dashboardModalBackdrop" onClick={() => setIsInviteModalOpen(false)} />}
      {isInviteModalOpen && (
        <div className="dashboardModal inviteRoomModal">
          <div className="dashboardModalHead">
            <div>
              <p className="dashboardEyebrow">Room Access</p>
              <h3>Invite By Email</h3>
            </div>
            <button type="button" className="dashboardIconBtn" onClick={() => setIsInviteModalOpen(false)}>×</button>
          </div>

          <form className="dashboardModalForm" onSubmit={submitEmailInvite}>
            <label>
              Account Email
              <input
                type="email"
                value={inviteEmail}
                onChange={(event) => setInviteEmail(event.target.value)}
                placeholder="teammate@example.com"
                autoFocus
              />
            </label>

            <p className="editorInviteHint">
              If this email already has a Kodikos account, they will get a dashboard notification to join this room.
            </p>

            <button type="submit" className="btn-primary" disabled={isInviteSending}>
              <UserPlus size={16} /> {isInviteSending ? 'Sending Invite...' : 'Send Invite'}
            </button>
          </form>
        </div>
      )}

      {isHistoryOpen && <div className="historyDrawerBackdrop" onClick={() => setIsHistoryOpen(false)} />}
      {isHistoryOpen && (
        <aside className="historyDrawer">
          <div className="historyDrawerHead">
            <div>
              <p className="snapshotPanelEyebrow">Version Control</p>
              <h3>Room History</h3>
            </div>
            <button type="button" className="dashboardIconBtn historyCloseBtn" onClick={() => setIsHistoryOpen(false)}>×</button>
          </div>

          <div className="snapshotComposer historyComposer">
            <textarea
              className="snapshotMessageInput"
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.target.value)}
              placeholder="Write a commit message for this snapshot..."
              rows={3}
              disabled={isSpectator || isSnapshotSaving}
            />
            <button
              type="button"
              className="btn-primary snapshotSaveBtn"
              onClick={saveSnapshot}
              disabled={isSpectator || isSnapshotSaving}
            >
              <Save size={16} /> {isSnapshotSaving ? 'Saving...' : 'Save Snapshot'}
            </button>
          </div>

          <div className="historyTimeline">
            {isSnapshotsLoading ? (
              <div className="snapshotEmptyState">Loading history...</div>
            ) : snapshots.length ? snapshots.map((snapshot, index) => (
              <div key={snapshot.snapshotId} className="historyTimelineItem">
                <button
                  type="button"
                  className={`historyTimelineDot ${currentSnapshotId === snapshot.snapshotId ? 'active' : ''}`}
                  onClick={() => checkoutSnapshot(snapshot)}
                >
                  <span className="historyDotTooltip">
                    <strong>{snapshot.message}</strong>
                    <span>{snapshot.authorName} · {formatSnapshotTime(snapshot.createdAt)}</span>
                  </span>
                </button>
                {index < snapshots.length - 1 ? <div className="historyTimelineConnector" /> : null}
                <div className={`historyTimelineCard ${currentSnapshotId === snapshot.snapshotId ? 'active' : ''}`}>
                  <div className="snapshotTreeTopline">
                    <p>{snapshot.message}</p>
                    <span>{formatSnapshotTime(snapshot.createdAt)}</span>
                  </div>
                  <div className="snapshotTreeMeta">
                    <span>{snapshot.authorName}</span>
                    {currentSnapshotId === snapshot.snapshotId ? <strong>Current</strong> : null}
                  </div>
                  <button
                    type="button"
                    className="snapshotCheckoutBtn"
                    onClick={() => checkoutSnapshot(snapshot)}
                    disabled={isCheckingOutSnapshot}
                  >
                    <RotateCcw size={14} /> Checkout
                  </button>
                </div>
              </div>
            )) : (
              <div className="snapshotEmptyState">
                Save your first snapshot to build a Git-like room history.
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Chat Drawer */}
      {socketsReady && (
        <Chat
          socketRef={socketJSRef}
          roomId={roomId}
          username={username}
          isOpen={isChatOpen}
          onClose={() => setIsChatOpen(false)}
          onUnreadMessage={setHasUnreadChatMessage}
        />
      )}
    </div>
  );
};
export default EditorPage;
