const mongoose = require('mongoose');

// OAuth clients that registered themselves (RFC 7591), e.g. Claude Code,
// claude.ai or Codex. `metadata` holds the full registration as returned.
const mcpClientSchema = new mongoose.Schema(
  {
    clientId: { type: String, required: true, unique: true, index: true },
    metadata: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

// A pending "allow this app?" question, shown on the consent screen.
const mcpAuthRequestSchema = new mongoose.Schema(
  {
    requestId: { type: String, required: true, unique: true, index: true },
    clientId: { type: String, required: true },
    redirectUri: { type: String, required: true },
    codeChallenge: { type: String, required: true },
    state: { type: String, default: null },
    scopes: { type: [String], default: [] },
    resource: { type: String, default: null },
    status: { type: String, enum: ['pending', 'approved', 'denied'], default: 'pending' },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);
mcpAuthRequestSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// Authorization codes, access tokens, refresh tokens and personal access
// tokens. Only a SHA-256 hash of each secret is stored.
const mcpTokenSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['code', 'access', 'refresh', 'personal'], required: true, index: true },
    tokenHash: { type: String, required: true, unique: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    clientId: { type: String, required: true, index: true },
    clientName: { type: String, default: '' },
    name: { type: String, default: '' },
    scopes: { type: [String], default: [] },
    resource: { type: String, default: null },
    codeChallenge: { type: String, default: null },
    redirectUri: { type: String, default: null },
    grantId: { type: String, required: true, index: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
// Expired rows clean themselves up a day after they lapse.
mcpTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

module.exports = {
  McpClient: mongoose.models.McpClient || mongoose.model('McpClient', mcpClientSchema),
  McpAuthRequest: mongoose.models.McpAuthRequest || mongoose.model('McpAuthRequest', mcpAuthRequestSchema),
  McpToken: mongoose.models.McpToken || mongoose.model('McpToken', mcpTokenSchema),
};
