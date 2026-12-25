// Node 18 (the version this app pins) has no global Web Crypto; the MCP
// server library calls crypto.randomUUID(). Newer Node versions already have it.
if (!globalThis.crypto) {
  globalThis.crypto = require('node:crypto').webcrypto;
}

const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');
const { Server } = require('socket.io');
require('dotenv').config();

const connectDB = require('./config/db');
const authRoutes = require('./routes/authRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const roomRoutes = require('./routes/roomRoutes');
const aiRoutes = require('./routes/aiRoutes');
const connectorRoutes = require('./routes/connectorRoutes');
const githubSyncRoutes = require('./routes/githubSyncRoutes');
const interviewRoutes = require('./routes/interviewRoutes');
const interviewLive = require('./utils/interviewLive');
const Room = require('./models/Room');
const User = require('./models/User');
const { createNotification } = require('./utils/notificationService');
const ACTIONS = require('./src/Actions');
const { mountMcp } = require('./mcp');
const { executeCode } = require('./utils/executeCode');
const previewLogs = require('./mcp/previewLogs');
const { getTemplateCode, ensureComponentCode, canAccessRoom } = require('./controllers/roomController');
const { createRegistryRouter } = require('./routes/registryRoutes');
const { getAdapterClient, getRedisClient, isRedisEnabled, waitForRedis } = require('./utils/redis');
const { mountStaticSite } = require('./utils/staticSite');
const { getRateLimiters } = require('./utils/rateLimit');
const { createCodeChangeThrottle } = require('./utils/socketThrottle');
const { registerRoomTests } = require('./utils/roomTests');
const { createLiveDocs } = require('./utils/liveDocs');
const { createInterviewCalls } = require('./utils/interviewCalls');
const { createSocketIdentity } = require('./utils/socketIdentity');
const { createRoomAdmissions } = require('./utils/roomAdmissions');

const app = express();
const server = http.createServer(app);

const allowedOrigins = [
  process.env.CLIENT_URL,
  process.env.FRONTEND_URL,
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5001',
  'http://127.0.0.1:5001',
].filter(Boolean);

// Recovery: when a connection drops for up to two minutes, Socket.IO keeps
// the events the user missed and replays them on reconnect, with the same
// socket id and rooms. Longer gaps fall back to a fresh join (see the
// client's src/utils/roomConnection.js).
const RECOVERY_WINDOW_MS = Number(process.env.SOCKET_RECOVERY_MS) || 2 * 60 * 1000;

const io = new Server(server, {
  maxHttpBufferSize: 8e6,
  connectionStateRecovery: {
    maxDisconnectionDuration: RECOVERY_WINDOW_MS,
    skipMiddlewares: true,
  },
  // Compress large messages (whole files) on WebSocket connections.
  perMessageDeflate: { threshold: 1024 },
  cors: {
    origin: allowedOrigins.length ? allowedOrigins : '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  },
});

const corsOptions = {
  origin: allowedOrigins.length ? allowedOrigins : '*',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 200,
};

// The MCP connector mounts first: its OAuth and /mcp endpoints are called by
// AI clients from any origin and set their own CORS headers.
const PORT = process.env.SERVER_PORT || process.env.PORT || 5000;
// Behind a hosting proxy (Render, Vercel…) trust its X-Forwarded-* headers, so
// rate limits and the MCP connector see the real client IP and HTTPS. Render
// sets RENDER=true; TRUST_PROXY=0 turns this off, another number sets the hops.
if (process.env.TRUST_PROXY !== undefined && process.env.TRUST_PROXY !== '') {
  const hops = Number(process.env.TRUST_PROXY);
  app.set('trust proxy', Number.isFinite(hops) ? hops : 1);
} else if (process.env.RENDER || process.env.PUBLIC_SERVER_URL?.startsWith('https://')) {
  app.set('trust proxy', 1);
}

// Redis (only when REDIS_URL is set): shares Socket.IO rooms and broadcasts
// between server instances, and holds the rate-limit counters. The Streams
// adapter keeps connection state recovery working. Without REDIS_URL the
// server runs as a single instance with everything in memory.
const redis = getAdapterClient();
if (redis) {
  const { createAdapter } = require('@socket.io/redis-streams-adapter');
  io.adapter(createAdapter(redis, {
    streamName: process.env.REDIS_STREAM_NAME || 'kodikos:socket.io',
    maxLen: Number(process.env.REDIS_STREAM_MAX_LEN) || 10000,
  }));
}

const limiters = getRateLimiters();

// OAuth endpoints for MCP clients (registered by mountMcp below).
app.post(['/register', '/token', '/revoke'], limiters.oauth);
app.all('/authorize', limiters.oauth);

// Shared documents of the files open in editors (see utils/liveDocs.js).
const liveDocs = createLiveDocs({
  io,
  canEdit: (socket, roomId) => {
    const info = userSocketMap[socket.id];
    return Boolean(info) && info.role !== 'spectator' && !interviewLive.blocksEdit(roomId, info.userId);
  },
});
const { apiRouter: mcpApiRouter, agentsRouter } = mountMcp({ app, io, liveDocs, port: PORT, getTemplateCode, limiters });

app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));
// React Studio rooms can hold whole imported projects (up to ~3 MB of source).
app.use(express.json({ limit: '8mb' }));
mountStaticSite(app, path.join(__dirname, 'build'));

