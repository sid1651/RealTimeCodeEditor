export const AI_PROPOSAL_STATUS = Object.freeze({
  GENERATING: 'generating',
  READY: 'ready',
  APPROVED: 'approved',
  APPLIED: 'applied',
  REJECTED: 'rejected',
  CONFLICT: 'conflict',
  NEEDS_REBASE: 'needs-rebase',
});

export const AI_REQUEST_STATUS = Object.freeze({
  QUEUED: 'queued',
  GENERATING: 'generating',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

export const createAIPermissions = ({ isLeader = false, isSpectator = false } = {}) => ({
  canViewAI: true,
  canAskAI: isLeader || !isSpectator,
  canSubmitProposal: isLeader || !isSpectator,
  canReviewProposal: isLeader || !isSpectator,
  canMergeProposal: isLeader,
});

export const createAIContext = ({
  language = '',
  activeEditor = '',
  activeEditorKey = '',
  codeVersion = 0,
  files = {},
  editorFocus,
  runtimeOutput = '',
} = {}) => ({
  language,
  activeEditor,
  activeEditorKey,
  codeVersion,
  files,
  editorFocus,
  runtimeOutput,
});

export const createAIProposal = ({
  id,
  requestedBy,
  summary,
  targetEditor,
  baseVersion = 0,
  status = AI_PROPOSAL_STATUS.GENERATING,
} = {}) => ({
  id,
  requestedBy,
  summary,
  targetEditor,
  baseVersion,
  status,
  createdAt: new Date().toISOString(),
});
