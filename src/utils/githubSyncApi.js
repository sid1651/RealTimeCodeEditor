import { api } from './api';

export const getGitHubStatus = async () => (await api.get('/api/github/status')).data;

export const listGitHubRepos = async (page = 1) => (await api.get('/api/github/repos', { params: { page } })).data;

export const listGitHubBranches = async (owner, repo) => (
  await api.get(`/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`)
).data;

export const pushRoomToGitHub = async (roomId, payload) => (
  await api.post(`/api/github/rooms/${encodeURIComponent(roomId)}/push`, payload, { timeout: 180000 })
).data;

export const importFromGitHub = async (payload) => (
  await api.post('/api/github/import', payload, { timeout: 300000 })
).data;

// True when the server says GitHub must be connected on /connectors first.
export const needsGitHubConnection = (error) => error?.response?.data?.code === 'github_not_connected';

export const errorMessage = (error, fallback) => error?.response?.data?.message || fallback;

// Where this browser last pushed a room, so the dialog can offer it again.
const lastPushKey = (roomId) => `kodikos_github_push_${roomId}`;

export const getLastPush = (roomId) => {
  try {
    return JSON.parse(localStorage.getItem(lastPushKey(roomId)) || 'null');
  } catch {
    return null;
  }
};

export const saveLastPush = (roomId, value) => {
  try {
    localStorage.setItem(lastPushKey(roomId), JSON.stringify(value));
  } catch {
    // Storage full or blocked: the dialog just starts empty next time.
  }
};
