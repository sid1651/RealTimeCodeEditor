import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ExternalLink, GitBranch, GithubLogo, Loader2 } from '../icons';
import { getStoredToken } from '../utils/auth';
import {
  errorMessage,
  getGitHubStatus,
  getLastPush,
  importFromGitHub,
  listGitHubBranches,
  listGitHubRepos,
  needsGitHubConnection,
  pushRoomToGitHub,
  saveLastPush,
} from '../utils/githubSyncApi';

// Push a room to GitHub (room topbar) and make a room from a GitHub repo
// (dashboard), with the GitHub account connected on the Connectors page.

const ROOM_TYPES = [
  { value: 'auto', label: 'Detect from the repository' },
  { value: 'react', label: 'React Studio' },
  { value: 'vanilla', label: 'Web (HTML, CSS, JS)' },
  { value: 'python', label: 'Python' },
  { value: 'c', label: 'C' },
  { value: 'cpp', label: 'C++' },
];

const useGitHubStatus = (open) => {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setStatus(null);
    setError('');
    try {
      setStatus(await getGitHubStatus());
    } catch (requestError) {
      setError(errorMessage(requestError, 'Could not reach GitHub. Please try again.'));
    }
  }, []);

  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);

  return { status, error, refresh, setStatus };
};

const useRepos = (enabled) => {
  const [repos, setRepos] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    setLoading(true);
    listGitHubRepos(1)
      .then((data) => { if (!cancelled) setRepos(data.items || []); })
      .catch(() => { if (!cancelled) setRepos([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [enabled]);

  return { repos, loading };
};

const Modal = ({ eyebrow, title, onClose, children }) => (
  <>
    <div className="dashboardModalBackdrop" onClick={onClose} />
    <div className="dashboardModal githubSyncModal" role="dialog" aria-modal="true" aria-label={title}>
      <div className="dashboardModalHead">
        <div>
          <p className="dashboardEyebrow">{eyebrow}</p>
          <h3>{title}</h3>
        </div>
        <button type="button" className="dashboardIconBtn" onClick={onClose} aria-label="Close">×</button>
      </div>
      {children}
    </div>
  </>
);

// Loading, not configured, or not connected; null once GitHub is ready.
const ConnectionGate = ({ status, error, refresh }) => {
  if (error) {
    return (
      <div className="dashboardModalForm">
        <p className="githubSyncNote">{error}</p>
        <button type="button" className="btn-outline" onClick={refresh}>Try again</button>
      </div>
    );
  }
  if (!status) {
    return <p className="githubSyncNote"><Loader2 size={16} className="spin" /> Checking your GitHub connection…</p>;
  }
  if (!status.configured) {
    return <p className="githubSyncNote">Connectors are not set up on this server, so GitHub can't be used here.</p>;
  }
  if (!status.connected) {
    return (
      <div className="dashboardModalForm">
        <p className="githubSyncNote">
          {status.expired
            ? 'Your GitHub access has expired. Reconnect GitHub on the Connectors page, then come back here.'
            : 'Connect your GitHub account on the Connectors page first. It opens in a new tab; come back here when you are done.'}
        </p>
        <a className="btn-primary githubSyncLinkBtn" href="/connectors" target="_blank" rel="noreferrer">
          <GithubLogo size={16} /> Connect GitHub
        </a>
        <button type="button" className="btn-outline" onClick={refresh}>I've connected it, check again</button>
      </div>
    );
  }
  return null;
};

const NotConnectedNotice = ({ onRecheck }) => (
  <p className="githubSyncNote">
    GitHub is no longer connected.{' '}
    <a href="/connectors" target="_blank" rel="noreferrer">Connect it</a>, then{' '}
    <button type="button" className="githubSyncInlineBtn" onClick={onRecheck}>check again</button>.
  </p>
);

// ---------- Push ----------

const slugify = (text) => (text || '')
  .toLowerCase()
  .replace(/[^a-z0-9._-]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 100);

const PushDialog = ({ roomId, roomTitle, onClose }) => {
  const { status, error, refresh } = useGitHubStatus(true);
  const ready = Boolean(status?.connected);
  const { repos, loading: reposLoading } = useRepos(ready);
  const lastPush = useMemo(() => getLastPush(roomId), [roomId]);

  const [mode, setMode] = useState(lastPush ? 'existing' : 'new');
  const [repoName, setRepoName] = useState(lastPush ? `${lastPush.owner}/${lastPush.repo}` : '');
  const [branch, setBranch] = useState(lastPush?.branch || '');
  const [branches, setBranches] = useState([]);
  const [replace, setReplace] = useState(false);
  const [newName, setNewName] = useState(slugify(roomTitle) || 'kodikos-project');
  const [isPrivate, setIsPrivate] = useState(true);
  const [description, setDescription] = useState('');
  const [message, setMessage] = useState('Update from Kódikos');
  const [pushing, setPushing] = useState(false);
  const [result, setResult] = useState(null);
  const [lostConnection, setLostConnection] = useState(false);

  const pushable = useMemo(() => repos.filter((repo) => repo.canPush), [repos]);

  // Pick the most recently pushed repo once the list arrives.
  useEffect(() => {
    if (!repoName && pushable.length) setRepoName(pushable[0].fullName);
  }, [pushable, repoName]);

  useEffect(() => {
    if (mode !== 'existing' || !ready) return undefined;
    const [owner, repo] = repoName.split('/');
    if (!owner || !repo) return undefined;
    let cancelled = false;
    listGitHubBranches(owner, repo)
      .then((data) => {
        if (cancelled) return;
        setBranches(data.items || []);
        setBranch((current) => current || data.defaultBranch || '');
      })
      .catch(() => { if (!cancelled) setBranches([]); });
    return () => { cancelled = true; };
  }, [mode, ready, repoName]);

  const submit = async (event) => {
    event.preventDefault();
    if (!message.trim()) {
      toast.error('Write a commit message.');
      return;
    }
    const payload = { message: message.trim(), branch: branch.trim() || undefined, replace };
    if (mode === 'new') {
      payload.create = { name: newName.trim(), private: isPrivate, description: description.trim() || undefined };
    } else {
      const [owner, repo] = repoName.split('/');
      if (!owner || !repo) {
        toast.error('Pick a repository.');
        return;
      }
      payload.owner = owner;
      payload.repo = repo;
    }
    setPushing(true);
    setResult(null);
    try {
      const data = await pushRoomToGitHub(roomId, payload);
      setResult(data);
      saveLastPush(roomId, { owner: data.owner, repo: data.repo, branch: data.branch });
      toast.success(data.unchanged ? 'Nothing changed since the last commit.' : `Pushed to ${data.owner}/${data.repo}.`);
    } catch (requestError) {
      if (needsGitHubConnection(requestError)) setLostConnection(true);
      toast.error(errorMessage(requestError, 'Push failed. Please try again.'));
    } finally {
      setPushing(false);
    }
  };

  return (
    <Modal eyebrow="GitHub" title="Push to GitHub" onClose={onClose}>
      <ConnectionGate status={status} error={error} refresh={refresh} />
      {ready && result ? (
        <div className="dashboardModalForm">
          <div className="githubSyncResult">
            <p>
              {result.unchanged
                ? <>Nothing changed: <strong>{result.owner}/{result.repo}</strong> on <strong>{result.branch}</strong> already matches this room.</>
                : <>Pushed {result.fileCount} file{result.fileCount === 1 ? '' : 's'} to <strong>{result.owner}/{result.repo}</strong> on <strong>{result.branch}</strong>{result.created ? ' (new repository)' : ''}.</>}
            </p>
            <a href={result.commitUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> View commit {result.commitSha?.slice(0, 7)}</a>
            <a href={result.repoUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open repository</a>
          </div>
          <button type="button" className="btn-outline" onClick={() => { setResult(null); setMode('existing'); setRepoName(`${result.owner}/${result.repo}`); setBranch(result.branch); }}>
            Push again
          </button>
        </div>
      ) : null}
      {ready && !result ? (
        <form className="dashboardModalForm" onSubmit={submit}>
          {status.login ? <p className="githubSyncNote">Signed in to GitHub as <strong>{status.login}</strong>.</p> : null}
          {lostConnection ? <NotConnectedNotice onRecheck={() => { setLostConnection(false); refresh(); }} /> : null}
          <div className="githubSyncTabs" role="tablist">
            <button type="button" role="tab" aria-selected={mode === 'new'} className={mode === 'new' ? 'active' : ''} onClick={() => setMode('new')}>New repository</button>
            <button type="button" role="tab" aria-selected={mode === 'existing'} className={mode === 'existing' ? 'active' : ''} onClick={() => setMode('existing')}>Existing repository</button>
          </div>

          {mode === 'new' ? (
            <>
              <label>
                Repository name
                <input type="text" value={newName} onChange={(event) => setNewName(event.target.value)} maxLength={100} required />
              </label>
              <label>
                Description (optional)
                <input type="text" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={350} />
              </label>
              <label className="githubSyncCheck">
                <input type="checkbox" checked={isPrivate} onChange={(event) => setIsPrivate(event.target.checked)} />
                Private repository
              </label>
            </>
          ) : (
            <>
              <label>
                Repository
                <select value={repoName} onChange={(event) => { setRepoName(event.target.value); setBranch(''); }} disabled={reposLoading}>
                  {reposLoading ? <option value="">Loading your repositories…</option> : null}
                  {!reposLoading && !pushable.length ? <option value="">No repositories you can push to</option> : null}
                  {repoName && !pushable.some((repo) => repo.fullName === repoName) ? <option value={repoName}>{repoName}</option> : null}
                  {pushable.map((repo) => (
                    <option key={repo.fullName} value={repo.fullName}>{repo.fullName}{repo.private ? ' (private)' : ''}</option>
                  ))}
                </select>
              </label>
              <label>
                <span><GitBranch size={14} /> Branch</span>
                <input type="text" list="githubSyncBranches" value={branch} onChange={(event) => setBranch(event.target.value)} placeholder="main" />
                <datalist id="githubSyncBranches">
                  {branches.map((name) => <option key={name} value={name} />)}
                </datalist>
                <small className="githubSyncHint">A branch that doesn't exist yet is created from the default branch.</small>
              </label>
              <label className="githubSyncCheck">
                <input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} />
                Delete files on the branch that aren't in this room
              </label>
            </>
          )}

          <label>
            Commit message
            <textarea className="dashboardModalTextarea" rows={3} value={message} onChange={(event) => setMessage(event.target.value)} maxLength={2000} />
          </label>
          <p className="githubSyncHint">Pushes the room as last saved. Rooms save about a second after each edit.</p>
          <button type="submit" className="btn-primary" disabled={pushing || (mode === 'existing' && !repoName)}>
            {pushing ? <><Loader2 size={16} className="spin" /> Pushing…</> : <><GithubLogo size={16} /> {mode === 'new' ? 'Create repository and push' : 'Push'}</>}
          </button>
        </form>
      ) : null}
    </Modal>
  );
};

export const GitHubPushButton = ({ roomId, roomTitle }) => {
  const [open, setOpen] = useState(false);
  // Pushing uses the signed-in user's own GitHub account.
  if (!roomId || !getStoredToken()) return null;
  return (
    <>
      <button type="button" className="btn-outline editorTopbarBtn" onClick={() => setOpen(true)} title="Push this room to GitHub">
        <GithubLogo size={15} /> <span className="editorTopbarLabel">GitHub</span>
      </button>
      {open ? <PushDialog roomId={roomId} roomTitle={roomTitle} onClose={() => setOpen(false)} /> : null}
    </>
  );
};

// ---------- Import ----------

const ImportDialog = ({ onClose }) => {
  const navigate = useNavigate();
  const { status, error, refresh } = useGitHubStatus(true);
  const ready = Boolean(status?.connected);
  const { repos, loading: reposLoading } = useRepos(ready);
  const [repoInput, setRepoInput] = useState('');
  const [branch, setBranch] = useState('');
  const [branches, setBranches] = useState([]);
  const [language, setLanguage] = useState('auto');
  const [importing, setImporting] = useState(false);
  const [lostConnection, setLostConnection] = useState(false);

  const selected = useMemo(() => {
    const text = repoInput.trim().replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '').replace(/\.git$/i, '');
    const [owner, repo] = text.split('/');
    return owner && repo ? { owner, repo } : null;
  }, [repoInput]);

  useEffect(() => {
    if (!ready || !selected) {
      setBranches([]);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      listGitHubBranches(selected.owner, selected.repo)
        .then((data) => { if (!cancelled) setBranches(data.items || []); })
        .catch(() => { if (!cancelled) setBranches([]); });
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [ready, selected]);

  const submit = async (event) => {
    event.preventDefault();
    if (!repoInput.trim()) {
      toast.error('Pick or paste a repository.');
      return;
    }
    setImporting(true);
    try {
      const data = await importFromGitHub({ repo: repoInput.trim(), branch: branch.trim() || undefined, language });
      const notes = [];
      if (data.leftOut) notes.push(`${data.leftOut} file${data.leftOut === 1 ? '' : 's'} this room type can't hold`);
      if (data.tooLarge?.length) notes.push(`${data.tooLarge.length} too large`);
      if (data.skippedSecrets) notes.push('.env files');
      toast.success(`Imported ${data.imported} file${data.imported === 1 ? '' : 's'} from ${data.source.owner}/${data.source.repo}${notes.length ? ` (left out: ${notes.join(', ')})` : ''}.`, { duration: 6000 });
      onClose();
      navigate(data.room.path);
    } catch (requestError) {
      if (needsGitHubConnection(requestError)) setLostConnection(true);
      toast.error(errorMessage(requestError, 'Import failed. Please try again.'));
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal eyebrow="GitHub" title="Import from GitHub" onClose={importing ? () => {} : onClose}>
      <ConnectionGate status={status} error={error} refresh={refresh} />
      {ready ? (
        <form className="dashboardModalForm" onSubmit={submit}>
          {lostConnection ? <NotConnectedNotice onRecheck={() => { setLostConnection(false); refresh(); }} /> : null}
          <label>
            Repository
            <input
              type="text"
              list="githubSyncRepos"
              value={repoInput}
              onChange={(event) => setRepoInput(event.target.value)}
              placeholder={reposLoading ? 'Loading your repositories…' : 'owner/name or https://github.com/owner/name'}
              autoFocus
            />
            <datalist id="githubSyncRepos">
              {repos.map((repo) => <option key={repo.fullName} value={repo.fullName}>{repo.private ? 'private' : 'public'}</option>)}
            </datalist>
            <small className="githubSyncHint">One of your repositories, or any public one you paste.</small>
          </label>
          <label>
            <span><GitBranch size={14} /> Branch</span>
            <input type="text" list="githubSyncImportBranches" value={branch} onChange={(event) => setBranch(event.target.value)} placeholder="Default branch" />
            <datalist id="githubSyncImportBranches">
              {branches.map((name) => <option key={name} value={name} />)}
            </datalist>
          </label>
          <label>
            Room type
            <select value={language} onChange={(event) => setLanguage(event.target.value)}>
              {ROOM_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
            </select>
          </label>
          <p className="githubSyncHint">
            Rooms hold up to 600 files and 3 MB. Dependencies, build output, lock files and .env files are left out.
          </p>
          <button type="submit" className="btn-primary" disabled={importing}>
            {importing ? <><Loader2 size={16} className="spin" /> Importing…</> : <><GithubLogo size={16} /> Import and open room</>}
          </button>
        </form>
      ) : null}
    </Modal>
  );
};

export const GitHubImportButton = ({ className = 'btn-outline' }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        <GithubLogo size={18} /> Import from GitHub
      </button>
      {open ? <ImportDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
};
