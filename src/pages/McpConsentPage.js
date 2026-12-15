import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Bot, Check, Eye, Loader2, PencilLine, ShieldCheck, X } from '../icons';
import { decideAuthorizeRequest, getAuthorizeRequest } from '../utils/mcpApi';

const SCOPE_TEXT = {
  'rooms:read': { icon: Eye, title: 'See your rooms', body: 'List the rooms you own or collaborate on and read their files.' },
  'rooms:write': { icon: PencilLine, title: 'Edit code in your rooms', body: 'Create, edit, rename and delete files. Changes appear live for everyone in the room.' },
};

// "Allow <AI app> to use your Kódikos account?" — reached from an MCP
// client's OAuth flow (/authorize redirects here with ?request=<id>).
const McpConsentPage = () => {
  const [params] = useSearchParams();
  const requestId = params.get('request') || '';
  const { user } = useAuth();
  const [request, setRequest] = useState(null);
  const [error, setError] = useState('');
  const [deciding, setDeciding] = useState(null);

  useEffect(() => {
    if (!requestId) {
      setError('This link is missing its request. Start the connection again from your AI app.');
      return;
    }
    getAuthorizeRequest(requestId)
      .then(({ request: loaded }) => setRequest(loaded))
      .catch((loadError) => setError(loadError.response?.data?.message || 'Unable to load this request.'));
  }, [requestId]);

  const decide = async (approve) => {
    setDeciding(approve ? 'allow' : 'deny');
    try {
      const { redirectUrl } = await decideAuthorizeRequest(requestId, approve);
      window.location.assign(redirectUrl);
    } catch (decideError) {
      setDeciding(null);
      setError(decideError.response?.data?.message || 'Unable to send your answer.');
    }
  };

  return (
    <div className="roomWaitingScreen consentScreen">
      <div className="roomWaitingCard consentCard">
        <div className="consentLink" aria-hidden="true">
          <span className="consentBadge consentBadge--app"><Bot size={22} /></span>
          <span className="consentDots" />
          <span className="consentBadge consentBadge--kodikos"><img src="/logo-dark.png" alt="" /></span>
        </div>

        {error ? (
          <>
            <h1>Can't connect</h1>
            <p>{error}</p>
          </>
        ) : !request ? (
          <p className="consentLoading"><Loader2 size={18} className="spin" /> Loading request…</p>
        ) : (
          <>
            <h1>Allow <span className="consentAppName">{request.clientName}</span> to use Kódikos?</h1>
            <p>
              Signed in as <strong>{user?.email}</strong>. The app will act as you and can do the following:
            </p>

            <ul className="consentScopes">
              {request.scopes.map((scope) => {
                const text = SCOPE_TEXT[scope];
                if (!text) return null;
                const Icon = text.icon;
                return (
                  <li key={scope}>
                    <Icon size={18} />
                    <div>
                      <strong>{text.title}</strong>
                      <span>{text.body}</span>
                    </div>
                  </li>
                );
              })}
            </ul>

            <p className="consentNote">
              <ShieldCheck size={15} /> You'll return to <code>{request.redirectHost}</code>. You can disconnect it anytime from the AI agents page.
            </p>

            <div className="consentActions">
              <button type="button" className="btn-outline" onClick={() => decide(false)} disabled={Boolean(deciding)}>
                {deciding === 'deny' ? <Loader2 size={15} className="spin" /> : <X size={15} />} Deny
              </button>
              <button type="button" className="btn-primary" onClick={() => decide(true)} disabled={Boolean(deciding)}>
                {deciding === 'allow' ? <Loader2 size={15} className="spin" /> : <Check size={15} />} Allow access
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default McpConsentPage;
