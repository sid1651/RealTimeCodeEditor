import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import WorkspaceLayout from '../components/WorkspaceLayout';
import ConnectorToolsBrowser from '../components/ConnectorToolsBrowser';
import { Check, Loader2, Plugs, Search, Sparkles } from '../icons';
import {
  getConnections,
  getConnectorCatalog,
  getConnectorCategories,
  isNotConfigured,
  removeConnection,
  startConnection,
} from '../utils/connectorsApi';

const AppLogo = ({ app }) => {
  const [broken, setBroken] = useState(false);
  if (app.logo && !broken) {
    return <img className="connectorLogo" src={app.logo} alt="" loading="lazy" onError={() => setBroken(true)} />;
  }
  return <span className="connectorLogo connectorLogo--fallback">{(app.name || app.slug || '?')[0].toUpperCase()}</span>;
};

const ConnectorCard = ({ app, connections, busy, onConnect, onDisconnect, onOpenTools }) => {
  const active = connections.filter((item) => item.status === 'ACTIVE');
  const pending = connections.filter((item) => item.status !== 'ACTIVE');
  const installed = active.length > 0;

  return (
    <article className={`connectorCard ${installed ? 'installed' : ''}`}>
      <div className="connectorCardTop">
        <AppLogo app={app} />
        <div className="connectorCardTitle">
          <h3>{app.name}</h3>
          {app.categories?.[0] ? <span className="connectorTag">{app.categories[0]}</span> : null}
        </div>
        {installed ? <span className="connectorInstalled"><Check size={12} /> Installed</span> : null}
      </div>
      <p className="connectorDescription">{app.description || 'No description yet.'}</p>
      <div className="connectorCardFoot">
        <span className="connectMuted">
          {app.toolsCount ? `${app.toolsCount} tools` : ''}
          {pending.length && !installed ? `${app.toolsCount ? ' · ' : ''}Sign-in not finished` : ''}
        </span>
        {installed || pending.length ? (
          <div className="connectorActions">
            {!installed ? (
              <button type="button" className="btn-primary" disabled={busy} onClick={() => onConnect(app)}>Retry</button>
            ) : (
              <button type="button" className="btn-primary" onClick={() => onOpenTools(app)}>Tools</button>
            )}
            <button
              type="button"
              className="btn-outline"
              disabled={busy}
              onClick={() => onDisconnect(app, installed ? active : pending)}
            >
              {installed ? 'Disconnect' : 'Remove'}
            </button>
          </div>
        ) : app.noAuth ? (
          <span className="connectorNote">No sign-in needed</span>
        ) : app.managedAuth === false ? (
          // Composio has no hosted sign-in for this app; it needs our own
          // OAuth app or API key set up in the Composio dashboard first.
          <span className="connectorNote" title="This app needs its own credentials set up by an administrator.">Not available yet</span>
        ) : (
          <button type="button" className="btn-primary" disabled={busy} onClick={() => onConnect(app)}>
            {busy ? <Loader2 size={14} className="spin" /> : null} Connect
          </button>
        )}
      </div>
    </article>
  );
};

