import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { Check, Loader2, Plugs, Send } from '../icons';
import { getApiBaseUrl } from '../utils/api';
import { getStoredToken } from '../utils/auth';
import { getConnections, isNotConfigured } from '../utils/connectorsApi';
import MessageResponse from './ai-elements/MessageResponse';
import ConnectorActionCard from './ConnectorActionCard';

// "used GITHUB_CREATE_AN_ISSUE" → "Create an issue" (GitHub)
const describeTool = (name = '') => {
  const [app, ...rest] = name.split('_');
  const action = rest.join(' ').toLowerCase();
  return { app: app.toLowerCase(), action: action ? action.charAt(0).toUpperCase() + action.slice(1) : name };
};

// What a tool step in the chat shows: a chip, or an approval card.
const ToolStep = ({ part }) => {
  const name = part.type.slice(5);
  const done = part.state === 'output-available';
  const output = done ? part.output : null;

  if (output?.status === 'needs_approval' && output.action) {
    return <ConnectorActionCard action={output.action} />;
  }

  let label;
  let app = '';
  if (name === 'findAppTools') {
    label = `Searched ${part.input?.app || 'app'} tools${part.input?.query ? ` for “${part.input.query}”` : ''}`;
  } else if (name === 'getAppToolDetails') {
    ({ action: label, app } = describeTool(part.input?.toolSlug || 'tool details'));
    label = `Read ${label}`;
  } else if (name === 'runAppTool') {
    ({ action: label, app } = describeTool(part.input?.toolSlug || 'tool'));
  } else if (/^[A-Z0-9]+_/.test(name)) {
    ({ action: label, app } = describeTool(name));
  } else {
    return null;
  }
  const failed = done && output && output.ok === false;
  return (
    <span className={`roomAppToolChip${failed ? ' failed' : ''}`} title={failed ? output.error : undefined}>
      {done ? <Check size={12} /> : <Loader2 size={12} className="spin" />}
      {failed ? 'Failed: ' : ''}{label}{app ? <em> · {app}</em> : null}
    </span>
  );
};

const AppRow = ({ app, connections }) => {
  const active = connections.some((item) => item.status === 'ACTIVE');
  return (
    <li className="roomAppRow">
      {app.logo ? <img className="connectorLogo" src={app.logo} alt="" /> : (
        <span className="connectorLogo connectorLogo--fallback">{(app.name || app.slug || '?')[0].toUpperCase()}</span>
      )}
      <div>
        <strong>{app.name || app.slug}</strong>
        <span>{app.toolsCount ? `${app.toolsCount} tools` : app.slug}</span>
      </div>
      {active ? (
        <span className="connectorInstalled"><Check size={12} /> Ready</span>
      ) : (
        <Link className="connectorNote" to="/connectors">Finish sign-in</Link>
      )}
    </li>
  );
};

