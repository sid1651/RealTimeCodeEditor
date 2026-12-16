const express = require('express');
const { v4: uuidV4 } = require('uuid');
const { protect } = require('../middleware/authMiddleware');
const Room = require('../models/Room');
const { getComposioClient } = require('../utils/composio');
const { canAccessRoom, roomPath } = require('../mcp/roomService');
const {
  GitHubError,
  LANGUAGES,
  REPO_PATTERN,
  buildRoomCode,
  createGitHub,
  findGitHubConnection,
  isValidBranch,
  parseRepoInput,
  pushFiles,
  readRepository,
  roomToCommitFiles,
  simplifyRepo,
} = require('../utils/githubSync');

// Push a room to GitHub, or make a room from a GitHub repository, with the
// GitHub account the user connected on the Connectors page (through Composio).

const WINDOW_MS = 10 * 60 * 1000;
const ACTIONS_PER_WINDOW = 30;
const LOGIN_TTL_MS = 10 * 60 * 1000;
const NOT_CONNECTED = {
  code: 'github_not_connected',
  message: 'Connect GitHub on the Connectors page first.',
  connectUrl: '/connectors',
};

const getUserId = (user) => user?._id?.toString?.() || user?.id?.toString?.() || '';

const defaultRooms = {
  findByRoomId: (roomId) => Room.findOne({ roomId }),
  create: (doc) => Room.create(doc),
};

