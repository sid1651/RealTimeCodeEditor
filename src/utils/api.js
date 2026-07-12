import axios from 'axios';
import { backend, getBackendCandidates } from '../socket';
import { clearAuthSession, getStoredToken } from './auth';

// Endpoints where a 401 means "bad credentials", not "your session expired".
const CREDENTIAL_ENDPOINTS = ['/api/auth/login', '/api/auth/register', '/api/auth/google', '/api/auth/github', '/api/auth/verify'];

export const SESSION_EXPIRED_EVENT = 'kodikos:session-expired';

let sessionExpiryNotified = false;

const handleSessionExpiry = (requestUrl) => {
  if (sessionExpiryNotified) return;
  if (CREDENTIAL_ENDPOINTS.some((endpoint) => requestUrl.includes(endpoint))) return;

  sessionExpiryNotified = true;
  clearAuthSession();
  window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));

  // Allow future expiries (e.g. after the user signs back in) to notify again.
  setTimeout(() => {
    sessionExpiryNotified = false;
  }, 2000);
};

let activeBackend = backend;

export const api = axios.create({
  baseURL: activeBackend,
});

export const getApiBaseUrl = () => activeBackend;

export const setApiBaseUrl = (nextBaseUrl) => {
  if (!nextBaseUrl) {
    return;
  }

  activeBackend = nextBaseUrl.replace(/\/+$/, '');
  api.defaults.baseURL = activeBackend;
};

export const getApiBaseUrlCandidates = () => {
  const current = getApiBaseUrl();
  return [...new Set([current, ...getBackendCandidates()])];
};

api.interceptors.request.use((config) => {
  const token = getStoredToken();

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  const resolvedBaseUrl = (config.baseURL || api.defaults.baseURL || '').replace(/\/+$/, '');
  const requestUrl = `${resolvedBaseUrl}${config.url || ''}`;
  console.debug('[api:request]', {
    method: config.method?.toUpperCase(),
    requestUrl,
    hasToken: Boolean(token),
    contentType: config.headers?.['Content-Type'] || config.headers?.['content-type'] || null,
    payload: config.data || null,
  });

  return config;
});

api.interceptors.response.use(
  (response) => {
    console.debug('[api:response]', {
      status: response.status,
      requestUrl: response.request?.responseURL || `${response.config?.baseURL || ''}${response.config?.url || ''}`,
      contentType: response.headers?.['content-type'] || null,
      preview: typeof response.data === 'string' ? response.data.slice(0, 120) : response.data,
    });

    return response;
  },
  (error) => {
    const requestUrl = error.response?.request?.responseURL || `${error.config?.baseURL || ''}${error.config?.url || ''}`;

    console.error('[api:error]', {
      message: error.message,
      requestUrl,
      status: error.response?.status || null,
      contentType: error.response?.headers?.['content-type'] || null,
      responsePreview: typeof error.response?.data === 'string'
        ? error.response.data.slice(0, 120)
        : error.response?.data || null,
      baseCandidates: getApiBaseUrlCandidates(),
    });

    // A 401 on an authenticated request means the token is expired or revoked.
    const hadToken = Boolean(error.config?.headers?.Authorization);
    if (error.response?.status === 401 && hadToken) {
      handleSessionExpiry(requestUrl);
    }

    return Promise.reject(error);
  }
);
