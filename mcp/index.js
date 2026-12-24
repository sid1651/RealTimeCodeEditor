// Mounts the MCP connector on the Express app:
//   /.well-known/oauth-authorization-server, /.well-known/oauth-protected-resource/mcp
//   /authorize, /token, /register, /revoke      ← OAuth for MCP clients
//   /mcp                                        ← the MCP endpoint (Bearer token)
//   /api/mcp/*  (returned as apiRouter)         ← consent + AI agents page (Kódikos login)
//
// PUBLIC_SERVER_URL must be the address MCP clients use to reach this server
// (e.g. https://kodikos.example.com, or a tunnel URL in development). It
// defaults to http://localhost:<port>, which works for Claude Code and Codex
// on the same machine.

const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } = require('@modelcontextprotocol/sdk/server/auth/router.js');
const { requireBearerAuth } = require('@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { protect } = require('../middleware/authMiddleware');
const { McpToken } = require('../models/McpAuth');
const {
  SCOPES,
  createProvider,
  createPersonalToken,
  decideAuthorizationRequest,
  describeAuthorizationRequest,
} = require('./oauthProvider');
const { createRoomService } = require('./roomService');
const { createMcpServer } = require('./server');
const { createAgentHub, AGENT_CLIENT_ID } = require('./agents');

const trimSlash = (value) => value.replace(/\/+$/, '');

const passThrough = (req, res, next) => next();

// limiters: from utils/rateLimit.js. Missing ones (as in the tests) let
// every request through.
const mountMcp = ({ app, io, liveDocs, port, getTemplateCode, limiters = {} }) => {
  const publicUrl = trimSlash(process.env.PUBLIC_SERVER_URL || `http://localhost:${port}`);
  const appUrl = () => trimSlash(process.env.CLIENT_URL || publicUrl);
  const mcpUrl = new URL('/mcp', publicUrl);

  const provider = createProvider({ consentUrl: () => `${appUrl()}/connect/authorize` });
  const rooms = createRoomService({ io, liveDocs });

  // OAuth endpoints and discovery metadata. These add their own permissive
  // CORS, since MCP clients call them from anywhere.
  app.use(mcpAuthRouter({
    provider,
    issuerUrl: new URL(publicUrl),
    resourceServerUrl: mcpUrl,
    scopesSupported: SCOPES,
    resourceName: 'Kódikos',
    serviceDocumentationUrl: new URL(`${appUrl()}/connect`),
  }));

  const bearer = requireBearerAuth({
    verifier: provider,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl),
  });

  const mcpCors = cors({
    origin: '*',
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'Mcp-Protocol-Version', 'Last-Event-ID'],
    exposedHeaders: ['Mcp-Session-Id', 'WWW-Authenticate'],
  });

  // The agent helper, with this server's address filled in:
  //   curl -fsSL <server>/agent.mjs -o kodikos-agent.mjs && node kodikos-agent.mjs
  app.get('/agent.mjs', (req, res) => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'agent', 'kodikos-agent.mjs'), 'utf8');
    res.type('text/javascript').set('Cache-Control', 'no-cache').send(source.replace('__KODIKOS_SERVER__', publicUrl));
  });

  app.options('/mcp', mcpCors);

  // Stateless Streamable HTTP: a fresh server + transport per request.
  // Counted per user, after the token is checked.
  app.post('/mcp', mcpCors, bearer, limiters.mcp || passThrough, express.json({ limit: '4mb' }), async (req, res) => {
    const server = createMcpServer({ rooms, getTemplateCode, appUrl });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      transport.close();
      server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error('[mcp] request failed:', error);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
      }
    }
  });

  const methodNotAllowed = (req, res) => {
    res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
  };
  app.get('/mcp', mcpCors, bearer, methodNotAllowed);
  app.delete('/mcp', mcpCors, bearer, methodNotAllowed);

  // ── Web app API (signed in with a normal Kódikos session) ──────────────
  const api = express.Router();
  api.use(protect);

  api.get('/info', (req, res) => {
    res.json({ mcpUrl: mcpUrl.href, isPublic: mcpUrl.protocol === 'https:' && !/localhost|127\.0\.0\.1/.test(mcpUrl.hostname) });
  });

  api.get('/authorize-requests/:requestId', async (req, res) => {
    const request = await describeAuthorizationRequest(req.params.requestId);
    if (!request) {
      return res.status(404).json({ message: 'This request has expired or was already answered. Start the connection again from your AI app.' });
    }
    return res.json({ request });
  });

  api.post('/authorize-requests/:requestId/decision', async (req, res) => {
    const result = await decideAuthorizationRequest({
      requestId: req.params.requestId,
      userId: req.user._id,
      approve: req.body?.approve === true,
    });
    if (result.error) {
      return res.status(410).json({ message: result.error });
    }
    return res.json(result);
  });

  api.get('/connections', async (req, res) => {
    const live = await McpToken.find({
      user: req.user._id,
      kind: { $in: ['refresh', 'personal'] },
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 }).lean();

    const lastUse = await McpToken.aggregate([
      { $match: { user: req.user._id, kind: 'access' } },
      { $group: { _id: '$clientId', lastUsedAt: { $max: '$lastUsedAt' } } },
    ]);
    const lastUseByClient = Object.fromEntries(lastUse.map((row) => [row._id, row.lastUsedAt]));

    const apps = new Map();
    live.filter((token) => token.kind === 'refresh').forEach((token) => {
      if (!apps.has(token.clientId)) {
        apps.set(token.clientId, {
          clientId: token.clientId,
          name: token.clientName,
          scopes: token.scopes,
          connectedAt: token.createdAt,
          lastUsedAt: lastUseByClient[token.clientId] || null,
        });
      }
    });

    const tokens = live.filter((token) => token.kind === 'personal' && token.clientId !== AGENT_CLIENT_ID).map((token) => ({
      id: token._id,
      name: token.name,
      createdAt: token.createdAt,
      expiresAt: token.expiresAt,
      lastUsedAt: token.lastUsedAt,
    }));

    res.json({ apps: [...apps.values()], tokens });
  });

  api.delete('/connections/:clientId', async (req, res) => {
    const result = await McpToken.updateMany(
      { user: req.user._id, clientId: req.params.clientId, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    res.json({ revoked: result.modifiedCount });
  });

  api.post('/tokens', async (req, res) => {
    const { token, record } = await createPersonalToken({ userId: req.user._id, name: req.body?.name, days: req.body?.days });
    res.status(201).json({ token, id: record._id, name: record.name, expiresAt: record.expiresAt });
  });

  api.delete('/tokens/:id', async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ revoked: 0, message: 'Token not found.' });
    }
    const result = await McpToken.updateOne(
      { _id: req.params.id, user: req.user._id, kind: 'personal', revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    return res.json({ revoked: result.modifiedCount });
  });

  console.log(`[mcp] connector ready at ${mcpUrl.href}`);

  // Mounted by server.js next to the other /api routes, behind the app's CORS.
  // Local Claude Code / Codex helpers (see mcp/agents.js), mounted at /api/agents.
  const agentHub = createAgentHub({ io, provider, mcpUrl, appUrl, limiters });

  return { apiRouter: api, agentsRouter: agentHub.router };
};

module.exports = { mountMcp };
