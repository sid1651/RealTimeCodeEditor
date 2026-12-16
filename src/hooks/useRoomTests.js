import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import ACTIONS from '../Actions';
import { proposalTargetPath, requestAIFix, runReactTestsInBrowser } from '../utils/roomTests';

// Room tests over the room socket (server side: utils/roomTests.js).
// getFiles / getEntry read the live project; applyFile(path, content) changes
// one file through the page's normal live-edit path (the leader applying an
// AI proposal).
const useRoomTests = ({
  roomId,
  language,
  socketRef,
  socketsReady,
  participantId,
  getFiles,
  getEntry = () => '',
  legacyKey,
  applyFile,
}) => {
  const [running, setRunning] = useState(null);
  const [last, setLast] = useState(null);
  const [proposals, setProposals] = useState([]);
  const [isFixing, setIsFixing] = useState(false);
  const fixAbortRef = useRef(null);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socketsReady || !socket) return undefined;

    const onState = (state = {}) => {
      setRunning(state.running || null);
      setLast(state.last || null);
      setProposals(state.proposals || []);
    };
    const onStarted = (run) => setRunning(run || null);
    const onResults = (result) => {
      setRunning(null);
      setLast(result || null);
    };
    const onProposals = (items) => setProposals(Array.isArray(items) ? items : []);
    const onError = ({ message } = {}) => {
      if (message) toast.error(message);
    };

    socket.on(ACTIONS.TESTS_STATE, onState);
    socket.on(ACTIONS.TESTS_RUN_STARTED, onStarted);
    socket.on(ACTIONS.TESTS_RESULTS, onResults);
    socket.on(ACTIONS.TESTS_PROPOSALS, onProposals);
    socket.on(ACTIONS.TESTS_ERROR, onError);
    socket.emit(ACTIONS.TESTS_STATE_REQUEST, { roomId });

    return () => {
      socket.off(ACTIONS.TESTS_STATE, onState);
      socket.off(ACTIONS.TESTS_RUN_STARTED, onStarted);
      socket.off(ACTIONS.TESTS_RESULTS, onResults);
      socket.off(ACTIONS.TESTS_PROPOSALS, onProposals);
      socket.off(ACTIONS.TESTS_ERROR, onError);
    };
  }, [roomId, socketRef, socketsReady]);

  useEffect(() => () => fixAbortRef.current?.abort(), []);

  const runTests = useCallback(() => {
    const socket = socketRef.current;
    if (!socket) return;
    const files = getFiles();
    socket.emit(ACTIONS.TESTS_RUN, {
      roomId,
      language,
      files: language === 'react' ? undefined : files,
      entry: getEntry(),
    }, async (ack = {}) => {
      if (!ack.ok || !ack.inBrowser) return;
      const result = await runReactTestsInBrowser(files, { runId: ack.runId });
      socketRef.current?.emit(ACTIONS.TESTS_REPORT, { roomId, runId: ack.runId, result });
    });
  }, [getEntry, getFiles, language, roomId, socketRef]);

  const fixWithAI = useCallback(async () => {
    if (!last || isFixing) return;
    const controller = new AbortController();
    fixAbortRef.current = controller;
    setIsFixing(true);
    const pending = toast.loading('Asking the room AI for a fix...');
    try {
      const files = getFiles();
      const entry = getEntry();
      const { proposal, explanation } = await requestAIFix({
        roomId, participantId, language, files, entry, run: last, signal: controller.signal,
      });
      const targetPath = proposalTargetPath(proposal, files, { entry, legacyKey });
      socketRef.current?.emit(ACTIONS.TESTS_FIX_PROPOSED, {
        roomId,
        proposal: { ...proposal, targetPath, runId: last.id, explanation },
      }, (ack = {}) => {
        if (ack.ok) toast.success('Proposal shared. The room leader can review and apply it.', { id: pending });
        else toast.error(ack.message || 'The proposal could not be shared.', { id: pending });
      });
    } catch (error) {
      if (error.name !== 'AbortError') toast.error(error.message || 'The AI request failed.', { id: pending });
      else toast.dismiss(pending);
    } finally {
      setIsFixing(false);
      fixAbortRef.current = null;
    }
  }, [getEntry, getFiles, isFixing, language, last, legacyKey, participantId, roomId, socketRef]);

  const decide = useCallback((proposalId, status) => {
    socketRef.current?.emit(ACTIONS.TESTS_FIX_STATUS, { roomId, proposalId, status }, (ack = {}) => {
      if (!ack.ok && ack.message) toast.error(ack.message);
    });
  }, [roomId, socketRef]);

  // Leader only (the server checks too). Applies the change if the file is
  // still what the AI saw; otherwise marks the proposal as a conflict.
  const applyProposal = useCallback((proposalId) => {
    const proposal = proposals.find((item) => item.id === proposalId);
    if (!proposal) return;
    const files = getFiles();
    const path = proposalTargetPath(proposal, files, { entry: getEntry(), legacyKey });
    if (!path) {
      toast.error(`${proposal.targetEditor} is not a file in this project.`);
      decide(proposalId, 'conflict');
      return;
    }
    if (files[path] !== proposal.originalCode) {
      toast.error(`${path} changed since the AI read it. Run the tests and ask again.`);
      decide(proposalId, 'conflict');
      return;
    }
    applyFile(path, proposal.proposedCode);
    decide(proposalId, 'applied');
    toast.success(`Applied the fix to ${path}.`);
  }, [applyFile, decide, getEntry, getFiles, legacyKey, proposals]);

  const rejectProposal = useCallback((proposalId) => decide(proposalId, 'rejected'), [decide]);

  return { running, last, proposals, isFixing, runTests, fixWithAI, applyProposal, rejectProposal };
};

export default useRoomTests;
