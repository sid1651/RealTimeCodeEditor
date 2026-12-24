import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import {
  ChevronDown,
  ChevronUp,
  Code2,
  Play,
  RotateCcw,
  Save,
  TerminalSquare,
  UserPlus as UserPlusIcon,
} from '../icons';
import ACTIONS from '../Actions';
import Chat from './Chat';
import ProjectFileTree from './ProjectFileTree';
import CollaborativeCodeEditor from './CollaborativeCodeEditor';
import EditorSidebar from './EditorSidebar';
import EditorTopbar from './EditorTopbar';
import RoomAgentPanel from './RoomAgentPanel';
import InterviewPanel from './InterviewPanel';
import useInterview from '../hooks/useInterview';
import LiveMousePointers from './LiveMousePointers';
import RoomCodeLoader from './RoomCodeLoader';
import RoomWaitingScreen from './RoomWaitingScreen';
import TestsPanel from './TestsPanel';
import useRoomTests from '../hooks/useRoomTests';
import { starterTestFile } from '../utils/roomTests';
import { listenForAgentActivity } from '../utils/agentActivity';
import { emitPeerActivity, listenForPeerActivity } from '../utils/peerActivity';
import {
  deletePathFromFiles,
  describeImport,
  getParentPath,
  hasProjectFiles,
  isDataUrl,
  isFolderKey,
  languageForPath,
  parseProjectFiles,
  pathExists,
  readFileListProject,
  renamePathInFiles,
  serializeProjectFiles,
} from '../utils/reactProject';
import {
  COMPILED_PROJECTS,
  canRunFile,
  defaultOpenFile,
  pickEntry,
  projectFromRoomCode,
  projectToRoomCode,
  runnableFiles,
} from '../utils/compiledProject';
import { watchRoomConnection } from '../utils/roomConnection';
import { useAuth } from '../context/AuthContext';
import { initSocketJS } from '../socket';
import { executeCode } from '../utils/executeApi';
import { getRoomRoute } from '../utils/roomLanguage';
import { checkoutRoomSnapshot, createRoomSnapshot, getRoomSnapshots } from '../utils/snapshotApi';
import { getRoomById, inviteUserToRoom, updateRoom } from '../utils/roomApi';
import { getRoomParticipantId } from '../utils/roomParticipant';

// Live edits use the same messages as React Studio: the whole file map for
// structure changes, one file for typing, plus the entry file that runs.
const PROJECT_EDITOR_TYPE = 'react-files';
const FILE_EDITOR_PREFIX = 'react-file:';
const ENTRY_EDITOR_TYPE = 'project-entry';

const ROOM_CONFIG = {
  python: {
    routeLanguage: 'python',
    label: 'Python',
    roomTitle: 'Python room',
    compiler: 'python-3.14',
    codeKey: 'python',
    inputKey: 'pythonInput',
    localCodeKey: 'pythonCode',
    localInputKey: 'pythonInput',
    defaultCode: 'print("Hello, World!")',
    defaultInput: '',
    mode: { name: 'python', version: 3 },
    color: '#60a5fa',
    prompt: (entry) => `$ python ${entry}`,
  },
  c: {
    routeLanguage: 'c',
    label: 'C',
    roomTitle: 'C room',
    compiler: 'gcc-15',
    codeKey: 'c',
    inputKey: 'cInput',
    localCodeKey: 'cCode',
    localInputKey: 'cInput',
    defaultCode: '#include <stdio.h>\n\nint main(void) {\n  printf("Hello, World!\\n");\n  return 0;\n}\n',
    defaultInput: '',
    mode: 'text/x-csrc',
    color: '#f59e0b',
    prompt: (entry) => `$ gcc ${entry} && ./a.out`,
  },
  cpp: {
    routeLanguage: 'cpp',
    label: 'C++',
    roomTitle: 'C++ room',
    compiler: 'g++-15',
    codeKey: 'cpp',
    inputKey: 'cppInput',
    localCodeKey: 'cppCode',
    localInputKey: 'cppInput',
    defaultCode: '#include <iostream>\nusing namespace std;\n\nint main() {\n  cout << "Hello, World!" << \'\\n\';\n  return 0;\n}\n',
    defaultInput: '',
    mode: 'text/x-c++src',
    color: '#a78bfa',
    prompt: (entry) => `$ g++ ${entry} && ./a.out`,
  },
};

const formatExecutionResult = ({ output = '', error = '', status = 'unknown', exitCode, time = '', total = '', memory = '' }) => {
  const sections = [];

  sections.push(`status: ${status}`);
  if (typeof exitCode !== 'undefined') {
    sections.push(`exit_code: ${exitCode}`);
  }
  if (time) {
    sections.push(`time: ${time}s`);
  }
  if (total) {
    sections.push(`total: ${total}s`);
  }
  if (memory) {
    sections.push(`memory: ${memory} KB`);
  }

  const header = sections.join(' | ');
  const body = output || error || 'Execution finished with no output.';

  if (output && error) {
    return `${header}\n\nstdout:\n${output}\n\nstderr:\n${error}`;
  }

  return `${header}\n\n${body}`;
};

