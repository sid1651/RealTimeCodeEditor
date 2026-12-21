import { api } from './api';

export const getConnectorCatalog = async ({ search, category, cursor } = {}) => (
  await api.get('/api/connectors/catalog', { params: { search: search || undefined, category: category || undefined, cursor: cursor || undefined } })
).data;

export const getConnectorCategories = async () => (await api.get('/api/connectors/categories')).data;

export const getConnections = async () => (await api.get('/api/connectors/connections')).data;

export const startConnection = async (toolkit) => (await api.post('/api/connectors/connect', { toolkit })).data;

export const removeConnection = async (id) => (
  await api.delete(`/api/connectors/connections/${encodeURIComponent(id)}`)
).data;

// True when the server answered "connectors are not configured".
export const isNotConfigured = (error) => error?.response?.status === 503;

// Every tool of one connected app, searchable and paged.
export const getAppTools = async ({ toolkit, search, cursor } = {}) => (
  await api.get('/api/connectors/tools', { params: { toolkit, search: search || undefined, cursor: cursor || undefined } })
).data;

export const getAppTool = async (slug) => (await api.get(`/api/connectors/tools/${encodeURIComponent(slug)}`)).data;

export const runAppTool = async (slug, args, { confirm = false } = {}) => (
  await api.post(`/api/connectors/tools/${encodeURIComponent(slug)}/run`, { args, confirm })
).data;

// Actions Kódikos AI queued for your approval.
export const getPendingActions = async () => (await api.get('/api/connectors/actions')).data;

export const approveAction = async (id) => (await api.post(`/api/connectors/actions/${encodeURIComponent(id)}/approve`)).data;

export const declineAction = async (id) => (await api.post(`/api/connectors/actions/${encodeURIComponent(id)}/decline`)).data;