const ConnectorsPage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [view, setView] = useState('all');
  const [toolsApp, setToolsApp] = useState(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [categories, setCategories] = useState([]);
  const [catalog, setCatalog] = useState({ items: [], nextCursor: null });
  const [connections, setConnections] = useState({ items: [], toolkits: {} });
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busySlug, setBusySlug] = useState('');
  const returnHandled = useRef(false);

  // Wait for typing to pause before searching.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const refreshConnections = useCallback(async () => {
    try {
      const data = await getConnections();
      setConnections({ items: data.items || [], toolkits: data.toolkits || {} });
      return data.items || [];
    } catch (error) {
      if (isNotConfigured(error)) setConfigured(false);
      return [];
    }
  }, []);

  useEffect(() => {
    refreshConnections();
    getConnectorCategories()
      .then((data) => setCategories(data.items || []))
      .catch((error) => { if (isNotConfigured(error)) setConfigured(false); });
  }, [refreshConnections]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    getConnectorCatalog({ search: query, category })
      .then((data) => { if (!cancelled) setCatalog({ items: data.items || [], nextCursor: data.nextCursor || null }); })
      .catch((error) => {
        if (cancelled) return;
        if (isNotConfigured(error)) setConfigured(false);
        else setFailed(true);
        setCatalog({ items: [], nextCursor: null });
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [query, category]);

  // Back from the app's sign-in: Composio adds ?status=success|failed.
  useEffect(() => {
    if (returnHandled.current) return;
    const params = new URLSearchParams(location.search);
    const slug = params.get('connected');
    if (!slug) return;
    returnHandled.current = true;
    const status = params.get('status');
    navigate('/connectors', { replace: true });
    if (status && status !== 'success') {
      toast.error('The sign-in was cancelled or failed. Try connecting again.');
      return;
    }
    refreshConnections().then((items) => {
      const ok = items.some((item) => item.toolkit === slug && item.status === 'ACTIVE');
      if (ok) toast.success('Connected. Kódikos AI can use it when you mention it in a room.');
      else toast('Still finishing the connection. Refresh in a moment.');
    });
  }, [location.search, navigate, refreshConnections]);

  const byToolkit = useMemo(() => {
    const map = {};
    connections.items.forEach((item) => {
      (map[item.toolkit] = map[item.toolkit] || []).push(item);
    });
    return map;
  }, [connections.items]);

  const installedApps = useMemo(() => {
    const term = query.toLowerCase();
    return Object.keys(byToolkit)
      .map((slug) => connections.toolkits[slug] || catalog.items.find((app) => app.slug === slug) || { slug, name: slug })
      .filter((app) => !term || `${app.name} ${app.slug} ${app.description || ''}`.toLowerCase().includes(term))
      .filter((app) => !category || (app.categories || []).some((name) => name.toLowerCase() === category.toLowerCase()
        || categories.find((item) => item.id === category)?.name === name));
  }, [byToolkit, connections.toolkits, catalog.items, query, category, categories]);

  const activeCount = useMemo(
    () => new Set(connections.items.filter((item) => item.status === 'ACTIVE').map((item) => item.toolkit)).size,
    [connections.items]
  );

  const loadMore = async () => {
    if (!catalog.nextCursor) return;
    setLoadingMore(true);
    try {
      const data = await getConnectorCatalog({ search: query, category, cursor: catalog.nextCursor });
      setCatalog((current) => ({
        items: [...current.items, ...(data.items || []).filter((app) => !current.items.some((item) => item.slug === app.slug))],
        nextCursor: data.nextCursor || null,
      }));
    } catch {
      toast.error('Unable to load more apps.');
    } finally {
      setLoadingMore(false);
    }
  };

  const connect = async (app) => {
    setBusySlug(app.slug);
    try {
      const { redirectUrl } = await startConnection(app.slug);
      // The app's own sign-in page, hosted by Composio. It sends the user
      // back to /connectors when done.
      window.location.assign(redirectUrl);
    } catch (error) {
      toast.error(error?.response?.data?.message || `Unable to connect ${app.name}.`);
      setBusySlug('');
    }
  };

  const disconnect = async (app, items) => {
    if (!window.confirm(`Disconnect ${app.name}? Kódikos AI will no longer be able to use it.`)) return;
    setBusySlug(app.slug);
    try {
      await Promise.all(items.map((item) => removeConnection(item.id)));
      toast.success(`${app.name} disconnected`);
      await refreshConnections();
    } catch {
      toast.error(`Unable to disconnect ${app.name}.`);
    } finally {
      setBusySlug('');
    }
  };

  const shown = view === 'installed' ? installedApps : catalog.items;

  return (
    <WorkspaceLayout active="connectors">
      <div className="workspaceStandalonePage connectorsPage">
        <div className="workspaceStandaloneShell connectorsShell">
          <header className="connectorsHead">
            <div>
              <p className="dashboardEyebrow">Connectors</p>
              <h1>Connect your apps</h1>
              <p>
                Sign in to GitHub, Gmail, Notion, Slack and more. Click Tools on a connected app to run any of its
                tools yourself, or ask Kódikos AI in a room's Connectors tab: “open a GitHub issue for this bug”.
                Anything that changes data waits for your approval.
              </p>
            </div>
            <span className="connectorsHeadIcon" aria-hidden="true"><Plugs size={26} /></span>
          </header>

          {!configured ? (
            <section className="connectCard connectorsEmpty">
              <Sparkles size={22} />
              <h3>Connectors aren't configured on this server</h3>
              <p className="connectEmpty">
                An administrator needs to set <code>COMPOSIO_API_KEY</code> on the server. See the README.
              </p>
            </section>
          ) : (
            <>
              <div className="connectorsToolbar">
                <div className="segmented" role="tablist">
                  <button type="button" role="tab" aria-selected={view === 'all'} className={view === 'all' ? 'active' : ''} onClick={() => setView('all')}>
                    All
                  </button>
                  <button type="button" role="tab" aria-selected={view === 'installed'} className={view === 'installed' ? 'active' : ''} onClick={() => setView('installed')}>
                    Installed {activeCount ? <span className="connectorsCount">{activeCount}</span> : null}
                  </button>
                </div>
                <label className="connectorsSearch">
                  <Search size={15} />
                  <input
                    type="search"
                    placeholder="Search apps"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    aria-label="Search apps"
                  />
                </label>
              </div>

              {categories.length ? (
                <div className="connectorsCategories" role="toolbar" aria-label="Categories">
                  <button type="button" className={!category ? 'active' : ''} onClick={() => setCategory('')}>All categories</button>
                  {categories.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={category === item.id ? 'active' : ''}
                      onClick={() => setCategory(category === item.id ? '' : item.id)}
                    >
                      {item.name}
                    </button>
                  ))}
                </div>
              ) : null}

              {loading && view === 'all' ? (
                <p className="connectEmpty connectorsStatus"><Loader2 size={15} className="spin" /> Loading apps…</p>
              ) : failed && view === 'all' ? (
                <p className="connectEmpty connectorsStatus">The app catalog couldn't be loaded. Try again in a moment.</p>
              ) : shown.length ? (
                <div className="connectorsGrid">
                  {shown.map((app) => (
                    <ConnectorCard
                      key={app.slug}
                      app={app}
                      connections={byToolkit[app.slug] || []}
                      busy={busySlug === app.slug}
                      onConnect={connect}
                      onDisconnect={disconnect}
                      onOpenTools={setToolsApp}
                    />
                  ))}
                </div>
              ) : (
                <p className="connectEmpty connectorsStatus">
                  {view === 'installed'
                    ? 'No apps connected yet. Pick one under All and click Connect.'
                    : 'No apps match your search.'}
                </p>
              )}

              {view === 'all' && catalog.nextCursor && !loading ? (
                <div className="connectorsMore">
                  <button type="button" className="btn-outline" onClick={loadMore} disabled={loadingMore}>
                    {loadingMore ? 'Loading…' : 'Load more apps'}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
      {toolsApp ? <ConnectorToolsBrowser app={toolsApp} onClose={() => setToolsApp(null)} /> : null}
    </WorkspaceLayout>
  );
};

export default ConnectorsPage;
