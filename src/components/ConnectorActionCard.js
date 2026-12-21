import React, { useState } from 'react';
import { Check, Loader2, X } from '../icons';
import { approveAction, declineAction } from '../utils/connectorsApi';
import { KindBadge } from './ConnectorToolForm';
import { toolLabel } from './ConnectorToolsBrowser';

const messageOf = (error, fallback) => error?.response?.data?.message || fallback;

// What a returned link or id looks like, for the "Done" line.
const findLink = (data) => {
  const text = JSON.stringify(data || {});
  const match = text.match(/"(?:html_url|url|webViewLink|permalink|link)"\s*:\s*"(https?:\/\/[^"]+)"/);
  return match ? match[1] : '';
};

// An app action Kódikos AI wants to take (create, send, update, delete…).
// Nothing happens until you approve it here.
const ConnectorActionCard = ({ action }) => {
  const [state, setState] = useState({ phase: 'waiting', result: null, error: '' });
  const busy = state.phase === 'approving' || state.phase === 'declining';

  const approve = async () => {
    if (action.kind === 'destructive' && !window.confirm(`${toolLabel({ slug: action.tool, name: action.name })} can delete or overwrite data in ${action.app}. Approve it?`)) return;
    setState({ phase: 'approving', result: null, error: '' });
    try {
      const result = await approveAction(action.id);
      setState({ phase: result.ok ? 'done' : 'failed', result, error: result.ok ? '' : result.error });
    } catch (error) {
      setState({ phase: 'failed', result: null, error: messageOf(error, 'The action could not run.') });
    }
  };

  const decline = async () => {
    setState({ phase: 'declining', result: null, error: '' });
    try {
      await declineAction(action.id);
      setState({ phase: 'declined', result: null, error: '' });
    } catch (error) {
      setState({ phase: 'failed', result: null, error: messageOf(error, 'Could not decline.') });
    }
  };

  const link = state.result?.ok ? findLink(state.result.data) : '';
  const args = Object.entries(action.args || {});

  return (
    <div className={`connectorActionCard ${state.phase}`}>
      <div className="connectorActionHead">
        <strong>{toolLabel({ slug: action.tool, name: action.name })}</strong>
        <em>· {action.app}</em>
        <KindBadge kind={action.kind} />
      </div>
      {action.reason ? <p className="connectorActionReason">{action.reason}</p> : null}
      {args.length ? (
        <dl className="connectorActionArgs">
          {args.slice(0, 12).map(([key, value]) => (
            <React.Fragment key={key}>
              <dt>{key}</dt>
              <dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
            </React.Fragment>
          ))}
        </dl>
      ) : null}

      {state.phase === 'waiting' || busy ? (
        <div className="connectorActionButtons">
          <button type="button" className="btn-primary" onClick={approve} disabled={busy}>
            {state.phase === 'approving' ? <Loader2 size={13} className="spin" /> : <Check size={13} />} Approve
          </button>
          <button type="button" className="btn-outline" onClick={decline} disabled={busy}>
            <X size={13} /> Decline
          </button>
        </div>
      ) : state.phase === 'done' ? (
        <p className="connectorActionStatus ok">
          <Check size={13} /> Done{link ? <> · <a href={link} target="_blank" rel="noreferrer">Open</a></> : null}
        </p>
      ) : state.phase === 'declined' ? (
        <p className="connectorActionStatus">Declined. Nothing was changed.</p>
      ) : (
        <p className="connectorActionStatus failed">{state.error}</p>
      )}
    </div>
  );
};

export default ConnectorActionCard;
