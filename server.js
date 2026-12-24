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
const { createNotification } = require('./utils/notificationService');
const ACTIONS = require('./src/Actions');
const { mountMcp } = require('./mcp');
const { executeCode } = require('./utils/executeCode');
const previewLogs = require('./mcp/previewLogs');
const { getTemplateCode, ensureComponentCode } = require('./controllers/roomController');
const { createRegistryRouter } = require('./routes/registryRoutes');
const { getAdapterClient, getRedisClient, isRedisEnabled, waitForRedis } = require('./utils/redis');
const { mountStaticSite } = require('./utils/staticSite');
const { getRateLimiters } = require('./utils/rateLimit');
const { createCodeChangeThrottle } = require('./utils/socketThrottle');
const { registerRoomTests } = require('./utils/roomTests');
const { createLiveDocs } = require('./utils/liveDocs');
const { createInterviewCalls } = require('./utils/interviewCalls');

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
const roomStateMap = {};
const interviewCalls = createInterviewCalls({ io, live: interviewLive, getInfo: (socketId) => userSocketMap[socketId] });
// Who a socket was, kept for a while after it drops so a recovered
// connection can be restored without asking the leader again.
const droppedSocketInfo = new Map();
// Participants the leader has let into a room. They can rejoin after a
// dropped connection without waiting to be admitted again.
const ADMITTED_TTL_MS = 6 * 60 * 60 * 1000;
const admittedParticipants = new Map();

const ADMITTED_KEEP_PER_ROOM = 100;

function rememberAdmitted(roomId, participantId) {
  if (!roomId || typeof participantId !== 'string' || !participantId) return;
  const people = admittedParticipants.get(roomId) || new Map();
  const alreadyKnown = people.has(participantId);
  people.set(participantId, Date.now());
  admittedParticipants.set(roomId, people);
  if (alreadyKnown) return;
  // Also saved with the room, so it survives a server restart (deploys,
  // Render waking up). Duplicates are harmless; the list is capped.
  Room.updateOne(
    { roomId },
    { $push: { admittedParticipants: { $each: [{ participantId, at: new Date() }], $slice: -ADMITTED_KEEP_PER_ROOM } } },
  ).catch((error) => console.error(`Failed to save admitted participant for ${roomId}:`, error.message));
}

async function wasAdmittedBefore(roomId, participantId) {
  if (wasAdmitted(roomId, participantId)) return true;
  if (typeof participantId !== 'string' || !participantId) return false;
  try {
    const room = await Room.findOne({ roomId, 'admittedParticipants.participantId': participantId }).select('_id').lean();
    if (!room) return false;
    const people = admittedParticipants.get(roomId) || new Map();
    people.set(participantId, Date.now());
    admittedParticipants.set(roomId, people);
    return true;
  } catch (error) {
    console.error(`Failed to check admitted participant for ${roomId}:`, error.message);
    return false;
  }
}

function wasAdmitted(roomId, participantId) {
  const seenAt = admittedParticipants.get(roomId)?.get(participantId);
  if (!seenAt) return false;
  if (Date.now() - seenAt > ADMITTED_TTL_MS) {
    admittedParticipants.get(roomId).delete(participantId);
    return false;
  }
  return true;
}

setInterval(() => {
  const now = Date.now();
  droppedSocketInfo.forEach((entry, socketId) => {
    if (now - entry.at > RECOVERY_WINDOW_MS) droppedSocketInfo.delete(socketId);
  });
  admittedParticipants.forEach((people, roomId) => {
    people.forEach((seenAt, participantId) => {
      if (now - seenAt > ADMITTED_TTL_MS) people.delete(participantId);
    });
    if (people.size === 0) admittedParticipants.delete(roomId);
  });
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
      pendingClients: [],
      leaderReconnectTimer: null,
    };
  }

  return roomStateMap[roomId];
}

function getPendingClients(roomId) {
  return getRoomState(roomId).pendingClients;
}

