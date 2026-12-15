// OAuth 2.1 authorization server for the Kódikos MCP connector.
//
// The flow an MCP client (Claude Code, claude.ai, Codex…) goes through:
//   1. POST /register            → dynamic client registration
//   2. GET  /authorize           → we save the request and send the browser to
//                                  the consent screen in the web app
//   3. The signed-in user clicks Allow → /api/mcp/authorize-requests/:id/decision
//      issues a one-time code and redirects back to the client
//   4. POST /token               → code + PKCE verifier exchanged for an
//                                  access token (1 h) and refresh token (30 d)
//   5. Every /mcp call carries   Authorization: Bearer <access token>
// Personal access tokens (created on the Connect AI page) are accepted at
// step 5 too, for clients that only take a static bearer token.

const crypto = require('crypto');
const { InvalidGrantError, InvalidTokenError } = require('@modelcontextprotocol/sdk/server/auth/errors.js');
const { McpAuthRequest, McpClient, McpToken } = require('../models/McpAuth');

const SCOPES = ['rooms:read', 'rooms:write'];
const ACCESS_TOKEN_TTL_S = 60 * 60;
const REFRESH_TOKEN_TTL_S = 30 * 24 * 60 * 60;
const CODE_TTL_S = 5 * 60;
const REQUEST_TTL_S = 15 * 60;

const PREFIX = { code: 'kdk_code_', access: 'kdk_at_', refresh: 'kdk_rt_', personal: 'kdk_pat_' };

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const newSecret = (kind) => `${PREFIX[kind]}${crypto.randomBytes(32).toString('base64url')}`;
const nowSeconds = () => Math.floor(Date.now() / 1000);

const normaliseScopes = (requested) => {
  const scopes = (requested || []).filter((scope) => SCOPES.includes(scope));
  return scopes.length ? scopes : [...SCOPES];
};

const clientDisplayName = (client) => client?.client_name || client?.client_id || 'MCP client';

const clientsStore = {
  async getClient(clientId) {
    const record = await McpClient.findOne({ clientId }).lean();
    return record ? record.metadata : undefined;
  },

  async registerClient(client) {
    await McpClient.create({ clientId: client.client_id, metadata: client });
    return client;
  },
};

// Issues an access + refresh pair under one grant (one approval of one app).
const issueTokenPair = async ({ userId, client, scopes, resource, grantId }) => {
  const accessToken = newSecret('access');
  const refreshToken = newSecret('refresh');
  const base = {
    user: userId,
    clientId: client.client_id,
    clientName: clientDisplayName(client),
    scopes,
    resource: resource || null,
    grantId,
  };

  await McpToken.insertMany([
    { ...base, kind: 'access', tokenHash: hashToken(accessToken), expiresAt: new Date((nowSeconds() + ACCESS_TOKEN_TTL_S) * 1000) },
    { ...base, kind: 'refresh', tokenHash: hashToken(refreshToken), expiresAt: new Date((nowSeconds() + REFRESH_TOKEN_TTL_S) * 1000) },
  ]);

  return {
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: ACCESS_TOKEN_TTL_S,
    refresh_token: refreshToken,
    scope: scopes.join(' '),
  };
};

