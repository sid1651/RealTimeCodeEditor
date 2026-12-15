import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import toast from 'react-hot-toast';
import ACTIONS from '../Actions';
import { getApiBaseUrl } from '../utils/api';
import { getStoredToken } from '../utils/auth';
import { buildRelevantAIContext } from '../utils/aiContextRetrieval';

const createId = (prefix) => (
  typeof window !== 'undefined' && window.crypto?.randomUUID
    ? `${prefix}-${window.crypto.randomUUID()}`
    : `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`
);

const mergeById = (left = [], right = []) => {
  const merged = new Map();
  [...left, ...right].forEach((item) => {
    if (item?.id) merged.set(item.id, { ...merged.get(item.id), ...item });
  });
  return [...merged.values()];
};

const compactMessagesForAI = (messages = []) => messages.slice(-10).map((message) => {
  const parts = (message.parts || []).flatMap((part) => {
    if (part?.type === 'text' && part.text) return [{ type: 'text', text: part.text }];
    if (part?.type === 'tool-proposeCodeChange' && part.output) {
      return [{
        type: 'text',
        text: `[Code proposal: ${part.output.summary || 'change'} for ${part.output.targetEditor || 'editor'}]`,
      }];
    }
    return [];
  });
  return { id: message.id, role: message.role, parts };
}).filter((message) => message.parts.length);

const getProposalParts = (messages) => messages.flatMap((message) => (
  (message.parts || []).flatMap((part) => {
    if (part.type !== 'tool-proposeCodeChange' || part.state !== 'output-available' || !part.output) return [];
    return [{ ...part.output, toolCallId: part.toolCallId }];
  })
));

const prepareMessagesForSync = (messages, activeRequest, currentUserName) => messages.map((message, index) => ({
  ...message,
  metadata: {
    ...message.metadata,
    requestId: message.metadata?.requestId || activeRequest?.id || '',
    createdAt: message.metadata?.createdAt || activeRequest?.createdAt || new Date(Date.now() + index).toISOString(),
    authorName: message.metadata?.authorName || (message.role === 'user' ? currentUserName : 'Kódikos AI'),
  },
}));

