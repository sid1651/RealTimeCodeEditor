const mongoose = require('mongoose');

// A task handed to Claude Code or Codex from a room's Agent panel. Kept in the
// database so a server restart (deploys, Render waking up) does not lose the
// task, its steps or the agent's final answer.
const agentTaskSchema = new mongoose.Schema(
  {
    taskId: { type: String, required: true, unique: true },
    roomId: { type: String, required: true, index: true },
    roomTitle: String,
    roomLanguage: String,
    roomUrl: String,
    agentId: { type: String, index: true },
    agentUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    hostname: String,
    ownerName: String,
    tool: String,
    prompt: String,
    requestedBy: String,
    requestedById: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    status: { type: String, enum: ['queued', 'running', 'done', 'failed', 'cancelled'], default: 'queued' },
    summary: String,
    error: String,
    sessionId: String,
    cancelRequested: { type: Boolean, default: false },
    events: {
      type: [{ _id: false, type: { type: String }, text: String, tool: String, at: Date }],
      default: [],
    },
    createdAt: { type: Date, default: Date.now },
    startedAt: Date,
    finishedAt: Date,
    lastActivityAt: Date,
  },
  { versionKey: false }
);

agentTaskSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });
agentTaskSchema.index({ agentId: 1, status: 1 });

module.exports = mongoose.models.AgentTask || mongoose.model('AgentTask', agentTaskSchema);
