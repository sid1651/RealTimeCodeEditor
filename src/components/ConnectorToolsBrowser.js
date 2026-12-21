import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowLeft, Loader2, Search, X } from '../icons';
import { getAppTool, getAppTools, runAppTool } from '../utils/connectorsApi';
import ConnectorToolForm, { KindBadge } from './ConnectorToolForm';

// A long result comes back cut to a string; show that text as it is
// instead of as one escaped JSON line.
const formatResult = (data) => (
  data?.truncated && typeof data.preview === 'string' ? data.preview : JSON.stringify(data, null, 2)
);

const messageOf = (error, fallback) => error?.response?.data?.message || fallback;

// "GITHUB_CREATE_AN_ISSUE" → "Create an issue"
export const toolLabel = (tool) => {
  if (tool?.name && tool.name !== tool.slug) return tool.name;
  const words = `${tool?.slug || ''}`.split('_').slice(1).join(' ').toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : tool?.slug || 'Tool';
};

// Every tool of one connected app: search them, open one, fill in its
// parameters and run it on your own account.
const ConnectorToolsBrowser = ({ app, onClose }) => {
  const [search, setSearch] = useState('');
  const [list, setList] = useState({ items: [], nextCursor: null, total: 0, loading: true, failed: false });
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const requestRef = useRef(0);

  const load = useCallback(async (term) => {
    const request = requestRef.current + 1;
    requestRef.current = request;
    setList((current) => ({ ...current, loading: true, failed: false }));
    try {
      const page = await getAppTools({ toolkit: app.slug, search: term });
      if (requestRef.current !== request) return;
      setList({ items: page.items || [], nextCursor: page.nextCursor, total: page.total || 0, loading: false, failed: false });
    } catch {
      if (requestRef.current !== request) return;
      setList({ items: [], nextCursor: null, total: 0, loading: false, failed: true });
    }
  }, [app.slug]);

  useEffect(() => {
    const timer = setTimeout(() => load(search.trim()), search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [load, search]);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const loadMore = async () => {
    if (!list.nextCursor) return;
    setLoadingMore(true);
    try {
      const page = await getAppTools({ toolkit: app.slug, search: search.trim(), cursor: list.nextCursor });
      setList((current) => ({ ...current, items: [...current.items, ...(page.items || [])], nextCursor: page.nextCursor }));
    } catch (error) {
      toast.error(messageOf(error, 'Could not load more tools.'));
    } finally {
      setLoadingMore(false);
    }
  };

  const open = async (tool) => {
    setResult(null);
    setSelected({ ...tool, loading: true });
    try {
      setSelected(await getAppTool(tool.slug));
    } catch (error) {
      toast.error(messageOf(error, 'Could not open this tool.'));
      setSelected(null);
    }
  };

  const run = async (args) => {
    if (!selected) return;
    let confirm = false;
    if (selected.kind === 'destructive') {
      confirm = window.confirm(`${toolLabel(selected)} can delete or overwrite data in ${app.name}. Run it?`);
      if (!confirm) return;
    }
    setRunning(true);
    setResult(null);
    try {
      setResult(await runAppTool(selected.slug, args, { confirm }));
    } catch (error) {
      setResult({ ok: false, error: messageOf(error, 'The tool could not run.') });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="connectorToolsOverlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="connectorToolsDialog" role="dialog" aria-modal="true" aria-label={`${app.name} tools`}>
        <header className="connectorToolsHead">
          {selected ? (
            <button type="button" className="connectorToolsIcon" onClick={() => { setSelected(null); setResult(null); }} aria-label="Back to tools">
              <ArrowLeft size={16} />
            </button>
          ) : null}
          <div>
            <strong>{selected ? toolLabel(selected) : `${app.name} tools`}</strong>
            <span>{selected ? selected.slug : `${list.total || app.toolsCount || ''} tools · runs on your connected account`}</span>
          </div>
          <button type="button" className="connectorToolsIcon" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </header>

        {selected ? (
          <div className="connectorToolsBody">
            {selected.loading ? (
              <p className="connectEmpty"><Loader2 size={15} className="spin" /> Loading…</p>
            ) : (
              <>
                <div className="connectorToolIntro">
                  <KindBadge kind={selected.kind} />
                  <p>{selected.description}</p>
                </div>
                <ConnectorToolForm key={selected.slug} tool={selected} onRun={run} running={running} />
                {result ? (
                  <div className={`connectorToolResult ${result.ok ? 'ok' : 'failed'}`}>
                    <strong>{result.ok ? 'Done' : 'Failed'}</strong>
                    {result.ok && result.data?.truncated ? <small>The result was long, so only the start is shown.</small> : null}
                    <pre>{result.ok ? formatResult(result.data) : result.error}</pre>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : (
          <div className="connectorToolsBody">
            <label className="connectorsSearch connectorToolsSearch">
              <Search size={15} />
              <input
                type="search"
                autoFocus
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={`Search ${app.name} tools, e.g. "create issue"`}
              />
            </label>
            {list.loading ? (
              <p className="connectEmpty"><Loader2 size={15} className="spin" /> Loading tools…</p>
            ) : list.failed ? (
              <p className="connectEmpty">Tools couldn't be loaded. Try again in a moment.</p>
            ) : list.items.length ? (
              <ul className="connectorToolList">
                {list.items.map((tool) => (
                  <li key={tool.slug}>
                    <button type="button" onClick={() => open(tool)}>
                      <span className="connectorToolName">
                        <strong>{toolLabel(tool)}</strong>
                        <KindBadge kind={tool.kind} />
                      </span>
                      <span className="connectorToolDescription">{tool.description}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="connectEmpty">No tools match your search.</p>
            )}
            {list.nextCursor && !list.loading ? (
              <button type="button" className="btn-outline connectorToolsLoadMore" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? 'Loading…' : 'Load more tools'}
              </button>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
};

export default ConnectorToolsBrowser;