const createGitHubSyncRouter = ({
  getClient = getComposioClient,
  auth = protect,
  rooms = defaultRooms,
  now = () => Date.now(),
} = {}) => {
  const router = express.Router();
  const windows = new Map();
  const logins = new Map();

  const allow = (userId) => {
    const current = windows.get(userId);
    if (!current || current.resetAt <= now()) {
      windows.set(userId, { count: 1, resetAt: now() + WINDOW_MS });
      return true;
    }
    if (current.count >= ACTIONS_PER_WINDOW) return false;
    current.count += 1;
    return true;
  };

  // Runs fn(req, res, { gh, userId, connection }) with the user's GitHub.
  const withGitHub = (fn) => async (req, res) => {
    const client = getClient();
    if (!client) {
      return res.status(503).json({ configured: false, message: 'Connectors are not configured on this server.' });
    }
    const userId = getUserId(req.user);
    try {
      const connection = await findGitHubConnection(client, userId);
      if (!connection) return res.status(409).json(NOT_CONNECTED);
      const gh = createGitHub({ client, userId, connectionId: connection.id });
      return await fn(req, res, { gh, userId, connection });
    } catch (error) {
      if (error instanceof GitHubError) {
        // GitHub refused the account: the connection has lost access.
        if (error.status === 401) return res.status(409).json({ ...NOT_CONNECTED, message: 'GitHub access has expired. Reconnect GitHub on the Connectors page.' });
        const status = [400, 403, 404, 409, 413, 422].includes(error.status) ? error.status : 502;
        return res.status(status).json({ message: error.message });
      }
      console.error('[github-sync]', error.message);
      return res.status(502).json({ message: 'GitHub is unavailable right now. Please try again.' });
    }
  };

  router.use(auth);

  router.get('/status', async (req, res) => {
    const client = getClient();
    if (!client) return res.json({ configured: false, connected: false });
    const userId = getUserId(req.user);
    try {
      const connection = await findGitHubConnection(client, userId);
      if (!connection) return res.json({ configured: true, connected: false, connectUrl: '/connectors' });
      const cached = logins.get(userId);
      if (cached && cached.connectionId === connection.id && cached.expiresAt > now()) {
        return res.json({ configured: true, connected: true, login: cached.login });
      }
      const gh = createGitHub({ client, userId, connectionId: connection.id });
      const user = await gh('GET', '/user');
      logins.set(userId, { connectionId: connection.id, login: user?.login || '', expiresAt: now() + LOGIN_TTL_MS });
      return res.json({ configured: true, connected: true, login: user?.login || '' });
    } catch (error) {
      if (error instanceof GitHubError && error.status === 401) {
        return res.json({ configured: true, connected: false, expired: true, connectUrl: '/connectors' });
      }
      console.error('[github-sync]', error.message);
      return res.status(502).json({ message: 'GitHub is unavailable right now. Please try again.' });
    }
  });

  router.get('/repos', withGitHub(async (req, res, { gh }) => {
    const page = Math.min(Math.max(Number.parseInt(req.query.page, 10) || 1, 1), 50);
    const list = await gh('GET', `/user/repos?per_page=100&sort=pushed&page=${page}`);
    const items = (Array.isArray(list) ? list : []).map(simplifyRepo);
    res.json({ items, page, hasMore: items.length === 100 });
  }));

  router.get('/repos/:owner/:repo/branches', withGitHub(async (req, res, { gh }) => {
    const parsed = parseRepoInput(`${req.params.owner}/${req.params.repo}`);
    if (!parsed) return res.status(400).json({ message: 'Not a valid repository.' });
    const base = `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`;
    const info = await gh('GET', base);
    let items = [];
    try {
      const list = await gh('GET', `${base}/branches?per_page=100`);
      items = (Array.isArray(list) ? list : []).map((branch) => branch.name).filter(Boolean);
    } catch (error) {
      // An empty repository has no branches yet.
      if (!(error instanceof GitHubError) || ![404, 409].includes(error.status)) throw error;
    }
    res.json({ repo: simplifyRepo(info), defaultBranch: info?.default_branch || 'main', items });
  }));

  router.post('/rooms/:roomId/push', withGitHub(async (req, res, { gh, userId }) => {
    const room = await rooms.findByRoomId(String(req.params.roomId || '').trim());
    if (!room) return res.status(404).json({ message: 'Room not found.' });
    if (!canAccessRoom(room, userId)) return res.status(403).json({ message: 'You do not have access to this room.' });

    const body = req.body || {};
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
    if (!message) return res.status(400).json({ message: 'Write a commit message.' });
    const branch = typeof body.branch === 'string' ? body.branch.trim() : '';
    if (branch && !isValidBranch(branch)) return res.status(400).json({ message: `"${branch}" is not a valid branch name.` });

    const files = roomToCommitFiles(room);
    if (!files.length) return res.status(400).json({ message: 'This room has no files to push.' });
    if (!allow(userId)) return res.status(429).json({ message: 'Too many GitHub actions. Please wait a few minutes.' });

    let owner;
    let repo;
    let created = null;
    if (body.create) {
      const name = typeof body.create.name === 'string' ? body.create.name.trim() : '';
      if (!REPO_PATTERN.test(name) || name === '.' || name === '..') {
        return res.status(400).json({ message: 'Repository names use letters, numbers, ".", "-" and "_" (up to 100).' });
      }
      const description = typeof body.create.description === 'string' ? body.create.description.trim().slice(0, 350) : '';
      try {
        created = await gh('POST', '/user/repos', {
          name,
          private: body.create.private !== false,
          description: description || undefined,
          // A first commit, so the push can commit on top of it.
          auto_init: true,
        });
      } catch (error) {
        if (error instanceof GitHubError && error.status === 422) {
          return res.status(422).json({ message: `You already have a repository named ${name}, or GitHub refused the name.` });
        }
        throw error;
      }
      owner = created?.owner?.login;
      repo = created?.name || name;
      if (!owner) throw new GitHubError('GitHub did not create the repository.');
    } else {
      const parsed = parseRepoInput(`${body.owner || ''}/${body.repo || ''}`);
      if (!parsed) return res.status(400).json({ message: 'Pick a repository.' });
      ({ owner, repo } = parsed);
    }

    const result = await pushFiles(gh, {
      owner,
      repo,
      branch: branch || created?.default_branch || '',
      message,
      files,
      replace: Boolean(body.replace),
    });
    res.status(created ? 201 : 200).json({ ...result, created: Boolean(created), private: created ? Boolean(created.private) : undefined });
  }));

  router.post('/import', withGitHub(async (req, res, { gh, userId }) => {
    const body = req.body || {};
    const parsed = parseRepoInput(body.repo);
    if (!parsed) return res.status(400).json({ message: 'Enter a GitHub repository, like owner/name or its URL.' });
    const branch = typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : parsed.branch;
    if (branch && !isValidBranch(branch)) return res.status(400).json({ message: `"${branch}" is not a valid branch name.` });
    const language = typeof body.language === 'string' ? body.language : 'auto';
    if (language !== 'auto' && !LANGUAGES.includes(language)) return res.status(400).json({ message: 'Unknown room type.' });
    if (!allow(userId)) return res.status(429).json({ message: 'Too many GitHub actions. Please wait a few minutes.' });

    const imported = await readRepository(gh, { owner: parsed.owner, repo: parsed.repo, branch, language });
    const { code, entry, used } = buildRoomCode(imported.language, imported.files);
    if (!used.length) {
      return res.status(422).json({ message: `Nothing in ${parsed.owner}/${parsed.repo} fits a ${imported.language} room. Pick another room type.` });
    }

    const title = (typeof body.title === 'string' && body.title.trim() ? body.title.trim() : imported.repo).slice(0, 120);
    const room = await rooms.create({
      roomId: uuidV4(),
      title,
      owner: req.user._id,
      collaborators: [{ user: req.user._id, name: req.user.name, email: req.user.email }],
      language: imported.language,
      privacy: 'private',
      template: 'blank',
      code,
    });

    const fileCount = Object.keys(imported.files).length;
    res.status(201).json({
      room: { roomId: room.roomId, title: room.title, language: room.language, path: roomPath(room) },
      source: { owner: imported.owner, repo: imported.repo, branch: imported.branch, commitSha: imported.commitSha },
      language: imported.language,
      entry: entry || null,
      imported: used.length,
      // Files read from the repo that this kind of room can't hold.
      leftOut: fileCount - used.length,
      skipped: imported.stats.skipped + imported.stats.binary.length,
      skippedSecrets: imported.stats.skippedSecrets,
      tooLarge: imported.stats.tooLarge,
    });
  }));

  return router;
};

module.exports = createGitHubSyncRouter();
module.exports.createGitHubSyncRouter = createGitHubSyncRouter;
