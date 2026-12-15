import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Check, Laptop, Loader2, PencilLine, ShieldCheck, Users, X } from '../icons';
import { approveAgentLink, getAgentLink } from '../utils/agentsApi';

// "Connect <computer> to Kódikos?" — opened by the kodikos-agent helper while it
// pairs (device-code flow). Approving gives the helper its own token.
const AgentLinkPage = () => {
  const [params] = useSearchParams();
  const code = (params.get('code') || '').toUpperCase();
  const { user } = useAuth();
  const [link, setLink] = useState(null);
  const [error, setError] = useState('');
  const [state, setState] = useState('idle'); // idle | sending | approved | denied

  useEffect(() => {
    if (!code) {
      setError('This link is missing its code. Run the helper again on your computer.');
      return;
    }
    getAgentLink(code)
      .then((loaded) => {
        setLink(loaded);
        if (loaded.status === 'approved') setState('approved');
        if (loaded.status === 'denied') setState('denied');
      })
      .catch((loadError) => setError(loadError.response?.data?.message || 'Unable to load this code.'));
  }, [code]);

  const decide = async (approve) => {
    setState('sending');
    try {
      await approveAgentLink(code, approve);
      setState(approve ? 'approved' : 'denied');
    } catch (decideError) {
      setState('idle');
      setError(decideError.response?.data?.message || 'Unable to send your answer.');
    }
  };

  return (
    <div className="roomWaitingScreen consentScreen">
      <div className="roomWaitingCard consentCard">
        <div className="consentLink" aria-hidden="true">
          <span className="consentBadge consentBadge--app"><Laptop size={22} /></span>
          <span className="consentDots" />
          <span className="consentBadge consentBadge--kodikos"><img src="/logo-dark.png" alt="" /></span>
        </div>

        {error ? (
          <>
            <h1>Can't connect</h1>
            <p>{error}</p>
          </>
        ) : !link ? (
          <p className="consentLoading"><Loader2 size={18} className="spin" /> Loading…</p>
        ) : state === 'approved' ? (
          <>
            <h1>{link.hostname} is connected</h1>
            <p>Go back to your terminal. From now on, tasks from your rooms run on this computer while the helper is running.</p>
            <div className="consentActions">
              <Link className="btn-primary" to="/connect">Open the Agents page</Link>
            </div>
          </>
        ) : state === 'denied' ? (
          <>
            <h1>Not connected</h1>
            <p>You declined. Nothing was shared with {link.hostname}.</p>
          </>
        ) : (
          <>
            <h1>Connect <span className="consentAppName">{link.hostname}</span> to Kódikos?</h1>
            <p>
              Signed in as <strong>{user?.email}</strong>. Check that your terminal shows the code{' '}
              <code className="agentLinkCode">{code}</code>.
            </p>

            <ul className="consentScopes">
              <li>
                <PencilLine size={18} />
                <div>
                  <strong>Code in your rooms</strong>
                  <span>Claude Code and Codex on this computer can read and edit your rooms, live for everyone in them.</span>
                </div>
              </li>
              <li>
                <Users size={18} />
                <div>
                  <strong>Take tasks from your collaborators</strong>
                  <span>People in your rooms can hand tasks to these agents. They run on your Claude and ChatGPT sign-ins. You can turn sharing off.</span>
                </div>
              </li>
            </ul>

            <p className="consentNote">
              <ShieldCheck size={15} /> Only connect a computer you control. You can disconnect it anytime from the Agents page.
            </p>

            <div className="consentActions">
              <button type="button" className="btn-outline" onClick={() => decide(false)} disabled={state === 'sending'}>
                <X size={15} /> Cancel
              </button>
              <button type="button" className="btn-primary" onClick={() => decide(true)} disabled={state === 'sending'}>
                {state === 'sending' ? <Loader2 size={15} className="spin" /> : <Check size={15} />} Connect
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default AgentLinkPage;
