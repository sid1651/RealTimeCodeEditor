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
const Room = require('./models/Room');
const { createNotification } = require('./utils/notificationService');
const ACTIONS = require('./src/Actions');
const { mountMcp } = require('./mcp');
const { executeCode } = require('./utils/executeCode');
const previewLogs = require('./mcp/previewLogs');
const { getTemplateCode } = require('./controllers/roomController');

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

const io = new Server(server, {
  maxHttpBufferSize: 8e6,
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
// rate limits and the MCP connector see the real client IP and HTTPS.
if (process.env.TRUST_PROXY || process.env.PUBLIC_SERVER_URL?.startsWith('https://')) {
  app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
}
const { apiRouter: mcpApiRouter, agentsRouter } = mountMcp({ app, io, port: PORT, getTemplateCode });

app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));
// React Studio rooms can hold whole imported projects (up to ~3 MB of source).
app.use(express.json({ limit: '8mb' }));
app.use(express.static('build'));

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.use('/api/auth', authRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/mcp', mcpApiRouter);
app.use('/api/agents', agentsRouter);

app.post('/api/execute', async (req, res) => {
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

const userSocketMap = {};
const roomStateMap = {};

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
  const nextLeader = clients[0];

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
    socket.on(ACTIONS.JOIN, ({ roomId, username, role, participantId, userId }) => {
      if (namespace === '/js') {
        const roomState = getRoomState(roomId);
        const clientsInRoom = getNamespaceAdapterRoom(namespace, roomId);
        const isFirst = !clientsInRoom || clientsInRoom.size === 0;
        const isReturningLeader = roomState.leaderParticipantId === participantId;

        if (!isFirst && !isReturningLeader) {
          const alreadyPending = roomState.pendingClients.some((client) => client.participantId === participantId);
          if (!alreadyPending) {
            roomState.pendingClients.push({
              socketId: socket.id,
              username,
              role,
              participantId,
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
    });

    socket.on(ACTIONS.CODE_CHANGE, ({ roomId, code, editorType }) => {
      socket.in(roomId).emit(ACTIONS.CODE_CHANGE, { code, editorType });
    });

    socket.on(ACTIONS.SYNC_CODE, ({ socketId, code, editorType }) => {
      io.of(namespace).to(socketId).emit(ACTIONS.CODE_CHANGE, { code, editorType });
    });

    socket.on('cursor-change', ({ roomId, username, color, cursor, editorType }) => {
      socket.in(roomId).emit('cursor-change', {
        socketId: socket.id,
        username,
        color,
        cursor,
        editorType,
      });
    });

    socket.on('pointer-move', ({ roomId, username, x, y }) => {
      socket.in(roomId).emit('pointer-move', {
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

    socket.on('code-output', ({ roomId, ...payload }) => {
      socket.in(roomId).emit('code-output', payload);
    });

    socket.on('disconnecting', () => {
      const rooms = [...socket.rooms];
      const info = userSocketMap[socket.id] || {};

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
  res.sendFile(path.join(__dirname, 'build', 'index.html'));
});

connectDB()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`Server is running on port ${PORT}`);
    });
  })
  .catch((error) => {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  });