app.use('/api', limiters.api);
app.use([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/google',
  '/api/auth/github',
  '/api/auth/verify-registration-otp',
  '/api/auth/resend-registration-otp',
  '/api/auth/password',
], limiters.auth);

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.use('/api/auth', authRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/connectors', connectorRoutes);
app.use('/api/github', githubSyncRoutes);
app.use('/api/interviews', interviewRoutes);
app.use('/api/mcp', mcpApiRouter);
app.use('/api/agents', agentsRouter);
app.use('/api/registry', createRegistryRouter({
  Room,
  ensureComponentCode,
  siteUrl: process.env.PUBLIC_SITE_URL || 'https://kodikos.onrender.com',
}));

// Code runs cost money on onlinecompiler.io.
app.post('/api/execute', limiters.execute, limiters.executeDaily, async (req, res) => {
  const { status, body } = await executeCode(req.body || {});
  res.status(status).json(body);
});

app.use('/api', (req, res) => {
  res.status(404).json({
    message: 'API route not found.',
    method: req.method,
    path: req.originalUrl,
  });
});

interviewLive.init(io);

const userSocketMap = {};
// No prototype: room ids come from the browser and may be any text.
const roomStateMap = Object.create(null);
const interviewCalls = createInterviewCalls({ io, live: interviewLive, getInfo: (socketId) => userSocketMap[socketId] });
// Who a socket was, kept for a while after it drops so a recovered
// connection can be restored without asking the leader again.
const droppedSocketInfo = new Map();
const admissions = createRoomAdmissions({ Room });
const identifySocket = createSocketIdentity({ User });
// Connections for a room's HTML, CSS or presence that arrived before the same
// person was let into the room itself: socket id -> { socket, namespace, join }.
const waitingForRoom = new Map();

setInterval(() => {
  const now = Date.now();
  droppedSocketInfo.forEach((entry, socketId) => {
    if (now - entry.at > RECOVERY_WINDOW_MS) droppedSocketInfo.delete(socketId);
  });
  admissions.prune();
}, 60 * 1000).unref();

function getNamespaceAdapterRoom(namespace, roomId) {
  return io.of(namespace).adapter.rooms.get(roomId);
}

function getAllConnectedClients(roomId, namespace) {
  return Array.from(getNamespaceAdapterRoom(namespace, roomId) || []).flatMap((socketId) => {
    const info = userSocketMap[socketId];
    if (!info) {
      return [];
    }

    return [{
      socketId,
      username: info.username,
      role: info.role,
      participantId: info.participantId,
      isLeader: info.isLeader,
      userId: info.userId,
    }];
  });
}

function getRoomState(roomId) {
  if (!roomStateMap[roomId]) {
    roomStateMap[roomId] = {
      leaderParticipantId: null,
      leaderUserId: null,
      ownerUserId: null,
      // Roles the leader gave out, by account, so reloading does not undo them.
      roles: new Map(),
      pendingClients: [],
      leaderReconnectTimer: null,
    };
  }

  return roomStateMap[roomId];
}

// The leader is one tab of one account. Tab ids are visible to everyone in the
// room, so the id alone proves nothing.
function isRoomLeader(roomState, person) {
  return Boolean(person?.userId && roomState?.leaderParticipantId
    && person.participantId === roomState.leaderParticipantId
    && person.userId === roomState.leaderUserId);
}

function setRoomLeader(roomState, person) {
  roomState.leaderParticipantId = person ? person.participantId : null;
  roomState.leaderUserId = person ? person.userId : null;
}

function getPendingClients(roomId) {
  return getRoomState(roomId).pendingClients;
}

function emitJoinRequest(roomId) {
  const roomState = getRoomState(roomId);
  const clients = getAllConnectedClients(roomId, '/js');
  const leader = clients.find((client) => isRoomLeader(roomState, client) && client.isLeader);

  if (!leader) {
    return;
  }

  io.of('/js').to(leader.socketId).emit(ACTIONS.JOIN_REQUEST, {
    pendingClients: roomState.pendingClients,
  });
}

function broadcastRoomSnapshot(roomId, trigger = {}) {
  const clients = getAllConnectedClients(roomId, '/js');
  const pendingClients = getPendingClients(roomId);

  clients.forEach(({ socketId: clientId }) => {
    io.of('/js').to(clientId).emit(ACTIONS.JOINED, {
      clients,
      pendingClients,
      ...trigger,
    });
  });
}

function promoteNextLeader(roomId) {
  const roomState = roomStateMap[roomId];
  if (!roomState) {
    return;
  }

  const clients = getAllConnectedClients(roomId, '/js');
  // In an interview room nobody but the interviewer leads.
  const nextLeader = interviewLive.isInterview(roomId)
    ? clients.find((client) => interviewLive.isInterviewer(roomId, client.userId))
    : clients.find((client) => client.userId === roomState.ownerUserId) || clients[0];

  setRoomLeader(roomState, nextLeader);

  clients.forEach((client) => {
    const info = userSocketMap[client.socketId];
    if (info) {
      info.isLeader = isRoomLeader(roomState, client);
    }
  });
}

function cancelLeaderPromotion(roomState) {
  if (roomState?.leaderReconnectTimer) {
    clearTimeout(roomState.leaderReconnectTimer);
    roomState.leaderReconnectTimer = null;
  }
}

function scheduleLeaderPromotion(roomId) {
  const roomState = roomStateMap[roomId];
  if (!roomState || roomState.leaderReconnectTimer) {
    return;
  }

  roomState.leaderReconnectTimer = setTimeout(() => {
    roomState.leaderReconnectTimer = null;
    const leaderReconnected = getAllConnectedClients(roomId, '/js')
      .some((client) => isRoomLeader(roomState, client));

    if (!leaderReconnected) {
      promoteNextLeader(roomId);
    }

    broadcastRoomSnapshot(roomId);
    emitJoinRequest(roomId);
    cleanupRoomIfEmpty(roomId);
  }, 5000);
}

function cleanupRoomIfEmpty(roomId) {
  const clients = getAllConnectedClients(roomId, '/js');
  const roomState = roomStateMap[roomId];

  if (!roomState) {
    return;
  }

  if (clients.length === 0 && roomState.pendingClients.length === 0 && !roomState.leaderReconnectTimer) {
    delete roomStateMap[roomId];
  }
}

async function syncRoomActivity(roomId, activeUsers) {
  try {
    await Room.findOneAndUpdate(
      { roomId },
      {
        activeUsers,
        lastOpenedAt: new Date(),
      }
    );
  } catch (error) {
    console.error(`Failed to sync room activity for ${roomId}:`, error.message);
  }
}

const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200;

// Puts a connection into its room and tells everyone there.
function enterRoom(socket, namespace, { roomId, username, role, participantId, userId }) {
  const roomState = getRoomState(roomId);
  const givenRole = roomState.roles.get(userId) || role;
  const isLeader = namespace === '/js' && isRoomLeader(roomState, { participantId, userId });

  userSocketMap[socket.id] = { username, role: givenRole, participantId, isLeader, userId, roomId };
  socket.join(roomId);
  if (namespace === '/js') {
    admissions.remember(roomId, userId);
    // A rejoin replaces any older socket of the same person still waiting.
    roomState.pendingClients = roomState.pendingClients.filter((client) => client.participantId !== participantId);
  }

  const clients = getAllConnectedClients(roomId, namespace);
  if (namespace === '/js') {
    syncRoomActivity(roomId, clients.length);
  }

  clients.forEach(({ socketId: clientId }) => {
    io.of(namespace).to(clientId).emit(ACTIONS.JOINED, {
      clients,
      pendingClients: namespace === '/js' ? roomState.pendingClients : [],
      username,
      socketId: socket.id,
      participantId,
    });
  });
  if (namespace !== '/js') return;
  if (givenRole !== role) {
    // Their page asked for another role than the one the leader gave them.
    socket.emit(ACTIONS.ROLE_CHANGED, { clients, pendingClients: roomState.pendingClients, participantId, role: givenRole, username });
  }
  if (isLeader && roomState.pendingClients.length) {
    emitJoinRequest(roomId);
  }
  openWaitingConnections(roomId, userId);
}

// Being in the room itself (/js) is what gives access to its other parts.
function isInRoom(roomId, userId) {
  return getAllConnectedClients(roomId, '/js').some((client) => client.userId === userId);
}

function openWaitingConnections(roomId, userId) {
  waitingForRoom.forEach(({ socket, namespace, join }, socketId) => {
    if (join.roomId !== roomId || join.userId !== userId) return;
    waitingForRoom.delete(socketId);
    enterRoom(socket, namespace, join);
  });
}

function setupNamespace(namespace) {
  io.of(namespace).use(identifySocket);
  io.of(namespace).on('connection', (socket) => {
    const codeChangeThrottle = createCodeChangeThrottle();
    socket.on('disconnect', () => codeChangeThrottle.close());
    // No event carries null; the handlers below expect an object or nothing.
    socket.use(([, payload], next) => {
      if (payload !== null) next();
    });

    // This connection's own record, only if it really is in that room.
    const memberOf = (roomId) => (
      typeof roomId === 'string' && roomId !== socket.id && socket.rooms.has(roomId) ? userSocketMap[socket.id] || null : null
    );

    // A recovered connection keeps its id and rooms, and the missed events
    // are replayed by Socket.IO. Put back who it was and tell the room.
    if (socket.recovered) {
      const dropped = droppedSocketInfo.get(socket.id);
      droppedSocketInfo.delete(socket.id);
      if (dropped) {
        userSocketMap[socket.id] = dropped.info;
      } else {
        // Nobody knows who this was any more (the server restarted): it has
        // to join again like anyone else.
        [...socket.rooms].filter((roomId) => roomId !== socket.id).forEach((roomId) => socket.leave(roomId));
      }
      if (dropped) {
        [...socket.rooms].filter((roomId) => roomId !== socket.id).forEach((roomId) => {
          if (namespace !== '/js') return;
          const roomState = getRoomState(roomId);
          if (!roomState.leaderParticipantId
            && (!interviewLive.isInterview(roomId) || interviewLive.isInterviewer(roomId, dropped.info.userId))) {
            setRoomLeader(roomState, dropped.info);
          }
          if (isRoomLeader(roomState, dropped.info)) {
            cancelLeaderPromotion(roomState);
          }
          dropped.info.isLeader = isRoomLeader(roomState, dropped.info);
          const clients = getAllConnectedClients(roomId, namespace);
          syncRoomActivity(roomId, clients.length);
          broadcastRoomSnapshot(roomId, { reconnected: true, username: dropped.info.username });
          emitJoinRequest(roomId);
          openWaitingConnections(roomId, dropped.info.userId);
        });
      }
    }

    socket.on(ACTIONS.JOIN, async (payload) => {
      const { roomId, participantId } = payload || {};
      const user = socket.data.user;
      const refuse = (message) => socket.emit(ACTIONS.JOIN_ERROR, { message });
      if (!user) {
        refuse('Please refresh the page and sign in again to join this room.');
        return;
      }
      if (!isId(roomId) || !isId(participantId)) {
        refuse('Unable to join this room.');
        return;
      }
      // One connection is in one room: its role there must not carry over.
      if (socket.data.roomId && socket.data.roomId !== roomId) {
        refuse('Please refresh the page to join another room.');
        return;
      }
      socket.data.roomId = roomId;
      const userId = user.id;
      const role = payload.role === 'spectator' ? 'spectator' : 'editor';
      let username = typeof payload.username === 'string' && payload.username.trim()
        ? payload.username.trim().slice(0, 80)
        : user.name;

      if (namespace !== '/js') {
        const join = { roomId, username, role, participantId, userId };
        if (isInRoom(roomId, userId)) enterRoom(socket, namespace, join);
        else {
          waitingForRoom.set(socket.id, { socket, namespace, join });
          // Tells the page to ask again if its connection drops meanwhile.
          socket.emit(ACTIONS.JOIN_PENDING, { pendingClients: [] });
        }
        return;
      }

      // The same rule as opening the room's page.
      let room = null;
      try {
        room = await Room.findOne({ roomId }).select('roomId owner collaborators privacy').lean();
      } catch (error) {
        console.error(`Failed to check access to ${roomId}:`, error.message);
        refuse('Could not open the room just now. Please try again.');
        return;
      }
      if (!room || !canAccessRoom(room, userId)) {
        refuse('You do not have access to this room.');
        return;
      }
      if (!socket.connected) return;

      // Interview rooms are one to one: the interviewer (the owner) always
      // leads, the candidate always waits to be let in, nobody else joins.
      await interviewLive.load(Room, roomId);
      // The interviewer decides who to let in by this name.
      if (interviewLive.isInterview(roomId)) username = user.name;
      const roomState = getRoomState(roomId);
      const tabTaken = () => [...getAllConnectedClients(roomId, '/js'), ...roomState.pendingClients]
        .some((client) => client.participantId === participantId && client.userId !== userId);
      const refuseTab = () => refuse('Someone else is using this tab’s place in the room. Close this tab and open the link in a new one.');
      if (tabTaken()) {
        refuseTab();
        return;
      }
      const interviewRole = interviewLive.joinRole(roomId, userId, [
        ...getAllConnectedClients(roomId, '/js'),
        ...roomState.pendingClients,
      ].filter((client) => client.participantId !== participantId && !interviewLive.isInterviewer(roomId, client.userId))
        .map((client) => client.userId || client.participantId));
      if (interviewRole === 'full') {
        socket.emit(ACTIONS.JOIN_ERROR, { message: 'This interview already has a candidate.' });
        return;
      }
      // The owner leads their own room whenever they are in it, even if
      // someone else got there first (after a restart, for example). In an
      // interview the newest of their tabs leads.
      roomState.ownerUserId = String(room.owner);
      const ownerTakesOver = interviewRole
        ? interviewRole === 'interviewer'
        : userId === roomState.ownerUserId && roomState.leaderUserId !== userId;
      if (ownerTakesOver && !isRoomLeader(roomState, { participantId, userId })) {
        setRoomLeader(roomState, { participantId, userId });
        getAllConnectedClients(roomId, '/js').forEach((client) => {
          if (userSocketMap[client.socketId]) userSocketMap[client.socketId].isLeader = false;
        });
      }
      let clientsInRoom = getNamespaceAdapterRoom(namespace, roomId);
      const isReturningLeader = isRoomLeader(roomState, { participantId, userId });
      const isReturningParticipant = (interviewRole === 'candidate' || (clientsInRoom && clientsInRoom.size > 0)) && !isReturningLeader
        ? await admissions.has(roomId, userId)
        : false;
      if (!socket.connected) {
        return;
      }
      // Look again: things may have changed while the database answered.
      if (!roomStateMap[roomId]) roomStateMap[roomId] = roomState;
      if (tabTaken()) {
        refuseTab();
        return;
      }
      clientsInRoom = getNamespaceAdapterRoom(namespace, roomId);
      // The candidate never takes over an empty interview room.
      const isFirst = (!clientsInRoom || clientsInRoom.size === 0) && interviewRole !== 'candidate';

      if (!isFirst && !isReturningLeader && !isReturningParticipant) {
        // Asking again from the same tab replaces the earlier request.
        roomState.pendingClients = [
          ...roomState.pendingClients.filter((client) => client.participantId !== participantId),
          { socketId: socket.id, username, role, participantId, userId },
        ];

        userSocketMap[socket.id] = { username, role, participantId, isLeader: false, userId, roomId };
        socket.emit(ACTIONS.JOIN_PENDING, {
          pendingClients: roomState.pendingClients,
        });
        emitJoinRequest(roomId);
        return;
      }

      if (isFirst || isReturningLeader) {
        setRoomLeader(roomState, { participantId, userId });
        cancelLeaderPromotion(roomState);
      }

      enterRoom(socket, namespace, { roomId, username, role, participantId, userId });
    });

    socket.on(ACTIONS.CODE_CHANGE, ({ roomId, code, editorType, changed } = {}) => {
      const info = memberOf(roomId);
      if (!info || info.role === 'spectator') return;
      // Interview rooms: the candidate's edits stop when the clock does.
      if (interviewLive.blocksEdit(roomId, info.userId)) return;
      codeChangeThrottle.submit(`${roomId}\u0000${editorType}`, () => {
        let text = code;
        if (typeof code === 'string') {
          if (editorType === 'react-files') text = liveDocs.applyProject(namespace, roomId, code, changed);
          else if (liveDocs.setText(namespace, roomId, editorType, code, { from: socket.id })) return;
        }
        socket.in(roomId).emit(ACTIONS.CODE_CHANGE, { code: text, editorType });
      });
    });

    // One page hands its copy of the code to someone who just joined. Files
    // that are open in an editor go out as they are right now.
    socket.on(ACTIONS.SYNC_CODE, ({ socketId, code, editorType } = {}) => {
      const roomId = userSocketMap[socket.id]?.roomId;
      if (!memberOf(roomId) || !getNamespaceAdapterRoom(namespace, roomId)?.has(socketId)) return;
      const docNamespace = { html: '/html', css: '/css' }[editorType] || namespace;
      const text = editorType === 'react-files'
        ? liveDocs.applyProject(namespace, roomId, code, [])
        : liveDocs.getText(docNamespace, roomId, editorType) ?? code;
      io.of(namespace).to(socketId).emit(ACTIONS.CODE_CHANGE, { code: text, editorType });
    });

    socket.on('cursor-change', ({ roomId, color, cursor, editorType } = {}) => {
      const info = memberOf(roomId);
      if (!info) return;
      socket.volatile.in(roomId).emit('cursor-change', {
        socketId: socket.id,
        username: info.username,
        color,
        cursor,
        editorType,
      });
    });

    socket.on('pointer-move', ({ roomId, x, y } = {}) => {
      const info = memberOf(roomId);
      if (!info) return;
      socket.volatile.in(roomId).emit('pointer-move', {
        socketId: socket.id,
        username: info.username,
        x,
        y,
      });
    });

    socket.on(ACTIONS.UPDATE_ROLE, async ({ roomId, participantId, role } = {}) => {
      const requester = userSocketMap[socket.id];
      const roomState = roomStateMap[roomId];

      if (namespace !== '/js' || !memberOf(roomId) || !requester.isLeader || !isRoomLeader(roomState, requester)
        || !['editor', 'spectator'].includes(role)) {
        return;
      }

      const target = getAllConnectedClients(roomId, namespace).find((client) => client.participantId === participantId);
      if (!target) return;
      const targetUsername = target.username;
      const targetUserId = target.userId;
      // The role is the person's, in all their tabs. Only the leader's own
      // tabs are set one by one, so they cannot lock themselves out.
      const isOwnTab = targetUserId === requester.userId;
      if (!isOwnTab) roomState.roles.set(targetUserId, role);
      Object.values(userSocketMap).forEach((info) => {
        if (info.roomId === roomId && info.userId === targetUserId
          && (!isOwnTab || info.participantId === participantId)) {
          info.role = role;
        }
      });

      const room = await Room.findOne({ roomId }).select('roomId title');
      await createNotification({
        recipientUser: targetUserId,
        actorUser: requester.userId || null,
        actorName: requester.username,
        roomId: room?.roomId || roomId,
        roomTitle: room?.title || '',
        type: 'role_change',
        title: 'Room role updated',
        message: `${requester.username} changed your role to ${role} in ${room?.title || 'a room'}.`,
        metadata: {
          role,
          participantId,
        },
      });

      const clients = getAllConnectedClients(roomId, namespace);
      io.of(namespace).to(roomId).emit(ACTIONS.ROLE_CHANGED, {
        clients,
        pendingClients: roomState.pendingClients,
        participantId,
        role,
        username: targetUsername,
      });
    });

    socket.on(ACTIONS.ADMIT_PARTICIPANT, async ({ roomId, participantId } = {}) => {
      if (namespace !== '/js') {
        return;
      }

      const requester = userSocketMap[socket.id];
      const roomState = roomStateMap[roomId];

      if (!memberOf(roomId) || !requester.isLeader || !isRoomLeader(roomState, requester)) {
        return;
      }

      const pendingIndex = roomState.pendingClients.findIndex((client) => client.participantId === participantId);
      if (pendingIndex === -1) {
        return;
      }

      if (interviewLive.isInterview(roomId)) {
        const others = getAllConnectedClients(roomId, '/js')
          .filter((client) => !interviewLive.isInterviewer(roomId, client.userId))
          .map((client) => client.userId || client.participantId);
        if (interviewLive.joinRole(roomId, roomState.pendingClients[pendingIndex].userId, others) === 'full') {
          return;
        }
      }

      const [pendingClient] = roomState.pendingClients.splice(pendingIndex, 1);
      const pendingInfo = userSocketMap[pendingClient.socketId];

      if (!pendingInfo) {
        emitJoinRequest(roomId);
        broadcastRoomSnapshot(roomId);
        return;
      }

      pendingInfo.isLeader = false;
      const pendingSocket = io.of('/js').sockets.get(pendingClient.socketId);

      if (!pendingSocket) {
        emitJoinRequest(roomId);
        broadcastRoomSnapshot(roomId);
        return;
      }

      pendingSocket.join(roomId);
      admissions.remember(roomId, pendingInfo.userId);
      if (interviewLive.isInterview(roomId)) {
        interviewLive.setCandidate(Room, roomId, pendingInfo.userId);
      }
      io.of('/js').to(pendingClient.socketId).emit(ACTIONS.JOIN_APPROVED, {
        roomId,
      });
      openWaitingConnections(roomId, pendingInfo.userId);

      const room = await Room.findOne({ roomId }).select('roomId title');
      await createNotification({
        recipientUser: pendingInfo.userId,
        actorUser: requester.userId || null,
        actorName: requester.username,
        roomId: room?.roomId || roomId,
        roomTitle: room?.title || '',
        type: 'join_request_approved',
        title: 'Join request approved',
        message: `${requester.username} approved your request to join ${room?.title || 'the room'}.`,
      });

      broadcastRoomSnapshot(roomId, {
        username: pendingClient.username,
        socketId: pendingClient.socketId,
        participantId: pendingClient.participantId,
      });
      emitJoinRequest(roomId);
    });

    socket.on('send-message', (payload = {}) => {
      const { roomId, ...messagePayload } = payload || {};
      const info = memberOf(roomId);
      if (!info) return;
      socket.in(roomId).emit('receive-message', { ...messagePayload, username: info.username });
    });

    // Live-preview console lines, forwarded for MCP agents (see mcp/previewLogs.js).
    socket.on('preview-log', ({ roomId, type, payload } = {}) => {
      if (namespace === '/js' && typeof roomId === 'string' && socket.rooms.has(roomId)) {
        previewLogs.record(roomId, type, payload);
      }
    });

    // File actions by people in the room (creating, created, renamed, deleted,
    // imported), shown to the others as a short notice. The name comes from
    // the server's own record of who joined, not from the sender.
    socket.on('peer-activity', ({ roomId, action, path, kind, toPath } = {}) => {
      const info = userSocketMap[socket.id];
      if (!info || typeof roomId !== 'string' || !socket.rooms.has(roomId)) {
        return;
      }
      const allowed = ['creating', 'stopped', 'created', 'renamed', 'deleted', 'imported'];
      if (!allowed.includes(action)) {
        return;
      }
      const clip = (value) => (typeof value === 'string' ? value.slice(0, 300) : undefined);
      socket.in(roomId).emit('peer-activity', {
        socketId: socket.id,
        username: info.username,
        action,
        path: clip(path),
        toPath: clip(toPath),
        kind: kind === 'folder' ? 'folder' : 'file',
      });
    });

    liveDocs.register(socket, namespace);
    if (namespace === '/js') {
      interviewCalls.register(socket);
      registerRoomTests(socket, {
        io,
        namespace,
        getInfo: (socketId) => userSocketMap[socketId],
        isLeader: (client, roomId) => {
          const info = userSocketMap[client.id];
          return Boolean(info?.isLeader && isRoomLeader(roomStateMap[roomId], info));
        },
      });
    }

    socket.on('code-output', ({ roomId, ...payload } = {}) => {
      const info = memberOf(roomId);
      if (!info) return;
      socket.in(roomId).emit('code-output', { ...payload, username: info.username });
    });

    socket.on('disconnecting', (reason) => {
      waitingForRoom.delete(socket.id);
      const rooms = [...socket.rooms];
      const info = userSocketMap[socket.id] || {};
      // Keep who this was, in case the connection is recovered. A page that
      // closed on purpose ("client namespace disconnect") will not come back.
      if (userSocketMap[socket.id] && reason !== 'client namespace disconnect') {
        droppedSocketInfo.set(socket.id, { info: { ...userSocketMap[socket.id] }, at: Date.now() });
      }

      Object.entries(roomStateMap).forEach(([roomId, roomState]) => {
        const pendingIndex = roomState.pendingClients.findIndex((client) => client.socketId === socket.id);
        if (pendingIndex !== -1) {
          roomState.pendingClients.splice(pendingIndex, 1);
          emitJoinRequest(roomId);
          broadcastRoomSnapshot(roomId);
          cleanupRoomIfEmpty(roomId);
        }
      });

      rooms.forEach((roomId) => {
        if (roomId === socket.id) {
          return;
        }

        const roomState = getRoomState(roomId);
        const wasLeader = namespace === '/js' && isRoomLeader(roomState, info);

        delete userSocketMap[socket.id];

        if (wasLeader) {
          const leaderStillConnected = getAllConnectedClients(roomId, namespace)
            .some((client) => isRoomLeader(roomState, client));
          if (!leaderStillConnected) {
            scheduleLeaderPromotion(roomId);
          }
        }

        const clients = namespace === '/js' ? getAllConnectedClients(roomId, namespace) : undefined;
        const pendingClients = namespace === '/js' ? getPendingClients(roomId) : undefined;
        if (namespace === '/js') {
          syncRoomActivity(roomId, clients?.length || 0);
        }

        socket.in(roomId).emit(ACTIONS.DISCONNECTED, {
          socketId: socket.id,
          username: info.username,
          clients,
          pendingClients,
        });

        if (namespace === '/js') {
          emitJoinRequest(roomId);
          cleanupRoomIfEmpty(roomId);
        }
      });

      delete userSocketMap[socket.id];
    });
  });
}

setupNamespace('/');
setupNamespace('/js');
setupNamespace('/html');
setupNamespace('/css');

app.use((req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile('index.html', { root: path.join(__dirname, 'build') });
});

const waitForRedisIfEnabled = () => {
  if (!isRedisEnabled()) return Promise.resolve();
  // Start anyway if Redis is slow: the rate limiters let requests through
  // until it answers, and the adapter catches up once it connects.
  return Promise.all([waitForRedis(redis), waitForRedis(getRedisClient())]).catch((error) => {
    console.error(`[redis] ${error.message}; starting without waiting for it.`);
  });
};

Promise.all([connectDB(), waitForRedisIfEnabled()])
  .then(() => {
    server.listen(PORT, () => {
      console.log(`Server is running on port ${PORT}${isRedisEnabled() ? ' (Redis enabled)' : ''}`);
    });
  })
  .catch((error) => {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  });
