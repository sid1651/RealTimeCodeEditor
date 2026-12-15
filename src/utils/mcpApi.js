import { api } from './api';

export const getMcpInfo = async () => (await api.get('/api/mcp/info')).data;

export const getAuthorizeRequest = async (requestId) => (
  await api.get(`/api/mcp/authorize-requests/${encodeURIComponent(requestId)}`)
).data;

export const decideAuthorizeRequest = async (requestId, approve) => (
  await api.post(`/api/mcp/authorize-requests/${encodeURIComponent(requestId)}/decision`, { approve })
).data;

export const getMcpConnections = async () => (await api.get('/api/mcp/connections')).data;

export const revokeMcpApp = async (clientId) => (
  await api.delete(`/api/mcp/connections/${encodeURIComponent(clientId)}`)
).data;

export const createPersonalToken = async ({ name, days }) => (
  await api.post('/api/mcp/tokens', { name, days })
).data;

export const revokePersonalToken = async (id) => (await api.delete(`/api/mcp/tokens/${id}`)).data;
