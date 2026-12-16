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
