import React, { useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Copy, Eye, History, LogOut, MessageSquare, PanelLeftClose, PanelLeftOpen, PencilLine } from '../icons';
import Client from './Client';

// Left panel of every room, laid out like a design tool's layers panel:
// header (brand + room), optional Files / People tabs, then actions.
const EditorSidebar = ({
  isCollapsed,
  onToggleCollapsed,
  roomId,
  roomLabel = 'Room',
  isSpectator,
  isLeader,
  pendingClients = [],
  clients = [],
  hasUnreadChatMessage = false,
  onOpenChat,
  onCopyInvite,
  onLeaveRoom,
  onOpenHistory,
  onAdmitParticipant,
  onToggleRole,
  filesPanel = null,
}) => {
  const [tab, setTab] = useState(filesPanel ? 'files' : 'people');
  const activeTab = filesPanel ? tab : 'people';
  const peopleCount = clients.length + (isLeader ? pendingClients.length : 0);

  if (isCollapsed) {
    return (
      <aside className="aside collapsed" aria-label="Room panel">
        <div className="collapsedSidebarRail">
          <button type="button" className="railBtn" onClick={onToggleCollapsed} title="Expand panel">
            <PanelLeftOpen size={16} />
          </button>
          <img className="railLogo" src="/logo-dark.png" alt="Kódikos" />
          <button type="button" className="railBtn" onClick={onOpenChat} title="Chat">
            <MessageSquare size={16} />
            {hasUnreadChatMessage ? <span className="unreadDot" /> : null}
          </button>
          <button type="button" className="railBtn" onClick={onOpenHistory} title="History">
            <History size={16} />
          </button>
          <button type="button" className="railBtn railBtn--danger" onClick={onLeaveRoom} title="Leave room">
            <LogOut size={16} />
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="aside" aria-label="Room panel">
      <div className="asideInner">
        <header className="panelHeader">
          <div className="logo">
            <img src="/logo-dark.png" alt="" />
            <h2>Kódikos</h2>
          </div>
          <button type="button" className="iconBtn" onClick={onToggleCollapsed} title="Collapse panel">
            <PanelLeftClose size={16} />
          </button>
        </header>

        <div className="roomMeta">
          <p className="roomIdLabel">{roomLabel}</p>
          <button
            type="button"
            className="roomIdValue"
            title="Copy room ID"
            onClick={() => navigator.clipboard?.writeText(roomId)}
          >
            {roomId}
          </button>
          <span className={`rolePill ${isSpectator ? 'spectator' : ''}`}>
            {isSpectator ? <Eye size={12} /> : <PencilLine size={12} />}
            {isSpectator ? 'Viewing' : 'Editing'}
          </span>
        </div>

        {filesPanel ? (
          <div className="panelTabs" role="tablist">
            <button type="button" role="tab" aria-selected={activeTab === 'files'} className={activeTab === 'files' ? 'active' : ''} onClick={() => setTab('files')}>
              Files
            </button>
            <button type="button" role="tab" aria-selected={activeTab === 'people'} className={activeTab === 'people' ? 'active' : ''} onClick={() => setTab('people')}>
              People
              <span className="panelTabCount">{peopleCount}</span>
            </button>
          </div>
        ) : (
          <p className="panelSectionLabel">People · {peopleCount}</p>
        )}

        <div className="panelBody">
          {activeTab === 'files' ? filesPanel : (
            <>
              {isLeader && pendingClients.length > 0 && (
                <section className="joinRequests" aria-label="Join requests">
                  <p className="joinRequestsTitle">Waiting to join</p>
                  {pendingClients.map((client) => (
                    <div key={client.participantId} className="joinRequestRow">
                      <div>
                        <p className="joinRequestName">{client.username}</p>
                        <p className="joinRequestRole">as {client.role === 'spectator' ? 'viewer' : 'editor'}</p>
                      </div>
                      <button type="button" className="btn-primary joinRequestBtn" onClick={() => onAdmitParticipant(client.participantId)}>
                        Admit
                      </button>
                    </div>
                  ))}
                </section>
              )}

              <div className="clientList">
                <AnimatePresence>
                  {clients.map((client) => (
                    <Client
                      key={client.socketId}
                      username={client.username}
                      role={client.role}
                      isLeader={client.isLeader}
                      canManageRole={isLeader && !client.isLeader}
                      onToggleRole={() => onToggleRole(client)}
                    />
                  ))}
                </AnimatePresence>
              </div>

              {isLeader ? <p className="leaderHint">As leader you can switch people between editing and viewing.</p> : null}
            </>
          )}
        </div>

        <footer className="actionButtons">
          <button type="button" className="panelAction" onClick={onOpenChat}>
            <MessageSquare size={15} /> Chat
            {hasUnreadChatMessage ? <span className="unreadDot" /> : null}
          </button>
          <button type="button" className="panelAction copyBtn" onClick={onCopyInvite}>
            <Copy size={15} /> Copy link
          </button>
          <button type="button" className="panelAction LeaveBtn" onClick={onLeaveRoom} title="Leave room">
            <LogOut size={15} /> Leave
          </button>
        </footer>
      </div>
    </aside>
  );
};

export default EditorSidebar;