// The room panel's Connectors tab: the apps you've connected, and a box to
// ask Kódikos AI to use them for this room. Conversations here are private
// to you; app actions run on your own accounts.
const RoomConnectorsTab = ({ roomId }) => {
  const [state, setState] = useState({ loading: true, configured: true, items: [], toolkits: {} });
  const [prompt, setPrompt] = useState('');
  const feedRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const data = await getConnections();
      setState({ loading: false, configured: true, items: data.items || [], toolkits: data.toolkits || {} });
    } catch (error) {
      setState({ loading: false, configured: !isNotConfigured(error), items: [], toolkits: {} });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const apps = useMemo(() => {
    const bySlug = {};
    state.items.forEach((item) => { (bySlug[item.toolkit] = bySlug[item.toolkit] || []).push(item); });
    return Object.entries(bySlug).map(([slug, connections]) => ({
      app: state.toolkits[slug] || { slug, name: slug },
      connections,
    }));
  }, [state.items, state.toolkits]);
  const readyApps = apps.filter(({ connections }) => connections.some((item) => item.status === 'ACTIVE'));

  const transport = useMemo(() => new DefaultChatTransport({
    api: '/api/ai/chat',
    fetch: (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.url, window.location.origin);
      return window.fetch(`${getApiBaseUrl()}${url.pathname}${url.search}`, init);
    },
    headers: () => {
      const token = getStoredToken();
      return token ? { Authorization: `Bearer ${token}` } : {};
    },
    prepareSendMessagesRequest: ({ messages }) => ({
      body: {
        roomId,
        messages: messages.slice(-8).map((message) => ({
          id: message.id,
          role: message.role,
          parts: (message.parts || []).filter((part) => part.type === 'text' && part.text),
        })).filter((message) => message.parts.length),
        context: {},
        mode: 'apps',
      },
    }),
  }), [roomId]);

  const chat = useChat({ id: `room-apps-${roomId}`, transport });
  const busy = chat.status === 'submitted' || chat.status === 'streaming';

  useEffect(() => {
    if (feedRef.current) feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [chat.messages, chat.status]);

  const send = (event) => {
    event?.preventDefault();
    const text = prompt.trim();
    if (!text || busy) return;
    chat.sendMessage({ text });
    setPrompt('');
  };

  if (state.loading) {
    return <div className="agentFeed"><p className="connectEmpty roomAppsStatus"><Loader2 size={15} className="spin" /> Loading your apps…</p></div>;
  }

  if (!state.configured) {
    return (
      <div className="agentFeed">
        <div className="agentEmpty">
          <Plugs size={22} />
          <strong>Connectors aren't configured on this server</strong>
          <span>An administrator needs to set <code>COMPOSIO_API_KEY</code>.</span>
        </div>
      </div>
    );
  }

  const errorMessage = chat.error ? (() => {
    try { return JSON.parse(chat.error.message).message; } catch { return chat.error.message; }
  })() : '';

  return (
    <>
      <div className="agentFeed" ref={feedRef}>
        <section className="roomApps">
          <div className="roomAppsHead">
            <strong>Your connected apps</strong>
            <Link to="/connectors">{apps.length ? 'Manage' : 'Connect apps'} →</Link>
          </div>
          {apps.length ? (
            <ul className="roomAppList">
              {apps.map(({ app, connections }) => <AppRow key={app.slug} app={app} connections={connections} />)}
            </ul>
          ) : (
            <p className="connectEmpty">
              No apps yet. Connect GitHub, Gmail, Slack or Notion on the <Link to="/connectors">Connectors page</Link>,
              then ask Kódikos AI to use them here.
            </p>
          )}
        </section>

        {chat.messages.map((message) => (
          <article key={message.id} className={`roomAppMessage ${message.role}`}>
            {message.parts.map((part, index) => {
              if (part.type === 'text') {
                return message.role === 'user'
                  ? <p key={index}>{part.text}</p>
                  : <MessageResponse key={index}>{part.text}</MessageResponse>;
              }
              if (part.type?.startsWith('tool-')) return <ToolStep key={index} part={part} />;
              return null;
            })}
          </article>
        ))}
        {errorMessage ? <p className="roomAppError">{errorMessage}</p> : null}
      </div>

      <form className="agentComposer" onSubmit={send}>
        <div className="agentComposerBox">
          <textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) send(event);
            }}
            placeholder={readyApps.length
              ? `Ask Kódikos AI to use ${readyApps.slice(0, 2).map(({ app }) => app.name).join(' or ')}, e.g. “List my open pull requests” or “Open an issue for this bug”`
              : 'Connect an app first, then ask Kódikos AI to use it'}
            rows={3}
            disabled={!readyApps.length}
          />
          <button type="submit" className="btn-primary agentSend" disabled={busy || !prompt.trim() || !readyApps.length} aria-label="Send">
            {busy ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
          </button>
        </div>
        <span className="agentComposerHint">⌘ Enter to send · every tool of your connected apps · changes wait for your approval · visible only to you</span>
      </form>
    </>
  );
};

export default RoomConnectorsTab;
