import React from 'react';
import { ChevronRight, History, Share2 } from '../icons';
import PresenceBar from './PresenceBar';
import { GitHubPushButton } from './GitHubSync';

const EditorTopbar = ({
  roomId,
  eyebrow = 'Collaborative Workspace',
  onOpenHistory,
  onOpenInvite,
  inviteLabel = 'Share',
  clients = [],
  socketRef,
  socketRefs,
  selfUsername,
  extraActions = null,
  roomTitle = '',
  children,
}) => {
  return (
    <header className="editorTopbar">
      <nav className="editorTopbarMeta" aria-label="Breadcrumb">
        <p className="editorTopbarEyebrow">{eyebrow}</p>
        <ChevronRight size={14} className="editorTopbarSep" aria-hidden="true" />
        <h2 title={roomId}>{roomId}</h2>
      </nav>

      {children ? <div className="editorTopbarCenter">{children}</div> : null}

      <div className="editorTopbarActions">
        <PresenceBar clients={clients} socketRef={socketRef} socketRefs={socketRefs} selfUsername={selfUsername} />
        {extraActions}
        <GitHubPushButton roomId={roomId} roomTitle={roomTitle} />
        <button type="button" className="btn-outline editorTopbarBtn" onClick={onOpenHistory} title="Version history">
          <History size={15} /> <span className="editorTopbarLabel">History</span>
        </button>
        <button type="button" className="btn-primary editorTopbarBtn editorInviteTopbarBtn" onClick={onOpenInvite}>
          <Share2 size={14} /> {inviteLabel}
        </button>
      </div>
    </header>
  );
};

export default EditorTopbar;