const createProvider = ({ consentUrl }) => ({
  clientsStore,

  async authorize(client, params, res) {
    const requestId = crypto.randomUUID();
    await McpAuthRequest.create({
      requestId,
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      state: params.state || null,
      scopes: normaliseScopes(params.scopes),
      resource: params.resource ? params.resource.href : null,
      expiresAt: new Date(Date.now() + REQUEST_TTL_S * 1000),
    });

    const target = new URL(consentUrl());
    target.searchParams.set('request', requestId);
    res.redirect(302, target.href);
  },

  async challengeForAuthorizationCode(client, authorizationCode) {
    const record = await McpToken.findOne({ kind: 'code', tokenHash: hashToken(authorizationCode), clientId: client.client_id }).lean();
    if (!record) {
      throw new InvalidGrantError('Invalid authorization code');
    }
    return record.codeChallenge;
  },

  async exchangeAuthorizationCode(client, authorizationCode, _codeVerifier, redirectUri) {
    // Atomically mark the code as used so it can only be redeemed once.
    const record = await McpToken.findOneAndUpdate(
      { kind: 'code', tokenHash: hashToken(authorizationCode), clientId: client.client_id, usedAt: null, revokedAt: null },
      { $set: { usedAt: new Date() } },
      { new: false }
    ).lean();

    if (!record) {
      // A replayed code: revoke everything issued from it (RFC 6749 §4.1.2).
      const replayed = await McpToken.findOne({ kind: 'code', tokenHash: hashToken(authorizationCode) }).lean();
      if (replayed) {
        await McpToken.updateMany({ grantId: replayed.grantId, revokedAt: null }, { $set: { revokedAt: new Date() } });
      }
      throw new InvalidGrantError('Authorization code is invalid or was already used');
    }
    if (record.expiresAt < new Date()) {
      throw new InvalidGrantError('Authorization code expired');
    }
    if (redirectUri && redirectUri !== record.redirectUri) {
      throw new InvalidGrantError('redirect_uri does not match the authorization request');
    }

    return issueTokenPair({
      userId: record.user,
      client,
      scopes: record.scopes,
      resource: record.resource,
      grantId: record.grantId,
    });
  },

  async exchangeRefreshToken(client, refreshToken, scopes) {
    const record = await McpToken.findOneAndUpdate(
      { kind: 'refresh', tokenHash: hashToken(refreshToken), clientId: client.client_id, revokedAt: null, expiresAt: { $gt: new Date() } },
      { $set: { revokedAt: new Date() } }
    ).lean();

    if (!record) {
      throw new InvalidGrantError('Refresh token is invalid or expired');
    }

    // Refresh tokens rotate; a narrower scope set may be requested.
    const nextScopes = scopes?.length ? record.scopes.filter((scope) => scopes.includes(scope)) : record.scopes;
    if (!nextScopes.length) {
      throw new InvalidGrantError('Requested scope was not granted');
    }
    return issueTokenPair({ userId: record.user, client, scopes: nextScopes, resource: record.resource, grantId: record.grantId });
  },

  async verifyAccessToken(token) {
    if (typeof token !== 'string' || !(token.startsWith(PREFIX.access) || token.startsWith(PREFIX.personal))) {
      throw new InvalidTokenError('Unknown token');
    }

    const record = await McpToken.findOne({
      kind: { $in: ['access', 'personal'] },
      tokenHash: hashToken(token),
      revokedAt: null,
    }).lean();

    if (!record || record.expiresAt < new Date()) {
      throw new InvalidTokenError('Token is invalid, expired or revoked');
    }

    // Record use at most once a minute.
    if (!record.lastUsedAt || Date.now() - record.lastUsedAt.getTime() > 60 * 1000) {
      McpToken.updateOne({ _id: record._id }, { $set: { lastUsedAt: new Date() } }).catch(() => {});
    }

    return {
      token,
      clientId: record.clientId,
      scopes: record.scopes,
      expiresAt: Math.floor(record.expiresAt.getTime() / 1000),
      resource: record.resource ? new URL(record.resource) : undefined,
      extra: { userId: record.user.toString(), clientName: record.clientName || record.name || 'AI agent' },
    };
  },

  async revokeToken(client, { token }) {
    const record = await McpToken.findOne({ tokenHash: hashToken(token), clientId: client.client_id }).lean();
    if (record) {
      await McpToken.updateMany({ grantId: record.grantId, revokedAt: null }, { $set: { revokedAt: new Date() } });
    }
  },
});

// Called by the consent screen once the signed-in user decides.
const decideAuthorizationRequest = async ({ requestId, userId, approve }) => {
  const request = await McpAuthRequest.findOneAndUpdate(
    { requestId, status: 'pending', expiresAt: { $gt: new Date() } },
    { $set: { status: approve ? 'approved' : 'denied' } },
    { new: true }
  ).lean();

  if (!request) {
    return { error: 'This request has expired or was already answered. Start the connection again from your AI app.' };
  }

  const redirect = new URL(request.redirectUri);
  if (request.state) {
    redirect.searchParams.set('state', request.state);
  }

  if (!approve) {
    redirect.searchParams.set('error', 'access_denied');
    redirect.searchParams.set('error_description', 'The user declined access');
    return { redirectUrl: redirect.href };
  }

  const client = await clientsStore.getClient(request.clientId);
  const code = newSecret('code');
  await McpToken.create({
    kind: 'code',
    tokenHash: hashToken(code),
    user: userId,
    clientId: request.clientId,
    clientName: clientDisplayName(client),
    scopes: request.scopes,
    resource: request.resource,
    codeChallenge: request.codeChallenge,
    redirectUri: request.redirectUri,
    grantId: crypto.randomUUID(),
    expiresAt: new Date((nowSeconds() + CODE_TTL_S) * 1000),
  });

  redirect.searchParams.set('code', code);
  return { redirectUrl: redirect.href };
};

const describeAuthorizationRequest = async (requestId) => {
  const request = await McpAuthRequest.findOne({ requestId, status: 'pending', expiresAt: { $gt: new Date() } }).lean();
  if (!request) return null;
  const client = await clientsStore.getClient(request.clientId);
  return {
    requestId,
    clientName: clientDisplayName(client),
    clientUri: client?.client_uri || null,
    redirectHost: new URL(request.redirectUri).host,
    scopes: request.scopes,
    expiresAt: request.expiresAt,
  };
};

const createPersonalToken = async ({ userId, name, days = 90, clientId = 'personal-access-token', clientName = 'Personal access token' }) => {
  const token = newSecret('personal');
  const safeDays = Math.min(Math.max(Number(days) || 90, 1), 365);
  const record = await McpToken.create({
    kind: 'personal',
    tokenHash: hashToken(token),
    user: userId,
    clientId,
    clientName,
    name: String(name || '').trim().slice(0, 60) || 'Personal token',
    scopes: [...SCOPES],
    grantId: crypto.randomUUID(),
    expiresAt: new Date(Date.now() + safeDays * 24 * 60 * 60 * 1000),
  });
  return { token, record };
};

module.exports = {
  SCOPES,
  createProvider,
  createPersonalToken,
  decideAuthorizationRequest,
  describeAuthorizationRequest,
  hashToken,
};