const useRoomAIChat = ({
  roomId,
  context,
  participantId,
  currentUserName,
  socketRef,
  isSocketReady,
  onPanelOpenChange,
  onCodeApplied,
  fallbackPermissions,
}) => {
  const contextRef = useRef(context);
  const sharedMessagesRef = useRef([]);
  const activeRequestRef = useRef(null);
  const previousStatusRef = useRef('ready');
  const syncTimerRef = useRef(null);
  const onCodeAppliedRef = useRef(onCodeApplied);
  const codeVersionRef = useRef(0);
  const [sharedMessages, setSharedMessages] = useState([]);
  const [sharedProposals, setSharedProposals] = useState([]);
  const [requests, setRequests] = useState([]);
  const [history, setHistory] = useState([]);
  const [roomPermissions, setRoomPermissions] = useState({});
  const [codeVersion, setCodeVersion] = useState(0);

  useEffect(() => {
    contextRef.current = context;
  }, [context]);

  useEffect(() => {
    onCodeAppliedRef.current = onCodeApplied;
  }, [onCodeApplied]);

  useEffect(() => {
    sharedMessagesRef.current = sharedMessages;
  }, [sharedMessages]);

  const transport = useMemo(() => new DefaultChatTransport({
    api: '/api/ai/chat',
    fetch: (input, init) => {
      const requestUrl = new URL(typeof input === 'string' ? input : input.url, window.location.origin);
      return window.fetch(`${getApiBaseUrl()}${requestUrl.pathname}${requestUrl.search}`, init);
    },
    headers: () => {
      const token = getStoredToken();
      return token ? { Authorization: `Bearer ${token}` } : {};
    },
    prepareSendMessagesRequest: ({ messages }) => {
      const completeMessages = mergeById(sharedMessagesRef.current, messages).slice(-16);
      return { body: {
        roomId,
        participantId,
        messages: compactMessagesForAI(completeMessages),
        context: buildRelevantAIContext(
          { ...contextRef.current, codeVersion: codeVersionRef.current },
          completeMessages
        ),
      } };
    },
  }), [participantId, roomId]);

  const chat = useChat({
    id: `room-ai-${roomId}-${participantId}`,
    transport,
  });

  const localProposals = useMemo(() => getProposalParts(chat.messages), [chat.messages]);
  const proposals = useMemo(() => mergeById(localProposals, sharedProposals).map((proposal) => ({
    ...proposal,
    status: proposal.status || 'ready',
    preview: {
      additions: proposal.additions || 0,
      deletions: proposal.deletions || 0,
      originalSnippet: proposal.originalCode || proposal.preview?.originalSnippet || '',
      proposedSnippet: proposal.proposedCode || proposal.preview?.proposedSnippet || '',
    },
  })), [localProposals, sharedProposals]);
  const messages = useMemo(() => mergeById(sharedMessages, chat.messages), [chat.messages, sharedMessages]);

  useEffect(() => {
    if (!isSocketReady || !socketRef?.current) return undefined;
    const socket = socketRef.current;

    const handleAIState = (state = {}) => {
      setSharedMessages(state.messages || []);
      setSharedProposals(state.proposals || []);
      setRequests(state.requests || []);
      setHistory(state.history || []);
      setRoomPermissions(state.permissions || {});
      if (Number.isFinite(Number(state.codeVersion))) {
        const nextVersion = Number(state.codeVersion);
        codeVersionRef.current = nextVersion;
        setCodeVersion(nextVersion);
      }
      if (typeof state.isPanelOpen === 'boolean') {
        onPanelOpenChange?.(state.isPanelOpen);
      }
    };

    const handleCodeApplied = (payload = {}) => {
      if (Number.isFinite(Number(payload.codeVersion))) {
        const nextVersion = Number(payload.codeVersion);
        codeVersionRef.current = nextVersion;
        setCodeVersion(nextVersion);
      }
      onCodeAppliedRef.current?.(payload);
    };

    const handleActionResult = ({ ok, message } = {}) => {
      if (!message) return;
      if (ok) toast.success(message);
      else toast.error(message);
    };

    socket.on(ACTIONS.AI_STATE_SYNC, handleAIState);
    socket.on(ACTIONS.AI_CODE_APPLIED, handleCodeApplied);
    socket.on(ACTIONS.AI_ACTION_RESULT, handleActionResult);
    socket.emit(ACTIONS.AI_STATE_REQUEST, { roomId });

    return () => {
      socket.off(ACTIONS.AI_STATE_SYNC, handleAIState);
      socket.off(ACTIONS.AI_CODE_APPLIED, handleCodeApplied);
      socket.off(ACTIONS.AI_ACTION_RESULT, handleActionResult);
    };
  }, [isSocketReady, onPanelOpenChange, roomId, socketRef]);

  useEffect(() => {
    if (!isSocketReady || !socketRef?.current || !chat.messages.length) return undefined;

    clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      socketRef.current?.emit(ACTIONS.AI_CONVERSATION_UPDATED, {
        roomId,
        messages: prepareMessagesForSync(chat.messages, activeRequestRef.current, currentUserName),
        proposals: localProposals,
      });
    }, 90);

    return () => clearTimeout(syncTimerRef.current);
  }, [chat.messages, currentUserName, isSocketReady, localProposals, roomId, socketRef]);

  useEffect(() => {
    const previousStatus = previousStatusRef.current;
    previousStatusRef.current = chat.status;
    const request = activeRequestRef.current;

    if (!request || !isSocketReady || !socketRef?.current) return;

    if (chat.status === 'streaming' && previousStatus !== 'streaming') {
      socketRef.current.emit(ACTIONS.AI_REQUEST_UPDATED, {
        roomId,
        request: { ...request, status: 'generating' },
      });
    }

    if (chat.status === 'ready' && ['submitted', 'streaming'].includes(previousStatus)) {
      socketRef.current.emit(ACTIONS.AI_REQUEST_UPDATED, {
        roomId,
        request: { ...request, status: 'completed' },
      });
      activeRequestRef.current = null;
    }

    if (chat.status === 'error') {
      socketRef.current.emit(ACTIONS.AI_REQUEST_UPDATED, {
        roomId,
        request: { ...request, status: 'failed' },
      });
      activeRequestRef.current = null;
    }
  }, [chat.status, isSocketReady, roomId, socketRef]);

  const submitPrompt = useCallback((text) => {
    const request = {
      id: createId('request'),
      createdAt: new Date().toISOString(),
      status: 'queued',
    };
    activeRequestRef.current = request;
    chat.clearError();
    socketRef?.current?.emit(ACTIONS.AI_REQUEST_UPDATED, { roomId, request });
    return chat.sendMessage({
      text,
      metadata: {
        requestId: request.id,
        createdAt: request.createdAt,
        authorName: currentUserName,
      },
    });
  }, [chat, currentUserName, roomId, socketRef]);

  const setPanelOpen = useCallback((nextOpen) => {
    onPanelOpenChange?.(nextOpen);
    socketRef?.current?.emit(ACTIONS.AI_PANEL_TOGGLED, { roomId, isOpen: nextOpen });
  }, [onPanelOpenChange, roomId, socketRef]);

  const updateProposalStatus = useCallback((proposalId, status) => {
    socketRef?.current?.emit(ACTIONS.AI_PROPOSAL_UPDATED, { roomId, proposalId, status });
  }, [roomId, socketRef]);

  const updateParticipantPermissions = useCallback((targetParticipantId, permissions) => {
    socketRef?.current?.emit(ACTIONS.AI_PERMISSION_CHANGED, {
      roomId,
      participantId: targetParticipantId,
      permissions,
    });
  }, [roomId, socketRef]);

  const transferLeadership = useCallback((targetParticipantId) => {
    socketRef?.current?.emit(ACTIONS.AI_LEADER_TRANSFERRED, {
      roomId,
      participantId: targetParticipantId,
    });
  }, [roomId, socketRef]);

  const regenerateProposal = useCallback((proposalId) => {
    const proposal = proposals.find((item) => item.id === proposalId);
    if (!proposal) return undefined;
    return submitPrompt(
      `Regenerate the proposal "${proposal.summary}" for the ${proposal.targetEditor} editor using the latest room code. Return a fresh complete replacement proposal.`
    );
  }, [proposals, submitPrompt]);

  const revertChange = useCallback((changeId) => {
    socketRef?.current?.emit(ACTIONS.AI_CHANGE_REVERT_REQUESTED, { roomId, changeId });
  }, [roomId, socketRef]);

  const effectivePermissions = fallbackPermissions?.canMergeProposal
    ? fallbackPermissions
    : { ...fallbackPermissions, ...(roomPermissions[participantId] || {}) };

  return {
    messages,
    proposals,
    requests,
    history,
    codeVersion,
    permissionMap: roomPermissions,
    permissions: effectivePermissions,
    status: chat.status,
    error: chat.error,
    submitPrompt,
    setPanelOpen,
    stop: chat.stop,
    clearError: chat.clearError,
    approveProposal: (id) => updateProposalStatus(id, 'approved'),
    rejectProposal: (id) => updateProposalStatus(id, 'rejected'),
    withdrawProposal: (id) => updateProposalStatus(id, 'rejected'),
    rebaseProposal: regenerateProposal,
    revertChange,
    updateParticipantPermissions,
    transferLeadership,
  };
};

export default useRoomAIChat;