function emitJoinRequest(roomId) {
  const roomState = getRoomState(roomId);
  const clients = getAllConnectedClients(roomId, '/js');
  const leader = clients.find((client) => client.participantId === roomState.leaderParticipantId && client.isLeader);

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
    : clients[0];

  roomState.leaderParticipantId = nextLeader ? nextLeader.participantId : null;

  clients.forEach((client) => {
    const info = userSocketMap[client.socketId];
    if (info) {
      info.isLeader = client.participantId === roomState.leaderParticipantId;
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
      .some((client) => client.participantId === roomState.leaderParticipantId);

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

function setupNamespace(namespace) {
  io.of(namespace).on('connection', (socket) => {
    const codeChangeThrottle = createCodeChangeThrottle();
    socket.on('disconnect', () => codeChangeThrottle.close());

    // A recovered connection keeps its id and rooms, and the missed events
    // are replayed by Socket.IO. Put back who it was and tell the room.
    if (socket.recovered) {
      const dropped = droppedSocketInfo.get(socket.id);
      droppedSocketInfo.delete(socket.id);
      if (dropped) {
        userSocketMap[socket.id] = dropped.info;
        [...socket.rooms].filter((roomId) => roomId !== socket.id).forEach((roomId) => {
          if (namespace !== '/js') return;
          const roomState = getRoomState(roomId);
          if (!roomState.leaderParticipantId
            && (!interviewLive.isInterview(roomId) || interviewLive.isInterviewer(roomId, dropped.info.userId))) {
            roomState.leaderParticipantId = dropped.info.participantId;
          }
          if (roomState.leaderParticipantId === dropped.info.participantId) {
            cancelLeaderPromotion(roomState);
          }
          dropped.info.isLeader = roomState.leaderParticipantId === dropped.info.participantId;
          const clients = getAllConnectedClients(roomId, namespace);
          syncRoomActivity(roomId, clients.length);
          broadcastRoomSnapshot(roomId, { reconnected: true, username: dropped.info.username });
          emitJoinRequest(roomId);
        });
      }
    }

    socket.on(ACTIONS.JOIN, async ({ roomId, username, role, participantId, userId }) => {
      if (namespace === '/js') {
        // Interview rooms are one to one: the interviewer (the owner) always
        // leads, the candidate always waits to be let in, nobody else joins.
        await interviewLive.load(Room, roomId);
        const roomState = getRoomState(roomId);
        const interviewRole = interviewLive.joinRole(roomId, userId, [
          ...getAllConnectedClients(roomId, '/js'),
          ...roomState.pendingClients,
        ].filter((client) => client.participantId !== participantId && !interviewLive.isInterviewer(roomId, client.userId))
          .map((client) => client.userId || client.participantId));
        if (interviewRole === 'full') {
          socket.emit(ACTIONS.JOIN_ERROR, { message: 'This interview already has a candidate.' });
          return;
        }
        if (interviewRole === 'interviewer' && roomState.leaderParticipantId !== participantId) {
          roomState.leaderParticipantId = participantId;
          getAllConnectedClients(roomId, '/js').forEach((client) => {
            if (userSocketMap[client.socketId]) userSocketMap[client.socketId].isLeader = false;
          });
        }
        let clientsInRoom = getNamespaceAdapterRoom(namespace, roomId);
        const isReturningLeader = roomState.leaderParticipantId === participantId;
        const isReturningParticipant = (interviewRole === 'candidate' || (clientsInRoom && clientsInRoom.size > 0)) && !isReturningLeader
          ? await wasAdmittedBefore(roomId, participantId)
          : false;
        if (!socket.connected) {
          return;
        }
        // Look again: someone may have joined while the database answered.
        clientsInRoom = getNamespaceAdapterRoom(namespace, roomId);
        // The candidate never takes over an empty interview room.
        const isFirst = (!clientsInRoom || clientsInRoom.size === 0) && interviewRole !== 'candidate';

        if (!isFirst && !isReturningLeader && !isReturningParticipant) {
          const alreadyPending = roomState.pendingClients.some((client) => client.participantId === participantId);
          if (!alreadyPending) {
            roomState.pendingClients.push({
              socketId: socket.id,
              username,
              role,
              participantId,
              userId: userId || null,
            });
          }

          userSocketMap[socket.id] = { username, role, participantId, isLeader: false, userId: userId || null };
          socket.emit(ACTIONS.JOIN_PENDING, {
            pendingClients: roomState.pendingClients,
          });
          emitJoinRequest(roomId);
          return;
        }

        if (isFirst || isReturningLeader) {
          roomState.leaderParticipantId = participantId;
          cancelLeaderPromotion(roomState);
        }
      }

      const roomState = getRoomState(roomId);
      const isLeader = namespace === '/js'
        ? participantId === roomState.leaderParticipantId
        : false;

      userSocketMap[socket.id] = { username, role, participantId, isLeader, userId: userId || null };
      socket.join(roomId);
      if (namespace === '/js') {
        rememberAdmitted(roomId, participantId);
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
      if (namespace === '/js' && isLeader && roomState.pendingClients.length) {
        emitJoinRequest(roomId);
      }
    });

    socket.on(ACTIONS.CODE_CHANGE, ({ roomId, code, editorType, changed } = {}) => {
      if (!roomId) return;
      // Interview rooms: the candidate's edits stop when the clock does.
      if (interviewLive.blocksEdit(roomId, userSocketMap[socket.id]?.userId)) return;
      codeChangeThrottle.submit(`${roomId}\u0000${editorType}`, () => {
        let text = code;
        if (typeof code === 'string' && socket.rooms.has(roomId)) {
          if (editorType === 'react-files') text = liveDocs.applyProject(namespace, roomId, code, changed);
          else if (liveDocs.setText(namespace, roomId, editorType, code, { from: socket.id })) return;
        }
        socket.in(roomId).emit(ACTIONS.CODE_CHANGE, { code: text, editorType });
      });
    });

    // One page hands its copy of the code to someone who just joined. Files
    // that are open in an editor go out as they are right now.
    socket.on(ACTIONS.SYNC_CODE, ({ socketId, code, editorType }) => {
      const roomId = [...socket.rooms].find((id) => id !== socket.id);
      const docNamespace = { html: '/html', css: '/css' }[editorType] || namespace;
      const text = editorType === 'react-files'
        ? liveDocs.applyProject(namespace, roomId, code, [])
        : liveDocs.getText(docNamespace, roomId, editorType) ?? code;
      io.of(namespace).to(socketId).emit(ACTIONS.CODE_CHANGE, { code: text, editorType });
    });

    socket.on('cursor-change', ({ roomId, username, color, cursor, editorType }) => {
      socket.volatile.in(roomId).emit('cursor-change', {
        socketId: socket.id,
        username,
        color,
        cursor,
        editorType,
      });
    });

    socket.on('pointer-move', ({ roomId, username, x, y }) => {
      socket.volatile.in(roomId).emit('pointer-move', {
        socketId: socket.id,
        username,
        x,
        y,
      });
    });

    socket.on(ACTIONS.UPDATE_ROLE, async ({ roomId, participantId, role }) => {
      const requester = userSocketMap[socket.id];
      const roomState = getRoomState(roomId);

      if (namespace !== '/js' || !requester?.isLeader || requester.participantId !== roomState.leaderParticipantId) {
        return;
      }

      let targetUsername = '';
      let targetUserId = null;
      for (const [, info] of Object.entries(userSocketMap)) {
        if (info.participantId === participantId) {
          info.role = role;
          targetUsername = info.username;
          targetUserId = info.userId;
        }
      }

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

    socket.on(ACTIONS.ADMIT_PARTICIPANT, async ({ roomId, participantId }) => {
      if (namespace !== '/js') {
        return;
      }

      const requester = userSocketMap[socket.id];
      const roomState = getRoomState(roomId);

      if (!requester?.isLeader || requester.participantId !== roomState.leaderParticipantId) {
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
      rememberAdmitted(roomId, pendingClient.participantId);
      if (interviewLive.isInterview(roomId)) {
        interviewLive.setCandidate(Room, roomId, pendingInfo.userId);
      }
      io.of('/js').to(pendingClient.socketId).emit(ACTIONS.JOIN_APPROVED, {
        roomId,
      });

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
      if (!payload.roomId) {
        return;
      }

      const { roomId, ...messagePayload } = payload;
      socket.in(roomId).emit('receive-message', messagePayload);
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
          return Boolean(info?.isLeader && roomStateMap[roomId]?.leaderParticipantId === info.participantId);
        },
      });
    }

    socket.on('code-output', ({ roomId, ...payload }) => {
      socket.in(roomId).emit('code-output', payload);
    });

    socket.on('disconnecting', (reason) => {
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
        const wasLeader = info.participantId && roomState.leaderParticipantId === info.participantId && namespace === '/js';

        delete userSocketMap[socket.id];

        if (wasLeader) {
          const leaderStillConnected = getAllConnectedClients(roomId, namespace)
            .some((client) => client.participantId === roomState.leaderParticipantId);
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
