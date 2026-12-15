import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Check, Copy, Laptop, RefreshCw, Sparkles, Terminal, Trash2, Users } from '../icons';
import { disconnectAgent, getMyAgents, sendAgentCommand, updateMyAgent } from '../utils/agentsApi';

const TOOLS = [
  { id: 'claude', label: 'Claude Code', Icon: Sparkles, hue: 'orange', install: 'npm install -g @anthropic-ai/claude-code' },
  { id: 'codex', label: 'Codex', Icon: Terminal, hue: 'blue', install: 'npm install -g @openai/codex' },
];

const Switch = ({ checked, onChange, label, disabled }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    className={`agentSwitch${checked ? ' on' : ''}`}
    onClick={() => onChange(!checked)}
    disabled={disabled}
  >
    <span />
  </button>
);

const CopyLine = ({ text }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Unable to copy to clipboard.');
    }
  };
  return (
    <div className="connectCode">
      <pre>{text}</pre>
      <button type="button" className="iconBtn" onClick={copy} aria-label="Copy command">
        {copied ? <Check size={15} /> : <Copy size={15} />}
      </button>
    </div>
  );
};

const toolStatus = (info) => {
  if (!info?.installed) return { tone: 'muted', text: 'Not installed' };
  if (info.signingIn) return { tone: 'warn', text: 'Signing in… finish in the browser on that computer' };
  if (!info.loggedIn) return { tone: 'warn', text: 'Not signed in' };
  return { tone: 'ok', text: [info.account, info.plan].filter(Boolean).join(' · ') || 'Signed in' };
};

// Cardboard-style list of the user's computers running the Kódikos helper, with
// Claude Code / Codex sign-in state and switches. Sign in / out run on that
// computer, through the official CLIs.
const LocalAgents = ({ serverUrl }) => {
  const [agents, setAgents] = useState(null);
  const [pending, setPending] = useState({});

  const refresh = useCallback(async () => {
    try {
      const { agents: list } = await getMyAgents();
      setAgents(list);
    } catch {
      setAgents((current) => current || []);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [refresh]);

  const act = async (key, work, success) => {
    setPending((current) => ({ ...current, [key]: true }));
    try {
      await work();
      if (success) toast.success(success);
      await refresh();
    } catch (error) {
      toast.error(error.response?.data?.message || 'That didn’t work. Is the helper still running?');
    } finally {
      setTimeout(() => setPending((current) => ({ ...current, [key]: false })), 1500);
    }
  };

  const setup = serverUrl
    ? `curl -fsSL ${serverUrl}/agent.mjs -o kodikos-agent.mjs && node kodikos-agent.mjs`
    : 'Loading…';

  return (
    <section className="agentsPanel" aria-labelledby="agents-heading">
      <div className="agentsHead">
        <div>
          <h2 id="agents-heading">Agents</h2>
          <p>
            Let Claude Code and Codex on your computer code in your rooms. They sign in with your own Claude and
            ChatGPT accounts, so there’s no API key. Anyone in a room can hand them a task from the room’s Agent panel.
          </p>
        </div>
      </div>

      {agents === null ? (
        <div className="agentsEmpty">Looking for your computers…</div>
      ) : null}

      {agents?.map((agent) => (
        <div key={agent.agentId} className="agentsMachine">
          <div className="agentsMachineHead">
            <span className="agentsMachineName">
              <Laptop size={16} /> On {agent.hostname}
              <span className={`agentsDot ${agent.online ? 'ok' : 'off'}`} />
              <span className="connectMuted">{agent.online ? (agent.busy ? 'Working on a task' : 'Online') : 'Offline. Start the helper again'}</span>
            </span>
            <button
              type="button"
              className="agentsLink danger"
              onClick={() => {
                if (!window.confirm(`Disconnect ${agent.hostname}? Its helper stops and rooms can no longer use it.`)) return;
                act(`${agent.agentId}:x`, () => disconnectAgent(agent.agentId), `${agent.hostname} disconnected`);
              }}
            >
              <Trash2 size={13} /> Disconnect
            </button>
          </div>

          <div className="agentsList">
            {TOOLS.map(({ id, label, Icon, hue, install }) => {
              const info = agent.tools?.[id];
              const status = toolStatus(info);
              const key = `${agent.agentId}:${id}`;
              return (
                <div key={id} className="agentsRow">
                  <span className={`agentsLogo hue-${hue}`}><Icon size={18} /></span>
                  <div className="agentsRowText">
                    <strong>{label}</strong>
                    <span className={`agentsStatus ${status.tone}`}>{status.text}</span>
                    {!info?.installed ? <code className="agentsInstall">{install}</code> : null}
                  </div>
                  <div className="agentsRowActions">
                    {info?.installed && !info.loggedIn ? (
                      <button
                        type="button"
                        className="btn-primary agentsBtn"
                        disabled={!agent.online || pending[key] || info.signingIn}
                        onClick={() => act(key, () => sendAgentCommand(agent.agentId, 'signin', id), `Opening ${label} sign-in on ${agent.hostname}`)}
                      >
                        Sign in
                      </button>
                    ) : null}
                    {info?.installed && info.loggedIn ? (
                      <button
                        type="button"
                        className="agentsLink"
                        disabled={!agent.online || pending[key]}
                        onClick={() => {
                          if (!window.confirm(`Sign ${label} out on ${agent.hostname}?`)) return;
                          act(key, () => sendAgentCommand(agent.agentId, 'signout', id));
                        }}
                      >
                        Sign out
                      </button>
                    ) : null}
                    <Switch
                      label={`Use ${label} in rooms`}
                      checked={Boolean(agent.enabled?.[id])}
                      disabled={!agent.online}
                      onChange={(value) => act(`${key}:sw`, () => updateMyAgent(agent.agentId, { enabled: { [id]: value } }))}
                    />
                  </div>
                </div>
              );
            })}
            <button
              type="button"
              className="agentsCheck"
              disabled={!agent.online || pending[`${agent.agentId}:r`]}
              onClick={() => act(`${agent.agentId}:r`, () => sendAgentCommand(agent.agentId, 'refresh'))}
            >
              <RefreshCw size={13} /> Check again
            </button>
          </div>

          <div className="agentsList">
            <div className="agentsRow">
              <span className="agentsLogo hue-purple"><Users size={18} /></span>
              <div className="agentsRowText">
                <strong>Share with people in my rooms</strong>
                <span className="agentsStatus muted">Collaborators can give tasks to these agents. They run on your accounts.</span>
              </div>
              <div className="agentsRowActions">
                <Switch
                  label="Share with collaborators"
                  checked={Boolean(agent.share)}
                  disabled={!agent.online}
                  onChange={(value) => act(`${agent.agentId}:share`, () => updateMyAgent(agent.agentId, { share: value }))}
                />
              </div>
            </div>
          </div>
        </div>
      ))}

      <div className="agentsSetup">
        <strong>{agents?.length ? 'Add another computer' : 'Connect your computer'}</strong>
        <span>
          Run this in a terminal on the computer where Claude Code or Codex is installed (needs Node 18+). Your browser
          opens to confirm, then leave it running.
        </span>
        <CopyLine text={setup} />
      </div>
    </section>
  );
};

export default LocalAgents;
