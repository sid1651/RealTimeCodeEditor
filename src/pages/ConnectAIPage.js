import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import WorkspaceLayout from '../components/WorkspaceLayout';
import LocalAgents from '../components/LocalAgents';
import { ArrowRight, Bot, Check, Copy, ExternalLink, Key, Plugs, ShieldCheck, Sparkles, Terminal, Trash2 } from '../icons';
import {
  createPersonalToken,
  getMcpConnections,
  getMcpInfo,
  revokeMcpApp,
  revokePersonalToken,
} from '../utils/mcpApi';

const formatWhen = (value) => {
  if (!value) return 'Never';
  const diff = Date.now() - new Date(value).getTime();
  if (diff < 60 * 1000) return 'Just now';
  if (diff < 60 * 60 * 1000) return `${Math.round(diff / 60000)}m ago`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.round(diff / 3600000)}h ago`;
  return new Date(value).toLocaleDateString();
};

const CopyBlock = ({ text, label }) => {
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
      {label ? <span className="connectCodeLabel">{label}</span> : null}
      <pre>{text}</pre>
      <button type="button" className="iconBtn" onClick={copy} aria-label="Copy">
        {copied ? <Check size={15} /> : <Copy size={15} />}
      </button>
    </div>
  );
};

const buildClaudeConnectUrl = (mcpUrl) => {
  const url = new URL('https://claude.ai/customize/connectors');
  url.searchParams.set('modal', 'add-custom-connector');
  url.searchParams.set('connectorName', 'Kodikos');
  if (mcpUrl && mcpUrl !== '…') {
    url.searchParams.set('connectorUrl', mcpUrl);
  }
  return url.toString();
};

const CLIENTS = [
  { id: 'claude-code', label: 'Claude Code', hue: 'orange' },
  { id: 'codex', label: 'Codex', hue: 'teal' },
  { id: 'claude-app', label: 'Claude app', hue: 'purple' },
  { id: 'token', label: 'Other / token', hue: 'blue' },
];

const ClientSteps = ({ client, mcpUrl, isPublic, onConnectClaude }) => {
  if (client === 'claude-code') {
    return (
      <ol className="connectSteps">
        <li>
          <strong>Add Kódikos to Claude Code</strong>
          <CopyBlock text={`claude mcp add --transport http kodikos ${mcpUrl}`} />
        </li>
        <li>
          <strong>Sign in</strong>
          <span>Start <code>claude</code>, run <code>/mcp</code>, pick <em>kodikos</em> and choose Authenticate. Your browser opens Kódikos; click Allow.</span>
        </li>
        <li>
          <strong>Ask for something</strong>
          <span>“List my Kódikos rooms, then add a dark mode toggle to my landing page.”</span>
        </li>
      </ol>
    );
  }

  if (client === 'codex') {
    return (
      <ol className="connectSteps">
        <li>
          <strong>Add Kódikos to Codex</strong>
          <CopyBlock text={`codex mcp add kodikos --url ${mcpUrl}`} />
        </li>
        <li>
          <strong>Sign in</strong>
          <CopyBlock text="codex mcp login kodikos" />
          <span>Your browser opens Kódikos; click Allow.</span>
        </li>
        <li>
          <strong>Ask for something</strong>
          <span>Run <code>codex</code> and try “Open my Kódikos todo app room and add drag-to-reorder.”</span>
        </li>
      </ol>
    );
  }

  if (client === 'claude-app') {
    return (
      <ol className="connectSteps">
        {!isPublic ? (
          <li className="connectWarning">
            <strong>Needs a public address</strong>
            <span>
              claude.ai and Claude Desktop connect from Anthropic's servers, so they can't reach <code>{mcpUrl}</code>.
              Deploy Kódikos, or run a tunnel and set <code>PUBLIC_SERVER_URL</code> on the server to its https address.
            </span>
          </li>
        ) : null}
        <li>
          <strong>Continue to Claude</strong>
          <span>Opens Claude in this tab (you'll be asked to sign in to Claude if needed) with Kódikos pre-filled as a custom connector.</span>
          <div className="connectClaudeAction">
            <button type="button" className="btn-primary connectClaudeBtn" onClick={onConnectClaude}>
              <Sparkles size={15} /> Connect with Claude <ArrowRight size={14} />
            </button>
          </div>
        </li>
        <li>
          <strong>Approve OAuth access in Kódikos</strong>
          <span>Click <em>Add</em> in Claude. Claude redirects back to Kódikos to ask permission — click <em>Allow access</em>, and you're connected.</span>
          <CopyBlock label="Server URL (if entering manually)" text={mcpUrl} />
        </li>
      </ol>
    );
  }

  return (
    <ol className="connectSteps">
      <li>
        <strong>Create a personal access token below</strong>
        <span>For any MCP client that takes a fixed bearer token instead of signing in.</span>
      </li>
      <li>
        <strong>Point the client at Kódikos</strong>
        <CopyBlock label="Codex (~/.codex/config.toml)" text={`[mcp_servers.kodikos]\nurl = "${mcpUrl}"\nbearer_token_env_var = "KODIKOS_TOKEN"`} />
        <CopyBlock label="Claude Code" text={`claude mcp add --transport http kodikos ${mcpUrl} --header "Authorization: Bearer $KODIKOS_TOKEN"`} />
        <CopyBlock
          label="JSON (Cursor / VS Code / Antigravity)"
          text={JSON.stringify({
            mcpServers: {
              kodikos: {
                url: mcpUrl,
                headers: { Authorization: 'Bearer <YOUR_KODIKOS_TOKEN>' },
              },
            },
          }, null, 2)}
        />
      </li>
    </ol>
  );
};

const ConnectAIPage = () => {
  const [info, setInfo] = useState(null);
  const [connections, setConnections] = useState({ apps: [], tokens: [] });
  const [client, setClient] = useState('claude-code');
  const [tokenName, setTokenName] = useState('');
  const [newToken, setNewToken] = useState(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setConnections(await getMcpConnections());
    } catch {
      toast.error('Unable to load your connected apps.');
    }
  }, []);

  useEffect(() => {
    getMcpInfo().then(setInfo).catch(() => toast.error('Unable to reach the Kódikos server.'));
    refresh();
  }, [refresh]);

  const mcpUrl = info?.mcpUrl || '…';
  const activeHue = useMemo(() => CLIENTS.find((item) => item.id === client)?.hue, [client]);

  const connectWithClaude = () => {
    if (!info?.mcpUrl) {
      toast.error('Still loading your server address. Try again in a moment.');
      return;
    }
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(info.mcpUrl).catch(() => {});
    }
    window.location.assign(buildClaudeConnectUrl(info.mcpUrl));
  };

  const disconnect = async (app) => {
    if (!window.confirm(`Disconnect ${app.name}? It will lose access to your rooms until you connect it again.`)) return;
    try {
      await revokeMcpApp(app.clientId);
      toast.success(`${app.name} disconnected`);
      refresh();
    } catch {
      toast.error(`Unable to disconnect ${app.name}.`);
    }
  };

  const makeToken = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const created = await createPersonalToken({ name: tokenName.trim() || 'Personal token', days: 90 });
      setNewToken(created);
      setTokenName('');
      refresh();
    } catch {
      toast.error('Unable to create a token.');
    } finally {
      setBusy(false);
    }
  };

  const revokeToken = async (token) => {
    if (!window.confirm(`Revoke "${token.name}"? Anything using it stops working.`)) return;
    try {
      await revokePersonalToken(token.id);
      toast.success('Token revoked');
      refresh();
    } catch {
      toast.error('Unable to revoke token.');
    }
  };

  return (
    <WorkspaceLayout active="agents">
      <div className="workspaceStandalonePage connectPage">
        <div className="workspaceStandaloneShell">
          <LocalAgents serverUrl={info?.mcpUrl ? info.mcpUrl.replace(/\/mcp$/, '') : ''} />

          <header className="connectHero">
            <div>
              <p className="dashboardEyebrow">Or connect directly · MCP connector</p>
              <h1>Work from the Claude app, Claude Code or Codex</h1>
              <p>
                Connect your own Claude or Codex to Kódikos. The agent reads your projects, edits files and creates rooms,
                and every change shows up live in the editor for everyone in the room.
              </p>
              <div className="connectHeroActions">
                <button
                  type="button"
                  className="btn-primary connectClaudeBtn"
                  onClick={connectWithClaude}
                  disabled={!info?.mcpUrl}
                >
                  <Sparkles size={16} /> Connect with Claude <ExternalLink size={14} />
                </button>
                {info && !info.isPublic ? (
                  <span className="connectHeroHint">
                    Requires a public HTTPS <code>PUBLIC_SERVER_URL</code> for claude.ai (or use Claude Code below for localhost).
                  </span>
                ) : null}
              </div>
            </div>
            <div className="connectHeroArt" aria-hidden="true">
              <span className="connectHeroChip connectHeroChip--claude"><Sparkles size={18} /> Claude</span>
              <span className="connectHeroChip connectHeroChip--codex"><Terminal size={18} /> Codex</span>
              <span className="connectHeroHub"><Plugs size={26} /></span>
            </div>
          </header>

          <section className="connectCard">
            <div className="connectCardHead">
              <h3>Server address</h3>
              <span className={`connectStatus ${info?.isPublic ? 'public' : 'local'}`}>
                {info?.isPublic ? 'Public' : 'Local only'}
              </span>
            </div>
            <CopyBlock text={mcpUrl} />
          </section>

          <section className="connectCard">
            <div className="segmented connectTabs" role="tablist">
              {CLIENTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={client === item.id}
                  className={client === item.id ? 'active' : ''}
                  onClick={() => setClient(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className={`connectStepsWrap hue-${activeHue}`}>
              <ClientSteps client={client} mcpUrl={mcpUrl} isPublic={info?.isPublic} onConnectClaude={connectWithClaude} />
            </div>
          </section>

          <section className="connectCard">
            <div className="connectCardHead">
              <h3>Connected apps</h3>
              <span className="connectMuted">{connections.apps.length} connected</span>
            </div>
            {connections.apps.length ? (
              <ul className="connectList">
                {connections.apps.map((app) => (
                  <li key={app.clientId}>
                    <span className="connectListIcon"><Bot size={18} /></span>
                    <div>
                      <strong>{app.name}</strong>
                      <span>Connected {formatWhen(app.connectedAt)} · last used {formatWhen(app.lastUsedAt)} · {app.scopes.join(', ')}</span>
                    </div>
                    <button type="button" className="btn-outline" onClick={() => disconnect(app)}>Disconnect</button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="connectEmpty">No apps yet. Follow the steps above, and they'll appear here after you click Allow.</p>
            )}
          </section>

          <section className="connectCard">
            <div className="connectCardHead">
              <h3>Personal access tokens</h3>
              <span className="connectMuted">Expire after 90 days</span>
            </div>

            {newToken ? (
              <div className="connectNewToken">
                <p><ShieldCheck size={15} /> Copy this token now. You won't be able to see it again.</p>
                <CopyBlock text={newToken.token} />
                <button type="button" className="btn-outline" onClick={() => setNewToken(null)}>Done</button>
              </div>
            ) : (
              <form className="connectTokenForm" onSubmit={makeToken}>
                <input
                  type="text"
                  value={tokenName}
                  maxLength={60}
                  onChange={(event) => setTokenName(event.target.value)}
                  placeholder="Token name, e.g. Codex on laptop"
                />
                <button type="submit" className="btn-primary" disabled={busy}><Key size={15} /> Create token</button>
              </form>
            )}

            {connections.tokens.length ? (
              <ul className="connectList">
                {connections.tokens.map((token) => (
                  <li key={token.id}>
                    <span className="connectListIcon connectListIcon--key"><Key size={18} /></span>
                    <div>
                      <strong>{token.name}</strong>
                      <span>Created {formatWhen(token.createdAt)} · last used {formatWhen(token.lastUsedAt)} · expires {new Date(token.expiresAt).toLocaleDateString()}</span>
                    </div>
                    <button type="button" className="iconBtn railBtn--danger" onClick={() => revokeToken(token)} aria-label={`Revoke ${token.name}`}>
                      <Trash2 size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </div>
      </div>
    </WorkspaceLayout>
  );
};

export default ConnectAIPage;
