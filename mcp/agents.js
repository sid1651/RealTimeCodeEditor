// Local agents: Claude Code and Codex running on a user's own computer.
//
// The browser can't start programs, so a small helper (agent/kodikos-agent.mjs)
// runs on the user's computer, signed in to their own Claude / ChatGPT accounts
// through the official CLIs. It pairs with Kódikos once (device-code flow), then
// long-polls for work: tasks typed into a room's agent panel, and "sign in"
// requests from the Agents page. While a task runs it posts progress events,
// which are relayed live to everyone in the room. The agent edits the room
// through the MCP connector, so its changes sync like any collaborator's.
//
// State is kept in memory: agents re-register on restart (they poll every few
// seconds) and room task history is short-lived by design.

const crypto = require('crypto');
const express = require('express');
const os = require('os');
const Room = require('../models/Room');
const AgentTask = require('../models/AgentTask');
const { McpToken } = require('../models/McpAuth');
const { protect } = require('../middleware/authMiddleware');
const { createPersonalToken } = require('./oauthProvider');
const { canAccessRoom } = require('./roomService');

const AGENT_CLIENT_ID = 'kodikos-agent';
const TOOLS = ['claude', 'codex'];
const TOOL_LABELS = { claude: 'Claude Code', codex: 'Codex' };
const ONLINE_MS = 45 * 1000;
const POLL_MS = 25 * 1000;
const LINK_TTL_MS = 10 * 60 * 1000;
const MAX_EVENTS = 300;
const MAX_TASKS_PER_ROOM = 20;
// A running task whose helper has been silent this long (and is offline) has
// lost its helper, for example a computer that went to sleep.
const LOST_MS = 2 * 60 * 1000;
const TASK_FIELDS = ['taskId', 'roomId', 'roomTitle', 'roomLanguage', 'roomUrl', 'agentId', 'agentUserId', 'hostname', 'ownerName', 'tool', 'prompt', 'requestedBy', 'requestedById', 'status', 'summary', 'error', 'sessionId', 'cancelRequested', 'events', 'createdAt', 'startedAt', 'finishedAt', 'lastActivityAt'];

const id = (bytes = 12) => crypto.randomBytes(bytes).toString('base64url');
const clip = (value, max) => String(value ?? '').slice(0, max);
const userCodeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newUserCode = () => {
  const pick = () => Array.from(crypto.randomBytes(4), (b) => userCodeAlphabet[b % userCodeAlphabet.length]).join('');
  return `${pick()}-${pick()}`;
};

const sanitizeTools = (tools = {}) => Object.fromEntries(TOOLS.map((tool) => {
  const info = tools[tool] || {};
  return [tool, {
    installed: Boolean(info.installed),
    loggedIn: Boolean(info.loggedIn),
    account: clip(info.account, 120) || null,
    plan: clip(info.plan, 60) || null,
    version: clip(info.version, 40) || null,
    signingIn: Boolean(info.signingIn),
  }];
}));

const passThrough = (req, res, next) => next();

