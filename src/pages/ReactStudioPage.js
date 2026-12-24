import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CollaborativeCodeEditor from '../components/CollaborativeCodeEditor';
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
import { emitPeerActivity, listenForPeerActivity } from '../utils/peerActivity';
import { watchRoomConnection } from '../utils/roomConnection';
import { initSocketJS, initSocketCSS } from '../socket';
import TestsPanel from '../components/TestsPanel';
import useRoomTests from '../hooks/useRoomTests';
import { starterTestFile } from '../utils/roomTests';
import { useLocation, useParams, useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import ACTIONS from '../Actions';
import { Code2, FolderUp, Save, RotateCcw, ShieldCheck, UserPlus } from '../icons';
import ProjectFileTree from '../components/ProjectFileTree';
import {
  deletePathFromFiles,
  describeImport,
  findDefaultOpenFile,
  findEntryFile,
  getParentPath,
  hasProjectFiles,
  isDataUrl,
  isFolderKey,
  languageForPath,
  legacyToProjectFiles,
  parseProjectFiles,
  pathExists,
  readDroppedProject,
  readFileListProject,
  renamePathInFiles,
  serializeProjectFiles,
} from '../utils/reactProject';
import { buildProjectPreviewDocument } from '../utils/reactProjectPreview';

import { useAuth } from '../context/AuthContext';
import { getRoomById, inviteUserToRoom, updateRoom } from '../utils/roomApi';
import { checkoutRoomSnapshot, createRoomSnapshot, getRoomSnapshots } from '../utils/snapshotApi';
import { getRoomParticipantId } from '../utils/roomParticipant';

// Socket editorType values: the whole project, or one file ("react-file:src/App.jsx").
const PROJECT_EDITOR_TYPE = 'react-files';
const FILE_EDITOR_PREFIX = 'react-file:';

const DEFAULT_REACT_CODE = `function App() {
  const [loveCount, setLoveCount] = useState(128);
  const features = [
    "Real-time editing with your team",
    "Fast JSX and CSS experiments",
    "A workspace that keeps your ideas together"
  ];

  return (
    <main className="love-shell">
      <section className="love-hero">
        <div className="love-copy">
          <p className="love-kicker">Made with love in Kodikos</p>
          <h1>Build together, ship together, and enjoy the process.</h1>
          <p className="love-lede">
            This project is made with love for collaborative builders who want a beautiful place to sketch, test, and refine React ideas live.
          </p>

          <div className="love-actions">
            <button className="love-button" onClick={() => setLoveCount((value) => value + 1)}>
              Send more love
            </button>
            <span className="love-pill">{loveCount} creators inspired</span>
          </div>

          <div className="love-metrics">
            <article>
              <strong>Live</strong>
              <span>Edit React and CSS side by side with instant feedback.</span>
            </article>
            <article>
              <strong>Shared</strong>
              <span>Create together without losing the flow of the idea.</span>
            </article>
            <article>
              <strong>Loved</strong>
              <span>A starter page that feels crafted instead of empty.</span>
            </article>
          </div>
        </div>

        <aside className="love-panel">
          <div className="panel-orbit panel-orbit-one"></div>
          <div className="panel-orbit panel-orbit-two"></div>

          <div className="panel-badge">Project starter</div>

          <div className="panel-card">
            <p className="panel-label">Why this exists</p>
            <h2>A collaborative studio for ideas that deserve a nicer beginning.</h2>
            <p className="panel-text">
              Start with a thoughtful default, then remix every part of it into your own product, landing page, or experiment.
            </p>
          </div>

          <div className="feature-list">
            {features.map((item, index) => (
              <div className="feature-tile" key={item}>
                <span>0{index + 1}</span>
                <div>
                  <strong>{item}</strong>
                </div>
              </div>
            ))}
          </div>
        </aside>
      </section>
    </main>
  );
}`;

const DEFAULT_CSS_CODE = `:root {
  --night: #07111a;
  --navy: #10243a;
  --rose: #ff7b72;
  --peach: #ffb36b;
  --cream: #fff7ef;
  --mist: #c9d7e6;
  --glass: rgba(9, 17, 27, 0.72);
  --line: rgba(255, 255, 255, 0.1);
  --shadow: 0 30px 90px rgba(0, 0, 0, 0.34);
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
}

.love-shell {
  min-height: 100vh;
  padding: 28px;
  display: grid;
  place-items: center;
  background:
    radial-gradient(circle at top left, rgba(255, 123, 114, 0.24), transparent 26%),
    radial-gradient(circle at 80% 20%, rgba(255, 179, 107, 0.18), transparent 20%),
    linear-gradient(145deg, var(--night) 0%, var(--navy) 55%, #050a11 100%);
  color: var(--cream);
  font-family: "Inter", "Segoe UI", sans-serif;
}

.love-hero {
  width: min(1120px, 100%);
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(320px, 0.95fr);
  gap: 26px;
  align-items: center;
}

.love-copy,
.love-panel {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 34px;
  background: var(--glass);
  backdrop-filter: blur(20px);
  box-shadow: var(--shadow);
}

.love-copy {
  padding: 42px;
}

.love-copy::after,
.love-panel::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.06), transparent 30%);
  pointer-events: none;
}

.love-kicker,
.panel-label,
.panel-badge {
  margin: 0;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  font-size: 0.78rem;
  font-weight: 700;
}

.love-kicker {
  color: #ffc9b6;
}

.love-copy h1 {
  margin: 16px 0 0;
  max-width: 11ch;
  font-family: "Avenir Next Condensed", "Arial Narrow", sans-serif;
  font-size: clamp(3rem, 7vw, 5.6rem);
  line-height: 0.92;
  letter-spacing: -0.05em;
}

.love-lede {
  max-width: 35rem;
  margin: 20px 0 0;
  color: var(--mist);
  font-size: 1.06rem;
  line-height: 1.8;
}

.love-actions {
  margin-top: 30px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
}

.love-button {
  border: none;
  border-radius: 999px;
  padding: 14px 22px;
  background: linear-gradient(135deg, var(--rose), var(--peach));
  color: #24130f;
  font-size: 0.98rem;
  font-weight: 800;
  cursor: pointer;
  box-shadow: 0 18px 40px rgba(255, 123, 114, 0.28);
  transition: transform 180ms ease, box-shadow 180ms ease;
}

.love-button:hover {
  transform: translateY(-2px);
  box-shadow: 0 24px 44px rgba(255, 123, 114, 0.34);
}

.love-pill {
  padding: 10px 15px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.08);
  color: #ffe7d1;
  font-weight: 700;
}

.love-metrics {
  margin-top: 30px;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.love-metrics article,
.feature-tile,
.panel-card {
  border-radius: 24px;
  border: 1px solid var(--line);
  background: rgba(255, 255, 255, 0.04);
}

.love-metrics article {
  padding: 18px;
}

.love-metrics strong {
  display: block;
  font-size: 1.3rem;
  line-height: 1;
}

.love-metrics span {
  display: block;
  margin-top: 10px;
  color: var(--mist);
  line-height: 1.5;
}

.love-panel {
  min-height: 640px;
  padding: 24px;
  background: linear-gradient(180deg, rgba(13, 23, 35, 0.96), rgba(8, 13, 21, 0.92));
}

.panel-orbit {
  position: absolute;
  border-radius: 999px;
  filter: blur(6px);
}

.panel-orbit-one {
  top: 40px;
  right: 36px;
  width: 160px;
  height: 160px;
  background: radial-gradient(circle, rgba(255, 123, 114, 0.35), transparent 70%);
}

.panel-orbit-two {
  bottom: 60px;
  left: 12px;
  width: 180px;
  height: 180px;
  background: radial-gradient(circle, rgba(255, 179, 107, 0.22), transparent 72%);
}

.panel-badge {
  position: relative;
  z-index: 1;
  display: inline-flex;
  padding: 10px 14px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: #ffd8c8;
}

.panel-card {
  position: relative;
  z-index: 1;
  margin-top: 18px;
  padding: 24px;
}

.panel-label {
  color: #ffcfb9;
}

.panel-card h2 {
  margin: 14px 0 0;
  font-size: 2rem;
  line-height: 1.1;
  color: var(--cream);
}

.panel-text {
  margin: 14px 0 0;
  color: var(--mist);
  line-height: 1.7;
}

.feature-list {
  position: relative;
  z-index: 1;
  margin-top: 18px;
  display: grid;
  gap: 12px;
}

.feature-tile {
  padding: 16px;
  display: flex;
  gap: 14px;
  align-items: flex-start;
}

.feature-tile span {
  display: inline-flex;
  min-width: 40px;
  color: #ffc8ae;
  font-size: 0.8rem;
  font-weight: 800;
  letter-spacing: 0.14em;
}

.feature-tile strong {
  display: block;
  font-size: 1rem;
  line-height: 1.5;
}

@media (max-width: 900px) {
  .love-shell {
    padding: 18px;
  }

  .love-hero {
    grid-template-columns: 1fr;
  }

  .love-copy {
    padding: 28px;
  }

  .love-metrics {
    grid-template-columns: 1fr;
  }

  .love-panel {
    min-height: auto;
  }
}`;

const isLegacyReactStarter = (source = '') => {
  const normalized = source.trim();
  if (!normalized) {
    return true;
  }

  const legacyMarkers = [
    'Hello from Kodikos',
    'Build React UI together.',
    'Design something people want to keep open.',
    'Build together, ship together, and enjoy the process.'
  ];

  const alreadyLatest = normalized.includes('Kodikos React Studio')
    && normalized.includes('GitHub fetcher')
    && normalized.includes('Fetch Repo');

  return !alreadyLatest && legacyMarkers.some((marker) => normalized.includes(marker));
};

const isLegacyCssStarter = (source = '') => {
  const normalized = source.trim();
  if (!normalized) {
    return true;
  }

  const legacyMarkers = [
    '.demo-shell',
    '.starter-shell',
    '.love-shell'
  ];

  const alreadyLatest = normalized.includes('.love-topbar')
    && normalized.includes('.fetcher-card')
    && normalized.includes('.topbar-nav');

  return !alreadyLatest && legacyMarkers.some((marker) => normalized.includes(marker));
};

const getStarterReactCode = (source) => (
  isLegacyReactStarter(source) ? DEFAULT_REACT_CODE : source
);

const getStarterCssCode = (source) => (
  isLegacyCssStarter(source) ? DEFAULT_CSS_CODE : source
);

const PROJECT_STORAGE_KEY = (roomId) => `reactFiles_${roomId}`;

const getLegacyStarterProject = (react, reactCss) => legacyToProjectFiles(
  getStarterReactCode(react || DEFAULT_REACT_CODE),
  getStarterCssCode(reactCss || DEFAULT_CSS_CODE),
);

// Room code → project files. New rooms store `reactFiles`; older rooms only have
// the single `react` + `reactCss` fields, which are converted once.
const projectFromRoomCode = (code = {}) => {
  const stored = parseProjectFiles(code.reactFiles);
  if (hasProjectFiles(stored)) {
    return { files: stored, converted: false };
  }
  return { files: getLegacyStarterProject(code.react, code.reactCss), converted: true };
};

const readCachedProject = (roomId) => {
  try {
    const cached = parseProjectFiles(localStorage.getItem(PROJECT_STORAGE_KEY(roomId)));
    if (hasProjectFiles(cached)) return cached;
  } catch {
    /* ignore */
  }
  return getLegacyStarterProject(localStorage.getItem(`reactCode_${roomId}`), localStorage.getItem(`reactStudioCss_${roomId}`));
};

const writeCachedProject = (roomId, files) => {
  try {
    localStorage.setItem(PROJECT_STORAGE_KEY(roomId), serializeProjectFiles(files));
  } catch {
    // Large projects can exceed localStorage quota; the server copy is the source of truth.
  }
};

const ReactStudioPage = () => {
  const socketReactRef = useRef(null);
  const socketCssRef = useRef(null);
  const presenceSocketRefs = useMemo(
    () => [socketReactRef, socketCssRef],
    [socketReactRef, socketCssRef],
  );
  const iframeRef = useRef(null);
  const roomLoadedRef = useRef(false);
  const dragDepthRef = useRef(0);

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
  const interviewMode = useInterview({ roomId, room: interviewRoom, socketRef: socketReactRef });
  const isSpectator = userRole === 'spectator' || interviewMode.isLocked;

  const [files, setFiles] = useState(() => readCachedProject(roomId));
  const filesRef = useRef(files);
  const [activePath, setActivePath] = useState(() => findDefaultOpenFile(filesRef.current));
  // The open file now and just before, so a rename by a peer can keep the
  // same file open even if the project update arrives first.
  const openPathsRef = useRef({ current: null, previous: null });
  useEffect(() => {
    openPathsRef.current = { current: activePath, previous: openPathsRef.current.current };
  }, [activePath]);
  const [isDraggingProject, setIsDraggingProject] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [clients, setClients] = useState([]);
  const [pendingClients, setPendingClients] = useState([]);
  const [socketsReady, setSocketsReady] = useState(false);
  const [joinStatus, setJoinStatus] = useState('connecting');
  const [isRoomLoading, setIsRoomLoading] = useState(true);
  const [roomLoadError, setRoomLoadError] = useState('');
  const [roomLoadRetryKey, setRoomLoadRetryKey] = useState(0);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [Colaps] = useState(false);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [hasUnreadChatMessage, setHasUnreadChatMessage] = useState(false);
  const [activeTab, setActiveTab] = useState('preview');
  const [consoleLines, setConsoleLines] = useState(['Preview ready.']);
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

  useEffect(() => {
    filesRef.current = files;
    writeCachedProject(roomId, files);
  }, [files, roomId]);

  // Keep an open file selected when files are added, renamed or removed.
  useEffect(() => {
    if (!activePath || files[activePath] === undefined || isFolderKey(activePath)) {
      setActivePath(findDefaultOpenFile(files));
    }
  }, [activePath, files]);

  // Only this person's own edits are saved from this page. Edits that arrive
  // from others (people or Claude) were saved by whoever made them; saving our
  // copy of them could overwrite newer files we haven't received yet.
  const unsavedRef = useRef(false);
  const markLocalChange = () => {
    unsavedRef.current = true;
  };

  const applyProjectFiles = (nextFiles) => {
    filesRef.current = nextFiles;
    setFiles(nextFiles);
  };

  const applyRoomCode = (nextCode = {}) => {
    applyProjectFiles(projectFromRoomCode(nextCode).files);
  };

  // Sends the whole project (structure changes: add, delete, rename, import).
  const broadcastProject = (nextFiles, changed) => {
    socketReactRef.current?.emit(ACTIONS.CODE_CHANGE, {
      roomId,
      code: serializeProjectFiles(nextFiles),
      editorType: PROJECT_EDITOR_TYPE,
      changed,
    });
  };

  const commitProjectChange = (nextFiles) => {
    // Only these files have new text. For the others the room keeps what is in
    // the shared editors, which may be a moment newer than this page's copy.
    const before = filesRef.current;
    const changed = Object.keys(nextFiles).filter((path) => nextFiles[path] !== before[path]);
    markLocalChange();
    applyProjectFiles(nextFiles);
    broadcastProject(nextFiles, changed);
  };

  const tellPeers = (activity) => emitPeerActivity(socketReactRef.current, roomId, activity);

  // While someone types a new file or folder name, the others see a notice.
  const peerEditingRef = useRef(false);
  const handleTreeEditing = (editing) => {
    const isCreating = editing && (editing.type === 'new-file' || editing.type === 'new-folder');
    if (isCreating) {
      peerEditingRef.current = true;
      tellPeers({ action: 'creating', kind: editing.type === 'new-folder' ? 'folder' : 'file', path: editing.parent || '' });
    } else if (peerEditingRef.current) {
      peerEditingRef.current = false;
      tellPeers({ action: 'stopped' });
    }
  };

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
        const { files: nextFiles, converted } = projectFromRoomCode(nextCode);

        applyProjectFiles(nextFiles);
        setActivePath(findDefaultOpenFile(nextFiles));
        roomLoadedRef.current = true;

        if (converted) {
          await updateRoom(roomId, {
            code: { reactFiles: serializeProjectFiles(nextFiles) },
          });
        }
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
        console.error('Failed to load React room snapshots', error);
      } finally {
        setIsSnapshotsLoading(false);
      }
    };

    loadSnapshots();
  }, [roomId]);

  useEffect(() => {
    if (!roomLoadedRef.current || !unsavedRef.current) {
      return undefined;
    }

    const timeout = setTimeout(async () => {
      unsavedRef.current = false;
      try {
        await updateRoom(roomId, {
          lastOpenedAt: new Date().toISOString(),
          code: { reactFiles: serializeProjectFiles(files) },
        });
      } catch (error) {
        unsavedRef.current = true;
        console.error('Failed to persist React room', error);
      }
    }, 900);

    return () => clearTimeout(timeout);
  }, [files, roomId]);

  useEffect(() => {
    const flushRoomState = async () => {
      if (!roomLoadedRef.current || !unsavedRef.current) {
        return;
      }
      unsavedRef.current = false;

      try {
        await updateRoom(roomId, {
          lastOpenedAt: new Date().toISOString(),
          code: { reactFiles: serializeProjectFiles(filesRef.current) },
        });
      } catch (error) {
        console.error('Failed to flush React room state on exit', error);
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

  useEffect(() => {
    if (isRoomLoading || !roomLoadedRef.current) {
      return undefined;
    }

    let cancelled = false;

    // The second socket only carries presence (cursors / pointers) now.
    const initSecondarySocket = async () => {
      if (socketCssRef.current) {
        setSocketsReady(true);
        return;
      }

      socketCssRef.current = await initSocketCSS();
      if (cancelled) {
        return;
      }

      const handleErrors = (err) => {
        console.error('Socket connection error:', err);
        toast.error('Socket connection failed. Please try again.');
        navigate('/');
      };

      const presenceJoinPayload = () => ({ roomId, username, role: userRoleRef.current, participantId: participantIdRef.current, userId: user?.id || null });
      watchRoomConnection(socketCssRef.current, {
        getJoinPayload: presenceJoinPayload,
        onFirstConnectFailed: handleErrors,
      });
      socketCssRef.current.emit(ACTIONS.JOIN, presenceJoinPayload());
      setSocketsReady(true);
    };

    const handleIncomingProjectCode = (payload) => {
      const editorType = payload?.editorType || '';
      if (typeof payload?.code !== 'string') {
        return;
      }

      if (editorType === PROJECT_EDITOR_TYPE) {
        const incoming = parseProjectFiles(payload.code);
        if (incoming) {
          applyProjectFiles(incoming);
        }
        return;
      }

      if (editorType.startsWith(FILE_EDITOR_PREFIX)) {
        const path = editorType.slice(FILE_EDITOR_PREFIX.length);
        if (filesRef.current[path] === payload.code) {
          return;
        }
        applyProjectFiles({ ...filesRef.current, [path]: payload.code });
      }
    };

    const initAll = async () => {
      try {
        socketReactRef.current = await initSocketJS();

        const handleErrors = (err) => {
          console.error('Socket connection error:', err);
          toast.error('Socket connection failed. Please try again.');
          navigate('/');
        };

        watchRoomConnection(socketReactRef.current, {
          notify: true,
          getJoinPayload: () => ({ roomId, username, role: userRoleRef.current, participantId: participantIdRef.current, userId: user?.id || null }),
          onFirstConnectFailed: handleErrors,
        });
        socketReactRef.current.on(ACTIONS.JOIN_ERROR, ({ message }) => {
          toast.error(message || 'Unable to join this room.');
          navigate('/home');
        });
        socketReactRef.current.on(ACTIONS.JOIN_PENDING, ({ pendingClients: incomingPendingClients }) => {
          setJoinStatus('pending');
          setPendingClients(incomingPendingClients || []);
        });
        socketReactRef.current.on(ACTIONS.JOIN_REQUEST, ({ pendingClients: incomingPendingClients }) => {
          setPendingClients(incomingPendingClients || []);
        });
        socketReactRef.current.on(ACTIONS.JOIN_APPROVED, async () => {
          setJoinStatus('approved');
          await initSecondarySocket();
        });

        const joinPayload = { roomId, username, role: initialRoleRef.current, participantId: participantIdRef.current, userId: user?.id || null };
        socketReactRef.current.emit(ACTIONS.JOIN, joinPayload);

        socketReactRef.current.on(ACTIONS.JOINED, async ({ clients: joinedClients, pendingClients: incomingPendingClients, username: joinedUsername, socketId, participantId }) => {
          if (joinedUsername && joinedUsername !== username) {
            toast.success(`${joinedUsername} has joined the room!`);
          }
          setClients(joinedClients);
          setPendingClients(incomingPendingClients || []);

          if (joinedClients.some((client) => client.participantId === participantIdRef.current)) {
            setJoinStatus('approved');
            await initSecondarySocket();
          }

          // Hand the newcomer the full project.
          if (socketId && socketId !== socketReactRef.current?.id) {
            socketReactRef.current.emit(ACTIONS.SYNC_CODE, {
              code: serializeProjectFiles(filesRef.current),
              socketId,
              participantId,
              editorType: PROJECT_EDITOR_TYPE,
            });
          }
        });

        socketReactRef.current.on(ACTIONS.DISCONNECTED, ({ socketId, username: leftUsername, clients: updatedClients, pendingClients: incomingPendingClients }) => {
          toast.success(`${leftUsername} has left the room`);
          setPendingClients(incomingPendingClients || []);
          if (updatedClients) {
            setClients(updatedClients);
          } else {
            setClients((prev) => prev.filter((client) => client.socketId !== socketId));
          }
        });

        socketReactRef.current.on(ACTIONS.ROLE_CHANGED, ({ clients: updatedClients, pendingClients: incomingPendingClients, participantId, role, username: changedUsername }) => {
          setClients(updatedClients);
          setPendingClients(incomingPendingClients || []);

          if (participantId === participantIdRef.current) {
            setUserRole(role);
            toast.success(`You are now an ${role}.`);
            return;
          }

          toast.success(`${changedUsername} is now an ${role}.`);
        });

        socketReactRef.current.on(ACTIONS.SYNC_CODE, handleIncomingProjectCode);
        socketReactRef.current.on(ACTIONS.CODE_CHANGE, handleIncomingProjectCode);
        listenForAgentActivity(socketReactRef.current, {
          onOpenFile: setActivePath,
          fileExists: (path) => filesRef.current[path] !== undefined,
        });
        listenForPeerActivity(socketReactRef.current, {
          onOpenFile: setActivePath,
          fileExists: (path) => filesRef.current[path] !== undefined,
          onRenamed: (fromPath, toPath) => {
            const { current, previous } = openPathsRef.current;
            const follow = (open) => {
              if (!open) return null;
              if (open === fromPath) return toPath;
              if (open.startsWith(`${fromPath}/`)) return `${toPath}/${open.slice(fromPath.length + 1)}`;
              return null;
            };
            const next = follow(current) || follow(previous);
            if (next && filesRef.current[next] !== undefined) setActivePath(next);
          },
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
      socketReactRef.current?.disconnect();
      socketCssRef.current?.disconnect();
      socketReactRef.current = null;
      socketCssRef.current = null;
    };
  }, [isRoomLoading, navigate, roomId, username, user?.id]);

  useEffect(() => {
    const handleMessage = (event) => {
      if (event.data?.source !== 'react-studio-preview') {
        return;
      }

      const prefixMap = {
        console: '[log]',
        info: '[info]',
        warn: '[warn]',
        error: '[error]',
        'runtime-error': '[runtime-error]',
        status: '[status]',
      };

      // Forward to the server so connected AI agents can read the preview's output.
      socketReactRef.current?.emit('preview-log', { roomId, type: event.data.type, payload: event.data.payload });

      const nextLine = `${prefixMap[event.data.type] || '[preview]'} ${event.data.payload}`;
      setConsoleLines((current) => [...current.slice(-49), nextLine]);

      if (event.data.type === 'runtime-error' || event.data.type === 'error') {
        setActiveTab('terminal');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [roomId]);

  // Rebuild the preview shortly after typing stops instead of on every keystroke.
  const [previewFiles, setPreviewFiles] = useState(files);
  useEffect(() => {
    const timeout = setTimeout(() => setPreviewFiles(files), 450);
    return () => clearTimeout(timeout);
  }, [files]);

  const previewDocument = useMemo(() => buildProjectPreviewDocument(previewFiles), [previewFiles]);

  useEffect(() => {
    setConsoleLines(['Preview rebuilding...']);
  }, [previewDocument]);

  // ---------- file operations ----------

  const updateActiveFile = (path, content, { remote = false } = {}) => {
    if (filesRef.current[path] === content) {
      return;
    }
    // The person who typed it saves it.
    if (!remote) markLocalChange();
    applyProjectFiles({ ...filesRef.current, [path]: content });
  };

  const createFile = (path) => {
    if (pathExists(filesRef.current, path)) {
      toast.error(`${path} already exists.`);
      return;
    }
    const next = { ...filesRef.current, [path]: '' };
    delete next[`${getParentPath(path)}/`];
    commitProjectChange(next);
    tellPeers({ action: 'created', kind: 'file', path });
    setActivePath(path);
  };

  const createFolder = (path) => {
    if (pathExists(filesRef.current, path)) {
      toast.error(`${path} already exists.`);
      return;
    }
    const next = { ...filesRef.current, [`${path}/`]: '' };
    delete next[`${getParentPath(path)}/`];
    commitProjectChange(next);
    tellPeers({ action: 'created', kind: 'folder', path });
  };

  const renamePath = (fromPath, toPath) => {
    if (fromPath === toPath) {
      return;
    }
    if (pathExists(filesRef.current, toPath)) {
      toast.error(`${toPath} already exists.`);
      return;
    }
    const isFolder = filesRef.current[fromPath] === undefined;
    const next = isFolder && filesRef.current[`${fromPath}/`] !== undefined
      ? renamePathInFiles(renamePathInFiles(filesRef.current, `${fromPath}/`, `${toPath}/`), fromPath, toPath)
      : renamePathInFiles(filesRef.current, fromPath, toPath);
    commitProjectChange(next);
    tellPeers({ action: 'renamed', kind: isFolder ? 'folder' : 'file', path: fromPath, toPath });

    if (activePath === fromPath) {
      setActivePath(toPath);
    } else if (activePath?.startsWith(`${fromPath}/`)) {
      setActivePath(`${toPath}/${activePath.slice(fromPath.length + 1)}`);
    }
  };

  const deletePath = (path, isFolder) => {
    const label = isFolder ? `the folder "${path}" and everything in it` : `"${path}"`;
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Delete ${label}?`)) {
      return;
    }
    commitProjectChange(deletePathFromFiles(filesRef.current, path));
    tellPeers({ action: 'deleted', kind: isFolder ? 'folder' : 'file', path });
  };

  const importProject = async (readProject) => {
    if (isSpectator) {
      toast.error('Spectators cannot import projects.');
      return;
    }

    setIsImporting(true);
    const loadingToast = toast.loading('Reading project files...');

    try {
      const result = await readProject();
      toast.dismiss(loadingToast);

      if (!hasProjectFiles(result.files)) {
        toast.error('No source files found. node_modules, build output and .env files are skipped.');
        return;
      }

      if (!findEntryFile(result.files)) {
        toast('No src/index or src/main file found — the preview needs one to run.', { icon: '⚠️' });
      }

      const fileCount = Object.keys(result.files).length;
      // eslint-disable-next-line no-alert
      if (hasProjectFiles(filesRef.current) && !window.confirm(`Replace the current project with ${fileCount} imported files?`)) {
        return;
      }

      commitProjectChange(result.files);
      tellPeers({ action: 'imported', path: `${fileCount} files` });
      setActivePath(findDefaultOpenFile(result.files));
      toast.success(describeImport(result), { duration: 6000 });
    } catch (error) {
      toast.dismiss(loadingToast);
      console.error('Project import failed', error);
      toast.error('Could not read that folder. Try the import button instead.');
    } finally {
      setIsImporting(false);
    }
  };

  const dropHandlers = isSpectator ? {} : {
    onDragEnter: (event) => {
      if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingProject(true);
    },
    onDragOver: (event) => {
      if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: () => {
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setIsDraggingProject(false);
    },
    onDrop: (event) => {
      if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
      event.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingProject(false);
      // DataTransfer items are only readable synchronously inside the drop event.
      const { dataTransfer } = event;
      const entries = Array.from(dataTransfer.items || []).map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
      const snapshot = {
        items: entries.map((entry) => ({ webkitGetAsEntry: () => entry })),
        files: Array.from(dataTransfer.files || []),
      };
      importProject(() => readDroppedProject(snapshot));
    },
  };

  const isLeader = clients.some((client) => client.participantId === participantIdRef.current && client.isLeader);

  // ---------- tests ----------
  const getLiveFiles = useCallback(() => filesRef.current, []);
  // The leader applying an AI fix: one file changes, sent to the room like any edit.
  const applyTestFix = useCallback((path, content) => {
    unsavedRef.current = true;
    const next = { ...filesRef.current, [path]: content };
    filesRef.current = next;
    setFiles(next);
    socketReactRef.current?.emit(ACTIONS.CODE_CHANGE, {
      roomId,
      code: serializeProjectFiles(next),
      editorType: PROJECT_EDITOR_TYPE,
      changed: [path],
    });
  }, [roomId]);
  const roomTests = useRoomTests({
    roomId,
    language: 'react',
    socketRef: socketReactRef,
    socketsReady,
    participantId: participantIdRef.current,
    getFiles: getLiveFiles,
    applyFile: applyTestFix,
  });
  const createStarterTest = () => {
    const starter = starterTestFile('react', filesRef.current);
    if (!pathExists(filesRef.current, starter.path)) {
      commitProjectChange({ ...filesRef.current, [starter.path]: starter.content });
      tellPeers({ action: 'created', kind: 'file', path: starter.path });
    }
    setActivePath(starter.path);
  };

  const handleRoleChange = (targetParticipantId, nextRole) => {
    if (!socketReactRef.current || !isLeader) {
      return;
    }

    socketReactRef.current.emit(ACTIONS.UPDATE_ROLE, {
      roomId,
      participantId: targetParticipantId,
      role: nextRole,
    });
  };

  const admitParticipant = (targetParticipantId) => {
    if (!socketReactRef.current || !isLeader) {
      return;
    }

    socketReactRef.current.emit(ACTIONS.ADMIT_PARTICIPANT, {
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
          reactFiles: serializeProjectFiles(filesRef.current),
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

      broadcastProject(filesRef.current);

      toast.success(`Checked out "${snapshot.message}".`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to checkout snapshot.');
    } finally {
      setIsCheckingOutSnapshot(false);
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

    try {
      const data = await inviteUserToRoom(roomId, { email: nextEmail });
      setInviteEmail('');
      setIsInviteModalOpen(false);
      toast.success(data.message || 'Invite sent successfully.');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to send invite.');
    } finally {
      setIsInviteSending(false);
    }
  };

  const leaveRoom = () => {
    localStorage.removeItem(`reactCode_${roomId}`);
    localStorage.removeItem(`reactStudioCss_${roomId}`);
    localStorage.removeItem(PROJECT_STORAGE_KEY(roomId));
    navigate('/');
  };

  const copySpectatorInvite = async () => {
    try {
      const link = `${window.location.origin}/react-studio/${roomId}?role=spectator`;
      await navigator.clipboard.writeText(link);
      toast.success('Spectator Invite copied!');
    } catch {
      toast.error('Failed to copy invite');
    }
  };

  if (isRoomLoading || roomLoadError) {
    return (
      <RoomCodeLoader
        title="Opening React room"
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
        roomLabel="React Studio"
        onCancel={leaveRoom}
      />
    );
  }

  const activeContent = activePath ? files[activePath] : undefined;
  const activeIsAsset = isDataUrl(activeContent);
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
        roomLabel="React Studio"
        filesPanel={(
          <ProjectFileTree
            embedded
            files={files}
            activePath={activePath}
            readOnly={isSpectator || isImporting}
            onOpenFile={setActivePath}
            onCreateFile={createFile}
            onCreateFolder={createFolder}
            onRenamePath={renamePath}
            onDeletePath={deletePath}
            onImportFileList={(fileList) => importProject(() => readFileListProject(fileList))}
            onEditingChange={handleTreeEditing}
          />
        )}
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

      <div className="workspacePane">
        <EditorTopbar
          roomId={roomId}
          eyebrow="React Studio"
          onOpenHistory={() => setIsHistoryOpen(true)}
          onOpenInvite={openInviteModal}
          clients={clients}
          socketRefs={presenceSocketRefs}
          selfUsername={username}
          extraActions={interviewMode.hidesAI ? null : <RoomAgentPanel roomId={roomId} socketRef={socketReactRef} username={username} />}
        />

        <LiveMousePointers socketRefs={presenceSocketRefs} roomId={roomId} username={username}>
        <div className="editorWrap" style={{ position: 'relative' }} {...dropHandlers}>
          <div className="projectWorkspace">
          <div className="editorholder">
            <div className="editorContainer editorContainer--fill">
              <div className="editorHeader">
                <span className="editorHeaderTitle">
                  <Code2 size={14} />
                  <span className="projectEditorPath">{activePath || 'No file open'}</span>
                </span>
              </div>
              {socketsReady && activePath && activeContent !== undefined && (activeIsAsset ? (
                <div className="projectAssetPreview">
                  <img src={activeContent} alt={activePath} />
                </div>
              ) : (
                <CollaborativeCodeEditor
                  key={activePath}
                  socketRef={socketReactRef}
                  roomId={roomId}
                  username={username}
                  value={activeContent}
                  readOnly={isSpectator}
                  editorType={`${FILE_EDITOR_PREFIX}${activePath}`}
                  mode={languageForPath(activePath)}
                  onCodeChange={(code, info) => updateActiveFile(activePath, code, info)}
                />
              ))}
            </div>
          </div>
          </div>

          {isDraggingProject && (
            <div className="projectDropOverlay">
              <FolderUp size={34} />
              <strong>Drop your React project folder</strong>
              <span>node_modules, build output and .env files are skipped automatically.</span>
            </div>
          )}

          <div className={`previwcolapsstyle ${Colaps ? 'collapsed' : ''}`}>
            <PreviewPanelHeader
              activeTab={activeTab}
              onTabChange={setActiveTab}
              extraTabs={[{
                id: 'tests',
                label: 'Tests',
                icon: <ShieldCheck size={14} />,
                badge: roomTests.last?.total ? String(roomTests.last.failed || roomTests.last.passed) : '',
                badgeTone: roomTests.last?.failed ? 'fail' : 'pass',
              }]}
            >
              <span className="previewPanelHint">Live</span>
            </PreviewPanelHeader>
            {!Colaps && activeTab === 'preview' && (
              <iframe
                ref={iframeRef}
                title="React Live Preview"
                className="previewFrame"
                srcDoc={previewDocument}
                sandbox="allow-scripts"
              />
            )}
            {!Colaps && activeTab === 'tests' && (
              <TestsPanel
                language="react"
                files={files}
                tests={roomTests}
                isSpectator={isSpectator}
                isLeader={isLeader}
                onCreateStarter={createStarterTest}
              />
            )}
            {!Colaps && activeTab === 'terminal' && (
              <div className="previewConsole">
                {consoleLines.join('\n')}
              </div>
            )}
          </div>
        </div>
        </LiveMousePointers>
      </div>

      {interviewMode.isInterview ? (
        <InterviewPanel roomId={roomId} interview={interviewMode} socketRef={socketReactRef} clients={clients} onOpenChat={() => setIsChatOpen(true)} hasUnreadChat={hasUnreadChatMessage} language="react" />
      ) : null}

      {socketsReady && (
        <Chat
          socketRef={socketReactRef}
          roomId={roomId}
          username={username}
          isOpen={isChatOpen}
          onClose={() => setIsChatOpen(false)}
          onUnreadMessage={setHasUnreadChatMessage}
        />
      )}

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
              <h3>React Room History</h3>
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
    </div>
  );
};

export default ReactStudioPage;