const injectInputsIntoOutput = (output = '', input = '') => {
  if (!output || !input) {
    return output;
  }

  const inputLines = `${input}`
    .split(/\r?\n/)
    .filter((line, index, allLines) => line.length > 0 || index < allLines.length - 1);

  if (!inputLines.length) {
    return output;
  }

  let inputIndex = 0;

  return output.replace(/:\s*/g, (match) => {
    if (inputIndex >= inputLines.length) {
      return match;
    }

    const nextInput = inputLines[inputIndex];
    inputIndex += 1;
    return `${match}${nextInput}\n`;
  });
};

const CompiledRoomPage = ({ language }) => {
  const config = ROOM_CONFIG[language] || ROOM_CONFIG.python;

  const socketRef = useRef(null);
  const roomLoadedRef = useRef(false);
  const project = COMPILED_PROJECTS[language] || COMPILED_PROJECTS.python;
  const codeRef = useRef({ [config.inputKey]: '' });
  const latestCodeRef = useRef({ [config.inputKey]: '' });
  const terminalResizeStateRef = useRef({ active: false, startY: 0, startHeight: 260 });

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
  const interviewMode = useInterview({ roomId, room: interviewRoom, socketRef: socketRef });
  const isSpectator = userRole === 'spectator' || interviewMode.isLocked;

  const [files, setFiles] = useState(() => ({ [project.entry]: config.defaultCode }));
  const filesRef = useRef(files);
  const [entry, setEntry] = useState(project.entry);
  const entryRef = useRef(entry);
  const [activePath, setActivePath] = useState(project.entry);
  const openPathsRef = useRef({ current: null, previous: null });
  const [isImporting, setIsImporting] = useState(false);
  // The file the last run started from (yours or a collaborator's).
  const [lastRunEntry, setLastRunEntry] = useState(null);
  // Only this person's own edits are saved from this page. Edits that arrive
  // from others (people or Claude) were saved by whoever made them; saving our
  // copy of them could overwrite newer files we haven't received yet.
  const unsavedRef = useRef(false);
  const markLocalChange = () => {
    unsavedRef.current = true;
  };
  const [programInput, setProgramInput] = useState(localStorage.getItem(`${config.localInputKey}_${roomId}`) || config.defaultInput);
  const [clients, setClients] = useState([]);
  const [pendingClients, setPendingClients] = useState([]);
  const [socketsReady, setSocketsReady] = useState(false);
  const [joinStatus, setJoinStatus] = useState('connecting');
  const [isRoomLoading, setIsRoomLoading] = useState(true);
  const [roomLoadError, setRoomLoadError] = useState('');
  const [roomLoadRetryKey, setRoomLoadRetryKey] = useState(0);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [hasUnreadChatMessage, setHasUnreadChatMessage] = useState(false);
  const [output, setOutput] = useState(`Run ${config.label} to see the output here...`);
  const [runMeta, setRunMeta] = useState(null);
  const [isRunning, setIsRunning] = useState(false);
  const [isTerminalCollapsed, setIsTerminalCollapsed] = useState(false);
  const [terminalTab, setTerminalTab] = useState('terminal');
  const [terminalHeight, setTerminalHeight] = useState(260);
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
    const handlePointerMove = (event) => {
      if (!terminalResizeStateRef.current.active) {
        return;
      }

      const delta = terminalResizeStateRef.current.startY - event.clientY;
      const maxHeight = Math.max(220, Math.floor(window.innerHeight * 0.7));
      const nextHeight = Math.min(maxHeight, Math.max(180, terminalResizeStateRef.current.startHeight + delta));
      setTerminalHeight(nextHeight);
    };

    const handlePointerUp = () => {
      if (!terminalResizeStateRef.current.active) {
        return;
      }

      terminalResizeStateRef.current.active = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    window.addEventListener('mousemove', handlePointerMove);
    window.addEventListener('mouseup', handlePointerUp);

    return () => {
      window.removeEventListener('mousemove', handlePointerMove);
      window.removeEventListener('mouseup', handlePointerUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, []);

  const applyFiles = useCallback((nextFiles) => {
    filesRef.current = nextFiles;
    setFiles(nextFiles);
  }, []);

  const applyEntry = useCallback((nextEntry) => {
    entryRef.current = nextEntry;
    setEntry(nextEntry);
  }, []);

  const applyRoomCode = useCallback((nextCode = {}) => {
    const next = projectFromRoomCode(nextCode, language, config.codeKey, config.defaultCode);
    const nextInput = nextCode[config.inputKey] || config.defaultInput;

    applyFiles(next.files);
    applyEntry(next.entry);
    setActivePath((current) => (
      current && next.files[current] !== undefined && !isFolderKey(current)
        ? current
        : defaultOpenFile(language, next.files, next.entry)
    ));

    codeRef.current[config.inputKey] = nextInput;
    latestCodeRef.current = { [config.inputKey]: nextInput };
    setProgramInput(nextInput);
  }, [applyEntry, applyFiles, config.codeKey, config.defaultCode, config.defaultInput, config.inputKey, language]);

  // Keep an open file selected, and a valid entry, as files come and go.
  useEffect(() => {
    filesRef.current = files;
    if (!activePath || files[activePath] === undefined || isFolderKey(activePath)) {
      setActivePath(defaultOpenFile(language, files, entryRef.current));
    }
    const fixed = pickEntry(language, files, entryRef.current);
    if (fixed !== entryRef.current) {
      applyEntry(fixed);
    }
  }, [activePath, applyEntry, files, language]);

  useEffect(() => {
    openPathsRef.current = { current: activePath, previous: openPathsRef.current.current };
  }, [activePath]);

  // A new entry point: the prompt shows the file the next run starts from.
  useEffect(() => {
    setLastRunEntry(null);
  }, [entry]);

  useEffect(() => {
    localStorage.setItem(`${config.localInputKey}_${roomId}`, programInput);
    codeRef.current[config.inputKey] = programInput;
    latestCodeRef.current[config.inputKey] = programInput;
  }, [config.inputKey, config.localInputKey, programInput, roomId]);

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

        applyRoomCode(room.code || {});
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
  }, [applyRoomCode, roomId, roomLoadRetryKey]);

  useEffect(() => {
    const loadSnapshots = async () => {
      setIsSnapshotsLoading(true);
      try {
        const data = await getRoomSnapshots(roomId);
        setSnapshots(data.snapshots || []);
        setCurrentSnapshotId(data.headSnapshotId || null);
      } catch (error) {
        console.error(`Failed to load ${config.label} room snapshots`, error);
      } finally {
        setIsSnapshotsLoading(false);
      }
    };

    loadSnapshots();
  }, [config.label, roomId]);

  useEffect(() => {
    if (!roomLoadedRef.current || !unsavedRef.current) {
      return undefined;
    }

    const timeout = setTimeout(async () => {
      unsavedRef.current = false;
      try {
        await updateRoom(roomId, {
          lastOpenedAt: new Date().toISOString(),
          code: {
            ...projectToRoomCode(files, entry, config.codeKey),
            [config.inputKey]: programInput,
          },
        });
      } catch (error) {
        unsavedRef.current = true;
        console.error(`Failed to persist ${config.label} room`, error);
      }
    }, 900);

    return () => clearTimeout(timeout);
  }, [config.codeKey, config.inputKey, config.label, entry, files, programInput, roomId]);

  useEffect(() => {
    const flushRoomState = async () => {
      if (!roomLoadedRef.current || !unsavedRef.current) {
        return;
      }
      unsavedRef.current = false;

      try {
        await updateRoom(roomId, {
          lastOpenedAt: new Date().toISOString(),
          code: {
            ...projectToRoomCode(filesRef.current, entryRef.current, config.codeKey),
            [config.inputKey]: latestCodeRef.current[config.inputKey],
          },
        });
      } catch (error) {
        console.error(`Failed to flush ${config.label} room state on exit`, error);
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
  }, [config.codeKey, config.inputKey, config.label, roomId]);

  useEffect(() => {
    if (isRoomLoading || !roomLoadedRef.current) {
      return undefined;
    }

    let cancelled = false;

    const initSocket = async () => {
      try {
        socketRef.current = await initSocketJS();

        const handleErrors = (err) => {
          console.error('Socket connection error:', err);
          toast.error('Socket connection failed. Please try again.');
          navigate('/');
        };

        watchRoomConnection(socketRef.current, {
          notify: true,
          getJoinPayload: () => ({ roomId, username, role: userRoleRef.current, participantId: participantIdRef.current, userId: user?.id || null }),
          onFirstConnectFailed: handleErrors,
        });
        socketRef.current.on(ACTIONS.JOIN_ERROR, ({ message }) => {
          toast.error(message || 'Unable to join this room.');
          navigate('/home');
        });
        socketRef.current.on(ACTIONS.JOIN_PENDING, ({ pendingClients: incomingPendingClients }) => {
          setJoinStatus('pending');
          setPendingClients(incomingPendingClients || []);
        });
        socketRef.current.on(ACTIONS.JOIN_REQUEST, ({ pendingClients: incomingPendingClients }) => {
          setPendingClients(incomingPendingClients || []);
        });
        socketRef.current.on(ACTIONS.JOIN_APPROVED, () => {
          setJoinStatus('approved');
          setSocketsReady(true);
        });

        const joinPayload = {
          roomId,
          username,
          role: initialRoleRef.current,
          participantId: participantIdRef.current,
          userId: user?.id || null,
        };
        socketRef.current.emit(ACTIONS.JOIN, joinPayload);

        socketRef.current.on(ACTIONS.JOINED, ({ clients: joinedClients, pendingClients: incomingPendingClients, username: joinedUsername, socketId, participantId }) => {
          if (joinedUsername && joinedUsername !== username) {
            toast.success(`${joinedUsername} has joined the room!`);
          }

          setClients(joinedClients);
          setPendingClients(incomingPendingClients || []);

          if (joinedClients.some((client) => client.participantId === participantIdRef.current)) {
            setJoinStatus('approved');
            setSocketsReady(true);
          }

          if (!socketId || socketId === socketRef.current?.id) {
            return;
          }
          socketRef.current.emit(ACTIONS.SYNC_CODE, {
            code: serializeProjectFiles(filesRef.current),
            socketId,
            participantId,
            editorType: PROJECT_EDITOR_TYPE,
          });
          socketRef.current.emit(ACTIONS.SYNC_CODE, {
            code: entryRef.current,
            socketId,
            participantId,
            editorType: ENTRY_EDITOR_TYPE,
          });
          socketRef.current.emit(ACTIONS.SYNC_CODE, {
            code: codeRef.current[config.inputKey],
            socketId,
            participantId,
            editorType: config.inputKey,
          });
        });

        socketRef.current.on(ACTIONS.DISCONNECTED, ({ socketId, username: leftUsername, clients: updatedClients, pendingClients: incomingPendingClients }) => {
          toast.success(`${leftUsername} has left the room`);
          setPendingClients(incomingPendingClients || []);
          if (updatedClients) {
            setClients(updatedClients);
          } else {
            setClients((current) => current.filter((client) => client.socketId !== socketId));
          }
        });

        socketRef.current.on(ACTIONS.ROLE_CHANGED, ({ clients: updatedClients, pendingClients: incomingPendingClients, participantId, role, username: changedUsername }) => {
          setClients(updatedClients);
          setPendingClients(incomingPendingClients || []);

          if (participantId === participantIdRef.current) {
            setUserRole(role);
            toast.success(`You are now an ${role}.`);
            return;
          }

          toast.success(`${changedUsername} is now an ${role}.`);
        });

        const handleIncomingCode = (payload) => {
          const editorType = payload?.editorType || '';
          if (typeof payload?.code !== 'string') {
            return;
          }

          if (editorType === PROJECT_EDITOR_TYPE) {
            const incoming = parseProjectFiles(payload.code);
            if (incoming) {
              applyFiles(incoming);
            }
            return;
          }

          if (editorType === ENTRY_EDITOR_TYPE) {
            if (payload.code !== entryRef.current) {
              applyEntry(payload.code);
              if (payload.code) {
                toast(`${payload.code} is now the entry point.`, { icon: '▶' });
              }
            }
            return;
          }

          if (editorType.startsWith(FILE_EDITOR_PREFIX)) {
            const path = editorType.slice(FILE_EDITOR_PREFIX.length);
            if (filesRef.current[path] !== payload.code) {
              applyFiles({ ...filesRef.current, [path]: payload.code });
            }
            return;
          }

          // A page from before multi-file projects edits its single file.
          if (editorType === config.codeKey) {
            const target = entryRef.current || project.entry;
            if (filesRef.current[target] !== payload.code) {
              applyFiles({ ...filesRef.current, [target]: payload.code });
            }
            return;
          }

          if (editorType === config.inputKey) {
            codeRef.current[config.inputKey] = payload.code;
            setProgramInput(payload.code);
          }
        };

        socketRef.current.on(ACTIONS.SYNC_CODE, handleIncomingCode);
        socketRef.current.on(ACTIONS.CODE_CHANGE, handleIncomingCode);

        listenForPeerActivity(socketRef.current, {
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

        listenForAgentActivity(socketRef.current, {
          onOpenFile: setActivePath,
          fileExists: (path) => filesRef.current[path] !== undefined,
        });
        socketRef.current.on('code-output', ({ output: remoteOutput, username: remoteUsername, metadata }) => {
          const remoteText = remoteOutput || 'Execution finished with no output.';
          const ranEntry = metadata?.entry ? ` ${metadata.entry}` : ` ${config.label}`;
          setOutput(`${remoteUsername || 'A collaborator'} ran${ranEntry}:\n\n${remoteText}`);
          setRunMeta(metadata || null);
          setLastRunEntry(metadata?.entry || null);
        });
      } catch (error) {
        if (!cancelled) {
          console.error(`Failed to init ${config.label} room socket`, error);
          toast.error('Failed to connect to collaboration servers.');
          navigate('/');
        }
      }
    };

    initSocket();

    return () => {
      cancelled = true;
      setSocketsReady(false);
      setJoinStatus('connecting');
      socketRef.current?.disconnect();
      socketRef.current = null;
    };
  }, [applyEntry, applyFiles, config.codeKey, config.inputKey, config.label, isRoomLoading, navigate, project.entry, roomId, user?.id, username]);

  const isLeader = clients.some((client) => client.participantId === participantIdRef.current && client.isLeader);

  // ---------- tests ----------
  const getLiveFiles = useCallback(() => filesRef.current, []);
  const getLiveEntry = useCallback(() => entryRef.current, []);
  // The leader applying an AI fix: one file changes, sent to the room like any edit.
  const applyTestFix = useCallback((path, content) => {
    unsavedRef.current = true;
    const next = { ...filesRef.current, [path]: content };
    applyFiles(next);
    socketRef.current?.emit(ACTIONS.CODE_CHANGE, {
      roomId,
      code: serializeProjectFiles(next),
      editorType: PROJECT_EDITOR_TYPE,
      changed: [path],
    });
  }, [applyFiles, roomId]);
  const roomTests = useRoomTests({
    roomId,
    language,
    socketRef,
    socketsReady,
    participantId: participantIdRef.current,
    getFiles: getLiveFiles,
    getEntry: getLiveEntry,
    legacyKey: config.codeKey,
    applyFile: applyTestFix,
  });

  const handleRoleChange = (targetParticipantId, nextRole) => {
    if (!socketRef.current || !isLeader) {
      return;
    }

    socketRef.current.emit(ACTIONS.UPDATE_ROLE, {
      roomId,
      participantId: targetParticipantId,
      role: nextRole,
    });
  };

  const admitParticipant = (targetParticipantId) => {
    if (!socketRef.current || !isLeader) {
      return;
    }

    socketRef.current.emit(ACTIONS.ADMIT_PARTICIPANT, {
      roomId,
      participantId: targetParticipantId,
    });
  };

  const runCode = async () => {
    if (isSpectator) {
      toast.error('Spectators can watch runs, but cannot execute code.');
      return;
    }

    const runEntry = entryRef.current;
    if (!runEntry) {
      setRunMeta(null);
      setOutput(language === 'python'
        ? 'Add a .py file to run.'
        : `Add a ${language === 'c' ? '.c' : '.cpp'} file with a main() function to run.`);
      return;
    }
    if (!filesRef.current[runEntry]?.trim()) {
      setRunMeta(null);
      setOutput(`${runEntry} is empty.`);
      return;
    }

    setIsRunning(true);
    setRunMeta(null);
    setOutput(`Running ${runEntry}...`);

    try {
      const result = await executeCode({
        language,
        compiler: config.compiler,
        files: filesRef.current,
        entry: runEntry,
        input: programInput,
      });

      const formatted = buildTerminalTranscript(result, programInput);
      const metadata = {
        status: result.status || 'unknown',
        exitCode: result.exitCode,
        time: result.time || '',
        total: result.total || '',
        memory: result.memory || '',
        input: programInput,
        entry: result.entry || runEntry,
      };

      setOutput(formatted);
      setLastRunEntry(metadata.entry);
      setRunMeta(metadata);

      socketRef.current?.emit('code-output', {
        roomId,
        username,
        output: formatted,
        metadata,
      });
    } catch (error) {
      const message = error.response?.data?.message || `Unable to run ${config.label} code right now.`;
      const details = error.response?.data?.details;
      const formattedError = details
        ? `${message}\n\n${typeof details === 'string' ? details : JSON.stringify(details, null, 2)}`
        : message;

      setOutput(formattedError);
      setRunMeta({ status: 'error' });
      toast.error(message);
    } finally {
      setIsRunning(false);
    }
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
      const data = await createRoomSnapshot(roomId, {
        message: nextMessage,
        authorName: username,
        code: {
          ...projectToRoomCode(filesRef.current, entryRef.current, config.codeKey),
          [config.inputKey]: latestCodeRef.current[config.inputKey],
        },
      });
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
      const nextCode = data.room.code || snapshot.code || {};
      applyRoomCode(nextCode);
      setCurrentSnapshotId(snapshot.snapshotId);

      socketRef.current?.emit(ACTIONS.CODE_CHANGE, {
        roomId,
        code: serializeProjectFiles(filesRef.current),
        editorType: PROJECT_EDITOR_TYPE,
      });
      socketRef.current?.emit(ACTIONS.CODE_CHANGE, {
        roomId,
        code: entryRef.current,
        editorType: ENTRY_EDITOR_TYPE,
      });
      socketRef.current?.emit(ACTIONS.CODE_CHANGE, {
        roomId,
        code: nextCode[config.inputKey] || '',
        editorType: config.inputKey,
      });

      toast.success(`Checked out "${snapshot.message}".`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to checkout snapshot.');
    } finally {
      setIsCheckingOutSnapshot(false);
    }
  };

  // ---------- files ----------
  const broadcastProject = (nextFiles, changed) => {
    socketRef.current?.emit(ACTIONS.CODE_CHANGE, {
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
    applyFiles(nextFiles);
    broadcastProject(nextFiles, changed);
  };

  const tellPeers = (activity) => emitPeerActivity(socketRef.current, roomId, activity);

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

  const chooseEntry = (path) => {
    if (isSpectator || !path || path === entryRef.current) {
      return;
    }
    markLocalChange();
    applyEntry(path);
    socketRef.current?.emit(ACTIONS.CODE_CHANGE, { roomId, code: path, editorType: ENTRY_EDITOR_TYPE });
    toast.success(`${path} is now the entry point.`);
  };

  const updateActiveFile = (path, content, { remote = false } = {}) => {
    if (filesRef.current[path] === content) {
      return;
    }
    // The person who typed it saves it.
    if (!remote) markLocalChange();
    applyFiles({ ...filesRef.current, [path]: content });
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

  const createStarterTest = () => {
    const starter = starterTestFile(language, filesRef.current, entryRef.current);
    if (pathExists(filesRef.current, starter.path)) {
      setActivePath(starter.path);
      return;
    }
    const next = { ...filesRef.current, [starter.path]: starter.content };
    delete next[`${getParentPath(starter.path)}/`];
    commitProjectChange(next);
    tellPeers({ action: 'created', kind: 'file', path: starter.path });
    setActivePath(starter.path);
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

    // The entry point follows its file (or the folder it is in).
    const currentEntry = entryRef.current;
    let movedEntry = null;
    if (currentEntry === fromPath) movedEntry = toPath;
    else if (currentEntry?.startsWith(`${fromPath}/`)) movedEntry = `${toPath}/${currentEntry.slice(fromPath.length + 1)}`;

    commitProjectChange(next);
    if (movedEntry && canRunFile(language, movedEntry)) {
      applyEntry(movedEntry);
      socketRef.current?.emit(ACTIONS.CODE_CHANGE, { roomId, code: movedEntry, editorType: ENTRY_EDITOR_TYPE });
    }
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

  const importProject = async (fileList) => {
    if (isSpectator) {
      toast.error('Spectators cannot import projects.');
      return;
    }

    setIsImporting(true);
    const loadingToast = toast.loading('Reading project files...');

    try {
      const result = await readFileListProject(fileList);
      toast.dismiss(loadingToast);

      if (!hasProjectFiles(result.files)) {
        toast.error('No source files found. Build output, virtual environments and .env files are skipped.');
        return;
      }

      const fileCount = Object.keys(result.files).length;
      // eslint-disable-next-line no-alert
      if (hasProjectFiles(filesRef.current) && !window.confirm(`Replace the current project with ${fileCount} imported files?`)) {
        return;
      }

      const nextEntry = pickEntry(language, result.files, '');
      commitProjectChange(result.files);
      if (nextEntry) {
        applyEntry(nextEntry);
        socketRef.current?.emit(ACTIONS.CODE_CHANGE, { roomId, code: nextEntry, editorType: ENTRY_EDITOR_TYPE });
      } else {
        toast(`No ${language === 'python' ? '.py' : 'source'} file to run was found.`, { icon: '⚠️' });
      }
      tellPeers({ action: 'imported', path: `${fileCount} files` });
      setActivePath(defaultOpenFile(language, result.files, nextEntry));
      toast.success(describeImport(result), { duration: 6000 });
    } catch (error) {
      toast.dismiss(loadingToast);
      console.error('Project import failed', error);
      toast.error('Could not read that folder.');
    } finally {
      setIsImporting(false);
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
    localStorage.removeItem(`${config.localCodeKey}_${roomId}`);
    localStorage.removeItem(`${config.localInputKey}_${roomId}`);
    navigate('/');
  };

  const copySpectatorInvite = async () => {
    try {
      const link = `${window.location.origin}${getRoomRoute(config.routeLanguage, roomId)}?role=spectator`;
      await navigator.clipboard.writeText(link);
      toast.success('Spectator invite copied!');
    } catch {
      toast.error('Failed to copy invite');
    }
  };

  const handleInputChange = (event) => {
    const nextInput = event.target.value;
    markLocalChange();
    setProgramInput(nextInput);

    if (!isSpectator && socketRef.current) {
      socketRef.current.emit(ACTIONS.CODE_CHANGE, {
        roomId,
        code: nextInput,
        editorType: config.inputKey,
      });
    }
  };

  const buildTerminalTranscript = (result, stdinValue) => {
    const base = formatExecutionResult(result);
    const [header, ...bodyParts] = base.split('\n\n');
    const body = bodyParts.join('\n\n');
    const decoratedBody = injectInputsIntoOutput(body, stdinValue);
    return `${header}\n\n${decoratedBody}`;
  };

  const startTerminalResize = (event) => {
    if (isTerminalCollapsed) {
      return;
    }

    terminalResizeStateRef.current = {
      active: true,
      startY: event.clientY,
      startHeight: terminalHeight,
    };
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';
  };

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

  if (isRoomLoading || roomLoadError) {
    return (
      <RoomCodeLoader
        title={`Opening ${config.roomTitle}`}
        subtitle="Restoring the saved workspace before live collaboration starts."
        status="Loading saved room state"
        error={roomLoadError}
        onRetry={() => setRoomLoadRetryKey((current) => current + 1)}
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
        roomLabel={`${config.label} room`}
        onCancel={leaveRoom}
      />
    );
  }

  const activeContent = activePath ? files[activePath] : undefined;
  const activeIsAsset = isDataUrl(activeContent);
  const entryOptions = runnableFiles(language, files, entry);

  return (
    <div className={`mainWrape ${isCollapsed ? 'collapsed' : ''} ${interviewMode.isInterview ? 'has-interview' : ''} ${interviewMode.isInterview && !interviewMode.isInterviewer ? 'interview-candidate' : ''}`}>
      <EditorSidebar
        roomLabel={`${config.label} room`}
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
            onImportFileList={importProject}
            onEditingChange={handleTreeEditing}
            entryPath={entry}
            canBeEntry={(path) => canRunFile(language, path, files[path])}
            onSetEntry={chooseEntry}
            importLabel={`Import a ${config.label} project folder`}
            hint={(
              <>
                The <strong>entry</strong> file runs; the others are {language === 'python' ? 'importable modules and data files' : 'compiled in with it'}.
                Use ▶ on a file to run it instead.
              </>
            )}
          />
        )}
        isCollapsed={isCollapsed}
        onToggleCollapsed={() => setIsCollapsed((current) => !current)}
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

      <div className="workspacePane compiledWorkspacePane">
        <EditorTopbar
          roomId={roomId}
          eyebrow={`${config.label} room`}
          onOpenHistory={() => setIsHistoryOpen(true)}
          onOpenInvite={openInviteModal}
          clients={clients}
          socketRef={socketRef}
          selfUsername={username}
          extraActions={interviewMode.hidesAI ? null : <RoomAgentPanel roomId={roomId} socketRef={socketRef} username={username} />}
        />

        <LiveMousePointers socketRef={socketRef} roomId={roomId} username={username}>
        <div className="editorWrap compiledEditorWrap">
          <div className="compiledEditorMain">
            <div className="editorholder">
              <div className="editorContainer editorContainer--fill">
                <div className="editorHeader">
                  <span className="editorHeaderTitle">
                    <Code2 size={14} color={config.color} />
                    <span className="projectEditorPath">{activePath || 'No file open'}</span>
                    {activePath && activePath === entry ? (
                      <span className="projectTreeEntryBadge" title="This file runs"><Play size={10} /> entry</span>
                    ) : null}
                  </span>
                  {activePath && activePath !== entry && canRunFile(language, activePath, activeContent) && !isSpectator ? (
                    <button type="button" className="compiledMakeEntryBtn" onClick={() => chooseEntry(activePath)}>
                      <Play size={12} /> Run from this file
                    </button>
                  ) : null}
                </div>
                {socketsReady && activePath && activeContent !== undefined && (activeIsAsset ? (
                  <div className="projectAssetPreview">
                    <img src={activeContent} alt={activePath} />
                  </div>
                ) : (
                  <CollaborativeCodeEditor
                    key={activePath}
                    socketRef={socketRef}
                    roomId={roomId}
                    username={username}
                    value={activeContent}
                    readOnly={isSpectator}
                    onCodeChange={(code, info) => updateActiveFile(activePath, code, info)}
                    editorType={`${FILE_EDITOR_PREFIX}${activePath}`}
                    mode={languageForPath(activePath)}
                    enableCloseTags={false}
                  />
                ))}
              </div>
            </div>

            <div
              className={`pythonTerminalDock ${isTerminalCollapsed ? 'collapsed' : ''}`}
              style={isTerminalCollapsed ? undefined : { height: `${terminalHeight}px` }}
            >
              <button
                type="button"
                className="pythonTerminalResizeHandle"
                onMouseDown={startTerminalResize}
                aria-label="Resize terminal"
              />

              <div className="pythonTerminalTabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={terminalTab === 'terminal'}
                  className={`pythonTerminalTab ${terminalTab === 'terminal' ? 'active' : ''}`}
                  onClick={() => setTerminalTab('terminal')}
                >
                  TERMINAL
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={terminalTab === 'tests'}
                  className={`pythonTerminalTab ${terminalTab === 'tests' ? 'active' : ''}`}
                  onClick={() => { setTerminalTab('tests'); setIsTerminalCollapsed(false); }}
                >
                  TESTS
                  {roomTests.last?.total ? (
                    <span className={`pythonTerminalTabBadge ${roomTests.last.failed ? 'fail' : 'pass'}`}>
                      {roomTests.last.failed ? roomTests.last.failed : roomTests.last.passed}
                    </span>
                  ) : null}
                </button>
              </div>

              {terminalTab === 'tests' ? (
                !isTerminalCollapsed ? (
                  <TestsPanel
                    language={language}
                    files={files}
                    tests={roomTests}
                    isSpectator={isSpectator}
                    isLeader={isLeader}
                    onCreateStarter={createStarterTest}
                  />
                ) : null
              ) : (
              <>

              <h3 className="pythonTerminalHeader">
                <div className="pythonTerminalTitle">
                  <TerminalSquare size={18} /> {config.label.toLowerCase()} session
                </div>
                <div className="pythonTerminalHeaderActions">
                  <label className="compiledEntryPicker" title="The file that runs">
                    <span>Entry</span>
                    <select
                      value={entry}
                      onChange={(event) => chooseEntry(event.target.value)}
                      disabled={isSpectator || !entryOptions.length}
                    >
                      {entryOptions.length ? entryOptions.map((path) => (
                        <option key={path} value={path}>{path}</option>
                      )) : <option value="">No runnable file</option>}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="pythonTerminalCollapseBtn"
                    onClick={() => setIsTerminalCollapsed((current) => !current)}
                  >
                    {isTerminalCollapsed ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </button>
                  <button
                    className="btn-primary runBtn"
                    onClick={runCode}
                    disabled={isRunning || isSpectator}
                  >
                    <Play size={14} /> {isSpectator ? 'Read Only' : isRunning ? 'Running...' : 'Run'}
                  </button>
                </div>
              </h3>

              {!isTerminalCollapsed ? (
                <>
                  <div className="pythonTerminalMeta">
                    <div className="pythonTerminalDots" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </div>
                    <div className="pythonTerminalMetaText">
                      <span>Compiler: `{config.compiler}`</span>
                      <span>Status: {runMeta?.status || 'idle'}</span>
                      <span>Exit: {typeof runMeta?.exitCode !== 'undefined' ? runMeta.exitCode : '-'}</span>
                      <span>Time: {runMeta?.time || '-'}</span>
                      <span>Memory: {runMeta?.memory || '-'}</span>
                    </div>
                  </div>

                  <div className="pythonTerminalOutput">
                    <div className="pythonTerminalPrompt">{config.prompt(lastRunEntry || entry || project.entry)}</div>
                    <div className="pythonTerminalContent">
                      {output}
                    </div>
                    <div className="pythonTerminalComposer">
                      <span className="pythonTerminalComposerPrompt">{'>'}</span>
                      <textarea
                        id={`${config.routeLanguage}-room-input`}
                        className="pythonTerminalInput"
                        value={programInput}
                        onChange={handleInputChange}
                        placeholder="Type stdin here, one value per line."
                        readOnly={isSpectator}
                        rows={3}
                        spellCheck={false}
                      />
                    </div>
                  </div>
                </>
              ) : null}
              </>
              )}
            </div>
          </div>
        </div>
        </LiveMousePointers>
      </div>

      {interviewMode.isInterview ? (
        <InterviewPanel roomId={roomId} interview={interviewMode} socketRef={socketRef} clients={clients} onOpenChat={() => setIsChatOpen(true)} hasUnreadChat={hasUnreadChatMessage} language={language} />
      ) : null}

      {isInviteModalOpen ? <div className="dashboardModalBackdrop" onClick={() => setIsInviteModalOpen(false)} /> : null}
      {isInviteModalOpen ? (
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
              <UserPlusIcon size={16} /> {isInviteSending ? 'Sending Invite...' : 'Send Invite'}
            </button>
          </form>
        </div>
      ) : null}

      {isHistoryOpen ? <div className="historyDrawerBackdrop" onClick={() => setIsHistoryOpen(false)} /> : null}
      {isHistoryOpen ? (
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
            <button type="button" className="btn-primary snapshotSaveBtn" onClick={saveSnapshot} disabled={isSpectator || isSnapshotSaving}>
              <Save size={16} /> {isSnapshotSaving ? 'Saving...' : 'Save Snapshot'}
            </button>
          </div>

          <div className="historyTimeline">
            {isSnapshotsLoading ? (
              <div className="snapshotEmptyState">Loading history...</div>
            ) : snapshots.length ? snapshots.map((snapshot, index) => (
              <div key={snapshot.snapshotId} className="historyTimelineItem">
                <button type="button" className={`historyTimelineDot ${currentSnapshotId === snapshot.snapshotId ? 'active' : ''}`} onClick={() => checkoutSnapshot(snapshot)}>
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
                  <button type="button" className="snapshotCheckoutBtn" onClick={() => checkoutSnapshot(snapshot)} disabled={isCheckingOutSnapshot}>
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
      ) : null}

      {socketsReady ? (
        <Chat
          socketRef={socketRef}
          roomId={roomId}
          username={username}
          isOpen={isChatOpen}
          onClose={() => setIsChatOpen(false)}
          onUnreadMessage={setHasUnreadChatMessage}
        />
      ) : null}
    </div>
  );
};

export default CompiledRoomPage;