// limiters: from utils/rateLimit.js. The helper's long-poll and progress
// events get a high ceiling (agentHelper) that normal use never reaches;
// pairing and task creation get tighter ones.
const createAgentHub = ({ io, provider, mcpUrl, appUrl, limiters = {} }) => {
  const limit = (name) => limiters[name] || passThrough;
  const links = new Map(); // deviceCode → { userCode, hostname, expiresAt, status, userId, token }
  const agents = new Map(); // agentId → agent
  const roomTasks = new Map(); // roomId → [task]
  const tasks = new Map(); // taskId → task (a cache; the database has them all)
  const hubStartedAt = Date.now();
  const saveTimers = new Map();

  const isOnline = (agent) => Date.now() - agent.lastSeen < ONLINE_MS;

  // ----- Tasks in the database, so a restart does not lose them -----
  const saveTask = (task, { now = false } = {}) => {
    task.lastActivityAt = new Date();
    clearTimeout(saveTimers.get(task.taskId));
    const write = () => {
      saveTimers.delete(task.taskId);
      const doc = Object.fromEntries(TASK_FIELDS.filter((key) => task[key] !== undefined).map((key) => [key, task[key]]));
      AgentTask.updateOne({ taskId: task.taskId }, { $set: doc }, { upsert: true })
        .catch((error) => console.error(`Could not save agent task ${task.taskId}:`, error.message));
    };
    if (now) write();
    else saveTimers.set(task.taskId, setTimeout(write, 1000));
  };

  const cacheTask = (doc) => {
    if (tasks.has(doc.taskId)) return tasks.get(doc.taskId);
    const { _id, ...rest } = doc;
    const task = { ...rest, agentUserId: String(doc.agentUserId), events: doc.events || [] };
    tasks.set(task.taskId, task);
    return task;
  };

  const getTask = async (taskId) => {
    if (tasks.has(taskId)) return tasks.get(taskId);
    const doc = await AgentTask.findOne({ taskId: String(taskId) }).lean();
    return doc ? cacheTask(doc) : null;
  };

  const roomTaskList = async (roomId) => {
    if (!roomTasks.has(roomId)) {
      const docs = await AgentTask.find({ roomId }).sort({ createdAt: -1 }).limit(MAX_TASKS_PER_ROOM).lean();
      if (!roomTasks.has(roomId)) roomTasks.set(roomId, docs.reverse().map(cacheTask));
    }
    const list = roomTasks.get(roomId);
    list.forEach((task) => {
      if (task.status !== 'running') return;
      const agent = agents.get(task.agentId);
      const quietFor = Date.now() - new Date(task.lastActivityAt || task.startedAt || task.createdAt).getTime();
      if ((!agent || !isOnline(agent)) && Date.now() - hubStartedAt > LOST_MS && quietFor > LOST_MS) {
        finishTask(task, { status: 'failed', error: `Lost contact with ${task.hostname}. Start the helper there, then send the task again.` });
      }
    });
    return list;
  };

  const publicAgent = (agent, viewerId) => ({
    agentId: agent.agentId,
    hostname: agent.hostname,
    platform: agent.platform,
    ownerName: agent.ownerName,
    mine: String(agent.userId) === String(viewerId),
    online: isOnline(agent),
    share: agent.share,
    enabled: agent.enabled,
    tools: agent.tools,
    busy: Boolean(agent.runningTaskId),
    lastSeen: new Date(agent.lastSeen),
  });

  const publicTask = (task) => ({
    taskId: task.taskId,
    roomId: task.roomId,
    agentId: task.agentId,
    tool: task.tool,
    toolLabel: TOOL_LABELS[task.tool],
    hostname: task.hostname,
    ownerName: task.ownerName,
    prompt: task.prompt,
    requestedBy: task.requestedBy,
    status: task.status,
    summary: task.summary,
    error: task.error,
    createdAt: task.createdAt,
    finishedAt: task.finishedAt,
    events: task.events,
  });

  const broadcastTask = (task) => {
    io.of('/js').to(task.roomId).emit('agent-task', publicTask(task));
  };

  const wake = (agent) => {
    const waiter = agent.waiter;
    agent.waiter = null;
    if (waiter) waiter();
  };

  const nextCommand = (agent) => {
    if (agent.commands.length) return agent.commands.shift();
    if (agent.runningTaskId) return null;
    const task = agent.queue.shift();
    if (!task) return null;
    agent.runningTaskId = task.taskId;
    task.status = 'running';
    task.startedAt = new Date();
    saveTask(task, { now: true });
    broadcastTask(task);
    // Resume the same Claude Code conversation for follow-ups in this room.
    const sessionId = agent.sessions.get(`${task.roomId}:${task.tool}`) || null;
    return {
      type: 'task',
      task: { taskId: task.taskId, roomId: task.roomId, tool: task.tool, prompt: task.prompt, requestedBy: task.requestedBy, roomTitle: task.roomTitle, roomLanguage: task.roomLanguage, roomUrl: task.roomUrl, sessionId },
    };
  };

  // ----- Auth for the helper: a personal token issued to "Kódikos agent" -----
  const agentAuth = async (req, res, next) => {
    try {
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : '';
      const info = await provider.verifyAccessToken(token);
      if (info.clientId !== AGENT_CLIENT_ID) throw new Error('Not an agent token');
      req.agentUserId = info.extra.userId;
      req.agentTokenId = info.extra.tokenId;
      return next();
    } catch {
      return res.status(401).json({ message: 'This computer is no longer connected. Run the helper again to reconnect.' });
    }
  };

  const ownAgent = (req, res) => {
    const agent = agents.get(req.params.agentId || req.query.agentId || req.body?.agentId);
    if (!agent || String(agent.userId) !== String(req.agentUserId)) {
      res.status(404).json({ message: 'Unknown agent. Say hello first.', rehello: true });
      return null;
    }
    agent.lastSeen = Date.now();
    return agent;
  };

  const router = express.Router();
  router.use(express.json({ limit: '1mb' }));

  // ----- Pairing (device-code flow) -----
  router.post('/link/start', limit('agentLink'), (req, res) => {
    const deviceCode = id(24);
    const userCode = newUserCode();
    links.set(deviceCode, {
      userCode,
      hostname: clip(req.body?.hostname, 80) || 'A computer',
      platform: clip(req.body?.platform, 40),
      expiresAt: Date.now() + LINK_TTL_MS,
      status: 'pending',
    });
    res.json({
      deviceCode,
      userCode,
      verifyUrl: `${appUrl()}/agents/link?code=${encodeURIComponent(userCode)}`,
      interval: 3,
      expiresIn: LINK_TTL_MS / 1000,
    });
  });

  const findLink = (userCode) => [...links.entries()].find(([, link]) => link.userCode === String(userCode || '').toUpperCase() && link.expiresAt > Date.now());

  router.get('/link/:userCode', protect, (req, res) => {
    const found = findLink(req.params.userCode);
    if (!found) return res.status(404).json({ message: 'This code has expired. Run the helper again for a new one.' });
    const [, link] = found;
    return res.json({ hostname: link.hostname, platform: link.platform, status: link.status });
  });

  router.post('/link/:userCode/approve', protect, async (req, res) => {
    const found = findLink(req.params.userCode);
    if (!found) return res.status(404).json({ message: 'This code has expired. Run the helper again for a new one.' });
    const [, link] = found;
    if (link.status !== 'pending') return res.status(409).json({ message: 'This computer is already connected.' });
    if (req.body?.approve === false) {
      link.status = 'denied';
      return res.json({ ok: true });
    }
    const { token } = await createPersonalToken({
      userId: req.user._id,
      name: `Agent on ${link.hostname}`,
      days: 365,
      clientId: AGENT_CLIENT_ID,
      clientName: 'Kódikos agent',
    });
    Object.assign(link, { status: 'approved', userId: req.user._id, userName: req.user.name, token });
    return res.json({ ok: true });
  });

  router.post('/link/poll', limit('agentLinkPoll'), (req, res) => {
    const link = links.get(req.body?.deviceCode);
    if (!link || link.expiresAt < Date.now() || link.collected) return res.status(410).json({ status: 'expired' });
    if (link.status === 'pending') return res.json({ status: 'pending' });
    // Keep the used code until it times out, so reopening the link says
    // "already connected" instead of "expired". The token is handed out once.
    const { token } = link;
    Object.assign(link, { collected: true, token: null });
    if (link.status === 'denied') return res.json({ status: 'denied' });
    return res.json({ status: 'approved', token, userName: link.userName, mcpUrl: mcpUrl.href, appUrl: appUrl() });
  });

  // ----- Helper ↔ server -----
  router.post('/agent/hello', agentAuth, limit('agentHelper'), async (req, res) => {
    const askedId = typeof req.body?.agentId === 'string' && /^agt_[A-Za-z0-9_-]{6,40}$/.test(req.body.agentId) ? req.body.agentId : null;
    const known = askedId ? agents.get(askedId) : null;
    const knownIsMine = Boolean(known) && String(known.userId) === String(req.agentUserId);
    // After a server restart the helper still has its id. Keep it, so the
    // tasks it was given find it again (unless the id belongs to someone else).
    let agentId = `agt_${id(9)}`;
    if (knownIsMine) agentId = known.agentId;
    else if (askedId && !known && !(await AgentTask.exists({ agentId: askedId, agentUserId: { $ne: req.agentUserId } }))) agentId = askedId;

    const user = await require('../models/User').findById(req.agentUserId).select('name').lean();
    const agent = knownIsMine ? known : {
      agentId,
      userId: req.agentUserId,
      queue: [],
      commands: [],
      sessions: new Map(),
      runningTaskId: null,
      waiter: null,
      share: true,
      enabled: { claude: true, codex: true },
    };
    Object.assign(agent, {
      hostname: clip(req.body?.hostname, 80) || os.hostname(),
      platform: clip(req.body?.platform, 40),
      ownerName: user?.name || 'Someone',
      tools: sanitizeTools(req.body?.tools),
      lastSeen: Date.now(),
    });

    if (!knownIsMine && agentId === askedId) {
      // The server forgot this helper (it restarted): put back its waiting
      // tasks and the Claude Code conversations to resume.
      const open = await AgentTask.find({ agentId, status: { $in: ['queued', 'running'] } }).sort({ createdAt: 1 }).lean();
      open.map(cacheTask).forEach((task) => {
        if (task.status === 'queued' && !agent.queue.some((item) => item.taskId === task.taskId)) agent.queue.push(task);
      });
      const recent = await AgentTask.find({ agentId, sessionId: { $nin: [null, ''] } }).sort({ createdAt: -1 }).limit(20).select('roomId tool sessionId').lean();
      recent.reverse().forEach((doc) => agent.sessions.set(`${doc.roomId}:${doc.tool}`, doc.sessionId));
    }

    // The helper says which task it is still running, if any. Any other task
    // marked running on this computer was lost when the helper restarted.
    const runningNow = typeof req.body?.runningTaskId === 'string' ? req.body.runningTaskId : null;
    agent.runningTaskId = null;
    [...tasks.values()].filter((task) => task.agentId === agentId && task.status === 'running').forEach((task) => {
      if (task.taskId === runningNow) agent.runningTaskId = task.taskId;
      else finishTask(task, { status: 'failed', error: 'The helper restarted while this task was running.' });
    });

    agents.set(agentId, agent);
    res.json({ agentId, mcpUrl: mcpUrl.href, appUrl: appUrl(), ownerName: agent.ownerName });
  });

  router.post('/agent/status', agentAuth, limit('agentHelper'), (req, res) => {
    const agent = ownAgent(req, res);
    if (!agent) return;
    agent.tools = sanitizeTools(req.body?.tools);
    res.json({ ok: true });
  });

  router.get('/agent/next', agentAuth, limit('agentHelper'), (req, res) => {
    const agent = ownAgent(req, res);
    if (!agent) return;
    const immediate = nextCommand(agent);
    if (immediate) return res.json({ command: immediate });

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      agent.lastSeen = Date.now();
      res.json({ command: nextCommand(agent) });
    };
    const timer = setTimeout(finish, POLL_MS);
    wake(agent); // only one waiter per agent: release an older poll
    agent.waiter = finish;
    req.on('close', () => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        if (agent.waiter === finish) agent.waiter = null;
      }
    });
    return undefined;
  });

  const finishTask = (task, { status, summary, error }) => {
    task.status = status;
    task.summary = summary ? clip(summary, 6000) : task.summary;
    task.error = error ? clip(error, 2000) : task.error;
    task.finishedAt = new Date();
    const agent = agents.get(task.agentId);
    if (agent && agent.runningTaskId === task.taskId) agent.runningTaskId = null;
    saveTask(task, { now: true });
    broadcastTask(task);
    if (agent) wake(agent);
  };

  router.post('/agent/tasks/:taskId/events', agentAuth, limit('agentHelper'), async (req, res) => {
    const task = await getTask(req.params.taskId);
    if (!task || String(task.agentUserId) !== String(req.agentUserId)) return res.status(404).json({ message: 'Unknown task', unknownTask: true });
    const agent = agents.get(task.agentId);
    if (agent) {
      agent.lastSeen = Date.now();
      if (!req.body?.done && !agent.runningTaskId) agent.runningTaskId = task.taskId;
    }
    // A result that arrives after the task was given up on still counts.
    if (!req.body?.done && task.status === 'failed' && task.error?.startsWith('Lost contact')) {
      task.status = 'running';
      task.error = undefined;
      task.finishedAt = undefined;
    }

    const incoming = Array.isArray(req.body?.events) ? req.body.events.slice(0, 50) : [];
    incoming.forEach((event) => {
      const type = ['text', 'tool', 'status'].includes(event?.type) ? event.type : 'text';
      task.events.push({ type, text: clip(event.text, 4000), tool: clip(event.tool, 60) || undefined, at: new Date() });
    });
    if (task.events.length > MAX_EVENTS) task.events = task.events.slice(-MAX_EVENTS);
    if (req.body?.sessionId) {
      task.sessionId = clip(req.body.sessionId, 120);
      if (agent) agent.sessions.set(`${task.roomId}:${task.tool}`, task.sessionId);
    }

    if (req.body?.done) {
      finishTask(task, {
        status: req.body.done === 'cancelled' ? 'cancelled' : req.body.done === 'failed' ? 'failed' : 'done',
        summary: req.body.summary,
        error: req.body.error,
      });
    } else {
      saveTask(task);
      if (incoming.length) broadcastTask(task);
    }
    // The server restarted mid-task and no longer knows this computer: ask the
    // helper to say hello again so it shows up in rooms.
    return res.json({ cancel: task.cancelRequested === true, rehello: !agent });
  });

  // ----- Agents page -----
  router.get('/mine', protect, (req, res) => {
    const mine = [...agents.values()].filter((agent) => String(agent.userId) === String(req.user._id));
    res.json({ agents: mine.map((agent) => publicAgent(agent, req.user._id)) });
  });

  const myAgent = (req, res) => {
    const agent = agents.get(req.params.agentId);
    if (!agent || String(agent.userId) !== String(req.user._id)) {
      res.status(404).json({ message: 'That computer is not connected.' });
      return null;
    }
    return agent;
  };

  router.patch('/mine/:agentId', protect, (req, res) => {
    const agent = myAgent(req, res);
    if (!agent) return;
    if (typeof req.body?.share === 'boolean') agent.share = req.body.share;
    TOOLS.forEach((tool) => {
      if (typeof req.body?.enabled?.[tool] === 'boolean') agent.enabled[tool] = req.body.enabled[tool];
    });
    res.json({ agent: publicAgent(agent, req.user._id) });
  });

  // "Sign in" / "Sign out" / "Check again" on the Agents page run on that computer.
  router.post('/mine/:agentId/command', protect, (req, res) => {
    const agent = myAgent(req, res);
    if (!agent) return;
    const type = req.body?.type;
    const tool = req.body?.tool;
    if (!['signin', 'signout', 'refresh'].includes(type) || (type !== 'refresh' && !TOOLS.includes(tool))) {
      return res.status(400).json({ message: 'Unknown command.' });
    }
    agent.commands.push({ type, tool });
    wake(agent);
    return res.json({ ok: true });
  });

  router.delete('/mine/:agentId', protect, async (req, res) => {
    const agent = myAgent(req, res);
    if (!agent) return;
    agent.commands.push({ type: 'disconnect' });
    wake(agent);
    agents.delete(agent.agentId);
    res.json({ ok: true });
  });

  // Revoke every helper token (also stops helpers that are offline right now).
  router.delete('/tokens', protect, async (req, res) => {
    const result = await McpToken.updateMany(
      { user: req.user._id, clientId: AGENT_CLIENT_ID, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    [...agents.values()].filter((agent) => String(agent.userId) === String(req.user._id)).forEach((agent) => agents.delete(agent.agentId));
    res.json({ revoked: result.modifiedCount });
  });

  // ----- Rooms -----
  const loadRoom = async (req, res) => {
    const room = await Room.findOne({ roomId: req.params.roomId }).select('roomId title language owner privacy collaborators interview').lean();
    if (!room || !canAccessRoom(room, String(req.user._id))) {
      res.status(404).json({ message: 'Room not found.' });
      return null;
    }
    return room;
  };

  const agentsForRoom = (room, viewerId) => [...agents.values()].filter((agent) => (
    isOnline(agent)
    && canAccessRoom(room, String(agent.userId))
    && (String(agent.userId) === String(viewerId) || agent.share)
  ));

  router.get('/rooms/:roomId', protect, async (req, res) => {
    const room = await loadRoom(req, res);
    if (!room) return;
    res.json({
      agents: agentsForRoom(room, req.user._id).map((agent) => publicAgent(agent, req.user._id)),
      tasks: (await roomTaskList(room.roomId)).map(publicTask),
    });
  });

  router.post('/rooms/:roomId/tasks', protect, limit('agentTasks'), async (req, res) => {
    const room = await loadRoom(req, res);
    if (!room) return;
    const prompt = clip(req.body?.prompt, 8000).trim();
    const tool = req.body?.tool;
    if (!prompt) return res.status(400).json({ message: 'Tell the agent what to do.' });
    if (!TOOLS.includes(tool)) return res.status(400).json({ message: 'Choose Claude Code or Codex.' });

    const agent = agentsForRoom(room, req.user._id).find((item) => item.agentId === req.body?.agentId);
    if (!agent) return res.status(404).json({ message: 'That agent is offline. Start the helper on that computer.' });
    if (!agent.enabled[tool]) return res.status(409).json({ message: `${TOOL_LABELS[tool]} is turned off on ${agent.hostname}.` });
    if (!agent.tools[tool]?.installed) return res.status(409).json({ message: `${TOOL_LABELS[tool]} isn't installed on ${agent.hostname}.` });
    if (!agent.tools[tool]?.loggedIn) return res.status(409).json({ message: `${TOOL_LABELS[tool]} isn't signed in on ${agent.hostname}. Sign in from the Agents page.` });

    const task = {
      taskId: `tsk_${id(9)}`,
      roomId: room.roomId,
      roomTitle: room.title || 'Untitled room',
      roomLanguage: room.language,
      roomUrl: `${appUrl()}${req.body?.roomPath && String(req.body.roomPath).startsWith('/') ? clip(req.body.roomPath, 200) : ''}`,
      agentId: agent.agentId,
      agentUserId: agent.userId,
      hostname: agent.hostname,
      ownerName: agent.ownerName,
      tool,
      prompt,
      requestedBy: clip(req.body?.username, 60).trim() || req.user.name || 'Someone',
      requestedById: req.user._id,
      status: 'queued',
      events: [],
      createdAt: new Date(),
    };
    const earlier = await roomTaskList(room.roomId);
    tasks.set(task.taskId, task);
    saveTask(task, { now: true });
    const list = [...earlier, task].slice(-MAX_TASKS_PER_ROOM);
    roomTasks.set(room.roomId, list);
    agent.queue.push(task);
    broadcastTask(task);
    wake(agent);
    return res.status(201).json({ task: publicTask(task) });
  });

  router.post('/rooms/:roomId/tasks/:taskId/cancel', protect, limit('agentTasks'), async (req, res) => {
    const room = await loadRoom(req, res);
    if (!room) return;
    const task = await getTask(req.params.taskId);
    if (!task || task.roomId !== room.roomId) return res.status(404).json({ message: 'Task not found.' });
    if (task.status === 'queued') {
      const agent = agents.get(task.agentId);
      if (agent) agent.queue = agent.queue.filter((item) => item.taskId !== task.taskId);
      finishTask(task, { status: 'cancelled' });
    } else if (task.status === 'running') {
      task.cancelRequested = true;
      task.events.push({ type: 'status', text: 'Stopping…', at: new Date() });
      saveTask(task, { now: true });
      broadcastTask(task);
    }
    return res.json({ task: publicTask(task) });
  });

  // Clean up expired pairing codes and long-gone agents.
  setInterval(() => {
    const now = Date.now();
    links.forEach((link, code) => { if (link.expiresAt < now) links.delete(code); });
    agents.forEach((agent, agentId) => {
      if (now - agent.lastSeen > 24 * 60 * 60 * 1000) agents.delete(agentId);
    });
    tasks.forEach((task, taskId) => {
      if (task.finishedAt && now - task.finishedAt.getTime() > 6 * 60 * 60 * 1000) tasks.delete(taskId);
    });
  }, 60 * 1000).unref();

  return { router, AGENT_CLIENT_ID };
};

module.exports = { createAgentHub, AGENT_CLIENT_ID };
