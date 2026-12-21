import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ConnectorActionCard from './ConnectorActionCard';
import {
  Bot,
  Braces,
  Check,
  ChevronRight,
  CircleDot,
  CodeXml,
  Eye,
  GitMerge,
  LockKeyhole,
  MessageSquareText,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Undo2,
  Users,
  Crown,
  X,
} from '../icons';
import MessageResponse from './ai-elements/MessageResponse';
import AIProposalDiffModal from './AIProposalDiffModal';

const QUICK_PROMPTS = ['Explain this code', 'Find possible bugs', 'Improve readability'];
const MIN_WIDTH = 320;
const MAX_WIDTH = 520;

const STATUS_LABELS = {
  ready: 'Ready for review',
  approved: 'Approved',
  applied: 'Applied',
  reverted: 'Reverted',
  rejected: 'Closed',
  conflict: 'Conflict',
  'needs-rebase': 'Needs rebase',
  generating: 'Generating',
};

const AIAssistantSidebar = ({
  isOpen,
  onClose,
  roomId,
  currentUserName = 'You',
  currentParticipantId,
  isLeader = false,
  permissions = {},
  permissionMap = {},
  context = {},
  participants = [],
  messages = [],
  proposals = [],
  requests = [],
  history = [],
  onSubmitPrompt,
  onApproveProposal,
  onRejectProposal,
  onWithdrawProposal,
  onRebaseProposal,
  onRevertChange,
  onUpdatePermissions,
  onTransferLeadership,
  status = 'ready',
  error,
  onStop,
  onClearError,
}) => {
  const sidebarRef = useRef(null);
  const [prompt, setPrompt] = useState('');
  const [activeTab, setActiveTab] = useState('chat');
  const [selectedProposalId, setSelectedProposalId] = useState(null);
  const [width, setWidth] = useState(370);
  const canAsk = Boolean(permissions.canAskAI);
  const canMerge = Boolean(permissions.canMergeProposal);
  const isGenerating = status === 'submitted' || status === 'streaming';
  const activeParticipants = useMemo(() => participants.slice(0, 4), [participants]);
  const openProposals = useMemo(
    () => proposals.filter((proposal) => !['rejected', 'applied'].includes(proposal.status)),
    [proposals]
  );
  const activeRequests = useMemo(
    () => requests.filter((request) => ['queued', 'generating'].includes(request.status)),
    [requests]
  );
  const selectedProposal = useMemo(
    () => proposals.find((proposal) => proposal.id === selectedProposalId) || null,
    [proposals, selectedProposalId]
  );

  useEffect(() => {
    sidebarRef.current?.parentElement?.style.setProperty('--ai-sidebar-width', `${width}px`);
  }, [width]);

  const resizeTo = useCallback((nextWidth) => {
    setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, nextWidth)));
  }, []);

  const startResize = (event) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;

    const handleMove = (moveEvent) => resizeTo(startWidth + moveEvent.clientX - startX);
    const stopResize = () => {
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', stopResize);
      document.body.classList.remove('aiSidebarResizing');
    };

    document.body.classList.add('aiSidebarResizing');
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', stopResize);
  };

  const handleResizeKeyDown = (event) => {
    if (event.key === 'ArrowLeft') resizeTo(width - 16);
    if (event.key === 'ArrowRight') resizeTo(width + 16);
  };

  if (!isOpen || !permissions.canViewAI) return null;

  const submitPrompt = (event) => {
    event.preventDefault();
    const nextPrompt = prompt.trim();
    if (!nextPrompt || !canAsk || !onSubmitPrompt || isGenerating) return;
    onSubmitPrompt(nextPrompt);
    setPrompt('');
  };

  return (
    <>
    <aside ref={sidebarRef} className="aiAssistantSidebar" aria-label="Room AI assistant">
      <div
        role="separator"
        tabIndex={0}
        className="aiAssistantResizeHandle"
        onMouseDown={startResize}
        onKeyDown={handleResizeKeyDown}
        aria-label="Resize AI assistant"
        aria-orientation="vertical"
      />

      <header className="aiAssistantHeader">
        <div className="aiAssistantTitleGroup">
          <span className="aiAssistantLogo"><Sparkles size={18} /></span>
          <div>
            <div className="aiAssistantTitleRow">
              <h2>Kódikos AI</h2>
              <span className="aiAssistantSharedPill"><CircleDot size={10} /> Shared</span>
            </div>
            <p>Room assistant · {roomId}</p>
          </div>
        </div>
        <button type="button" className="aiAssistantIconBtn" onClick={onClose} aria-label="Close AI assistant"><X size={18} /></button>
      </header>

      <div className="aiAssistantPreviewBanner">
        <CircleDot size={11} /> Live Groq assistant · proposals require review
      </div>

      <section className="aiAssistantContext" aria-label="Active editor context">
        <div className="aiAssistantSectionLabel"><span>Working context</span><Braces size={14} /></div>
        <div className="aiAssistantContextCard">
          <span className="aiAssistantContextIcon"><Braces size={16} /></span>
          <div>
            <strong>{context.activeEditor || context.language || 'Current editor'}</strong>
            <span>Version {context.codeVersion ?? 0} · shared room context</span>
          </div>
        </div>
      </section>

      <section className="aiAssistantPresence" aria-label="AI collaboration presence">
        <div className="aiAssistantAvatars">
          {activeParticipants.map((participant, index) => (
            <span className="aiAssistantAvatar" key={participant.participantId || participant.socketId || `${participant.username}-${index}`} title={participant.username}>
              {(participant.username || '?').slice(0, 1).toUpperCase()}
            </span>
          ))}
          {!activeParticipants.length ? <span className="aiAssistantAvatar">{currentUserName.slice(0, 1).toUpperCase()}</span> : null}
        </div>
        <span><Users size={13} /> {Math.max(participants.length, 1)} viewing AI</span>
        {activeRequests.length ? <span className="aiAssistantActiveRequests">{activeRequests.length} generating</span> : null}
        {isLeader ? <span className="aiAssistantLeaderPill"><GitMerge size={12} /> Merge leader</span> : null}
      </section>

      <nav className="aiAssistantTabs" aria-label="AI assistant views">
        <button type="button" className={activeTab === 'chat' ? 'active' : ''} onClick={() => setActiveTab('chat')}>
          <MessageSquareText size={14} /> Chat
        </button>
        <button type="button" className={activeTab === 'changes' ? 'active' : ''} onClick={() => setActiveTab('changes')}>
          <GitMerge size={14} /> Changes <span>{openProposals.length}</span>
        </button>
      </nav>

      <div className="aiAssistantFeed">
        {error ? (
          <div className="aiAssistantError" role="alert">
            <span>{error.message || 'The AI request failed.'}</span>
            <button type="button" onClick={onClearError}>Dismiss</button>
          </div>
        ) : null}
        {activeTab === 'chat' ? (
          <>
            {!messages.length ? (
              <div className="aiAssistantWelcome">
                <span className="aiAssistantWelcomeIcon"><Bot size={24} /></span>
                <p className="aiAssistantEyebrow">Collaborative coding assistant</p>
                <h3>Build, review, and merge together.</h3>
                <p>Ask about the active editor. Suggestions enter a shared review queue before they can touch room code.</p>
                <div className="aiAssistantQuickPrompts">
                  {QUICK_PROMPTS.map((item) => (
                    <button type="button" key={item} disabled={!canAsk || !onSubmitPrompt || isGenerating} onClick={() => onSubmitPrompt?.(item)}>
                      <span>{item}</span><ChevronRight size={14} />
                    </button>
                  ))}
                </div>
              </div>
            ) : messages.map((message) => {
              const textParts = (message.parts || []).filter((part) => part.type === 'text');
              // App actions (from connected apps) waiting for approval.
              const actions = (message.parts || [])
                .filter((part) => part.type?.startsWith('tool-') && part.output?.status === 'needs_approval' && part.output.action)
                .map((part) => part.output.action);
              if (!textParts.length && !actions.length) return null;

              return (
                <article className={`aiAssistantMessage ${message.role === 'user' ? 'user' : 'assistant'}`} key={message.id}>
                  <span>{message.metadata?.authorName || (message.role === 'user' ? currentUserName : 'Kódikos AI')}</span>
                  {textParts.map((part, index) => (
                    message.role === 'assistant'
                      ? <MessageResponse key={`${message.id}-${index}`}>{part.text}</MessageResponse>
                      : <p key={`${message.id}-${index}`}>{part.text}</p>
                  ))}
                  {actions.map((action) => <ConnectorActionCard key={action.id} action={action} />)}
                </article>
              );
            })}

            {isGenerating ? (
              <div className="aiAssistantGenerating" aria-live="polite">
                <span /><span /><span />
                <small>Kódikos AI is working…</small>
              </div>
            ) : null}

            {openProposals.length ? (
              <button type="button" className="aiAssistantQueueShortcut" onClick={() => setActiveTab('changes')}>
                <span><GitMerge size={15} /> {openProposals.length} change{openProposals.length === 1 ? '' : 's'} waiting for review</span>
                <ChevronRight size={15} />
              </button>
            ) : null}
          </>
        ) : (
          <section className="aiAssistantQueue">
            <div className="aiAssistantQueueTitle">
              <div><span><GitMerge size={14} /> Shared proposal queue</span><small>Generated concurrently, merged deliberately.</small></div>
              <strong>{proposals.length}</strong>
            </div>
            {isLeader && participants.length > 1 ? (
              <div className="aiAssistantAccessPanel">
                <div className="aiAssistantAccessHeading"><span><LockKeyhole size={13} /> AI access</span><small>Leader controls</small></div>
                {participants.filter((participant) => participant.participantId !== currentParticipantId).map((participant) => {
                  const participantPermissions = permissionMap[participant.participantId] || {};
                  const hasAccess = Boolean(participantPermissions.canAskAI);
                  return (
                    <div className="aiAssistantAccessRow" key={participant.participantId || participant.socketId}>
                      <span className="aiAssistantAvatar">{(participant.username || '?').slice(0, 1).toUpperCase()}</span>
                      <div><strong>{participant.username}</strong><small>{participant.role || 'editor'}</small></div>
                      <button
                        type="button"
                        className={hasAccess ? 'enabled' : ''}
                        onClick={() => onUpdatePermissions?.(participant.participantId, {
                          canViewAI: true,
                          canAskAI: !hasAccess,
                          canSubmitProposal: !hasAccess,
                          canReviewProposal: !hasAccess,
                          canMergeProposal: false,
                        })}
                      >{hasAccess ? 'Revoke AI' : 'Grant AI'}</button>
                      <button type="button" className="leader" onClick={() => onTransferLeadership?.(participant.participantId)} title="Make merge leader"><Crown size={13} /></button>
                    </div>
                  );
                })}
              </div>
            ) : null}
            {proposals.length ? proposals.map((proposal, index) => {
              const isRequester = proposal.requestedBy === currentParticipantId;
              const isReady = proposal.status === 'ready';
              const needsRebase = proposal.status === 'needs-rebase' || proposal.status === 'conflict';
              const canUndoProposal = proposal.status === 'applied' && history.some((change) => (
                change.proposalId === proposal.id
                && !change.revertedAt
                && Number(change.appliedVersion) === Number(context.codeVersion)
              ));

              return (
                <article className={`aiAssistantProposal status-${proposal.status}`} key={proposal.id}>
                  <div className="aiAssistantProposalMeta">
                    <span>#{index + 1}</span>
                    <span className="aiAssistantProposalStatus">{STATUS_LABELS[proposal.status] || proposal.status}</span>
                  </div>
                  <strong>{proposal.summary}</strong>
                  <p>Requested by {proposal.requestedByName || 'Room member'}</p>
                  {proposal.conflictReason ? <p className="aiAssistantConflictReason">{proposal.conflictReason}</p> : null}
                  <div className="aiAssistantProposalStats">
                    <span><CodeXml size={12} /> {proposal.targetEditor}</span>
                    <span>v{proposal.baseVersion}</span>
                    <span className="added">+{proposal.preview?.additions || 0}</span>
                    <span className="removed">−{proposal.preview?.deletions || 0}</span>
                  </div>

                  <div className="aiAssistantProposalActions">
                    <button type="button" onClick={() => setSelectedProposalId(proposal.id)}><Eye size={13} /> View diff</button>
                    {isReady && canMerge ? <button type="button" className="approve" onClick={() => onApproveProposal?.(proposal.id)}><Check size={13} /> Apply</button> : null}
                    {isReady && canMerge ? <button type="button" className="reject" onClick={() => onRejectProposal?.(proposal.id)}><X size={13} /> Reject</button> : null}
                    {isReady && isRequester && !canMerge ? <button type="button" onClick={() => onWithdrawProposal?.(proposal.id)}><Undo2 size={13} /> Withdraw</button> : null}
                    {needsRebase && canAsk ? <button type="button" className="rebase" onClick={() => onRebaseProposal?.(proposal.id)} disabled={!onRebaseProposal || isGenerating}><RefreshCw size={13} /> Regenerate</button> : null}
                    {canUndoProposal && canMerge ? <button type="button" className="rebase" onClick={() => onRevertChange?.(proposal.id)}><Undo2 size={13} /> Undo apply</button> : null}
                  </div>
                </article>
              );
            }) : <p className="aiAssistantQueueEmpty">No pending proposals. Ask AI from the Chat tab to create a UI-preview change.</p>}
            {history.length ? (
              <div className="aiAssistantHistory">
                <div className="aiAssistantAccessHeading"><span><Undo2 size={13} /> Applied change history</span><small>Last {Math.min(history.length, 8)}</small></div>
                {[...history].reverse().slice(0, 8).map((change) => {
                  const canUndo = canMerge
                    && !change.revertedAt
                    && Number(change.appliedVersion) === Number(context.codeVersion);
                  return (
                    <div className="aiAssistantHistoryRow" key={change.changeId}>
                      <div>
                        <strong>{change.summary || 'AI code change'}</strong>
                        <small>{change.targetEditor} · v{change.appliedVersion} · {change.appliedByName || 'Merge leader'}</small>
                      </div>
                      {change.revertedAt ? <span>Reverted</span> : null}
                      {canUndo ? <button type="button" onClick={() => onRevertChange?.(change.changeId)}><Undo2 size={12} /> Undo</button> : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </section>
        )}
      </div>

      {activeTab === 'chat' ? (
        <footer className="aiAssistantComposerShell">
          {!canAsk ? <div className="aiAssistantPermissionNotice"><LockKeyhole size={15} /> The room leader controls who can ask AI.</div> : null}
          <form className="aiAssistantComposer" onSubmit={submitPrompt}>
            <textarea
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) submitPrompt(event);
              }}
              placeholder="Ask AI about this room…"
              disabled={!canAsk || !onSubmitPrompt || isGenerating}
              rows={3}
            />
            <div className="aiAssistantComposerFooter">
              <span>{context.activeEditor || context.language || 'Editor'} in context</span>
              {isGenerating ? (
                <button type="button" className="aiAssistantStopButton" onClick={onStop} aria-label="Stop generating"><Square size={13} /></button>
              ) : (
                <button type="submit" disabled={!prompt.trim() || !canAsk || !onSubmitPrompt} aria-label="Send prompt"><Send size={16} /></button>
              )}
            </div>
          </form>
          <p className="aiAssistantDisclaimer">Enter to send · Shift+Enter for a new line</p>
        </footer>
      ) : null}
    </aside>
    <AIProposalDiffModal
      proposal={selectedProposal}
      canMerge={canMerge}
      onClose={() => setSelectedProposalId(null)}
      onApply={(proposalId) => {
        onApproveProposal?.(proposalId);
        setSelectedProposalId(null);
      }}
      onReject={(proposalId) => {
        onRejectProposal?.(proposalId);
        setSelectedProposalId(null);
      }}
    />
    </>
  );
};

export default AIAssistantSidebar;
