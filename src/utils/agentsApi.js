import { api } from './api';

// Local agents: Claude Code / Codex running on someone's computer through the
// kodikos-agent helper (see mcp/agents.js).
export const getMyAgents = async () => (await api.get('/api/agents/mine')).data;

export const updateMyAgent = async (agentId, patch) => (
  await api.patch(`/api/agents/mine/${encodeURIComponent(agentId)}`, patch)
).data;

export const sendAgentCommand = async (agentId, type, tool) => (
  await api.post(`/api/agents/mine/${encodeURIComponent(agentId)}/command`, { type, tool })
).data;

export const disconnectAgent = async (agentId) => (
  await api.delete(`/api/agents/mine/${encodeURIComponent(agentId)}`)
).data;

export const getAgentLink = async (code) => (
  await api.get(`/api/agents/link/${encodeURIComponent(code)}`)
).data;

export const approveAgentLink = async (code, approve = true) => (
  await api.post(`/api/agents/link/${encodeURIComponent(code)}/approve`, { approve })
).data;

export const getRoomAgents = async (roomId) => (
  await api.get(`/api/agents/rooms/${encodeURIComponent(roomId)}`)
).data;

export const startRoomTask = async (roomId, body) => (
  await api.post(`/api/agents/rooms/${encodeURIComponent(roomId)}/tasks`, body)
).data;

export const cancelRoomTask = async (roomId, taskId) => (
  await api.post(`/api/agents/rooms/${encodeURIComponent(roomId)}/tasks/${encodeURIComponent(taskId)}/cancel`)
).data;
