// A small client for Composio's REST API (https://docs.composio.dev/reference).
// Composio hosts the OAuth sign-in for each app and keeps the tokens; we only
// keep our own user id, which Composio uses as its `user_id`. No third-party
// token ever reaches this server.

const DEFAULT_BASE_URL = 'https://backend.composio.dev/api/v3';
const REQUEST_TIMEOUT_MS = 15 * 1000;

class ComposioError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'ComposioError';
    this.status = status;
    this.body = body;
  }
}

const toQuery = (params = {}) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      value.filter(Boolean).forEach((item) => search.append(key, String(item)));
    } else {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};

// Keep only what the page needs from a toolkit.
const simplifyToolkit = (item = {}) => ({
  slug: item.slug,
  name: item.name || item.slug,
  description: item.meta?.description || '',
  logo: item.meta?.logo || '',
  categories: (item.meta?.categories || [])
    .map((category) => (typeof category === 'string' ? category : category?.name || category?.id))
    .filter(Boolean),
  toolsCount: Number(item.meta?.tools_count) || 0,
  // Apps that need no sign-in, or that Composio can sign in for us.
  noAuth: Boolean(item.no_auth),
  managedAuth: Array.isArray(item.composio_managed_auth_schemes) && item.composio_managed_auth_schemes.length > 0,
});

const simplifyConnection = (item = {}) => ({
  id: item.id,
  toolkit: item.toolkit?.slug || '',
  status: item.status || 'UNKNOWN',
  createdAt: item.created_at || null,
});

const createComposioClient = ({ apiKey, baseUrl = DEFAULT_BASE_URL, fetchImpl = globalThis.fetch } = {}) => {
  if (!apiKey) throw new Error('A Composio API key is required.');
  const root = baseUrl.replace(/\/+$/, '');

  const request = async (method, path, { query, body, timeoutMs = REQUEST_TIMEOUT_MS } = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${root}${path}${toQuery(query)}`, {
        method,
        headers: {
          'x-api-key': apiKey,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const text = await response.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 500) }; }
      if (!response.ok) {
        const detail = data?.error?.message || data?.message || data?.error || `HTTP ${response.status}`;
        throw new ComposioError(`Composio ${method} ${path} failed: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`, response.status, data);
      }
      return data;
    } catch (error) {
      if (error.name === 'AbortError') throw new ComposioError(`Composio ${method} ${path} timed out`, 504);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  const listToolkits = async ({ search, category, cursor, limit = 48 } = {}) => {
    const data = await request('GET', '/toolkits', {
      query: { search, category, cursor, limit, sort_by: 'usage' },
    });
    return {
      items: (data?.items || []).map(simplifyToolkit).filter((item) => item.slug),
      nextCursor: data?.next_cursor || null,
      total: Number(data?.total_items) || null,
    };
  };

  const getToolkit = async (slug) => simplifyToolkit(await request('GET', `/toolkits/${encodeURIComponent(slug)}`));

  // Composio returns one row per app and category (tens of thousands of
  // rows), so count them and keep the most common categories.
  const listCategories = async ({ top = 20 } = {}) => {
    const data = await request('GET', '/toolkits/categories');
    const counts = new Map();
    for (const item of data?.items || []) {
      const id = item?.id || item?.slug;
      if (!id) continue;
      const entry = counts.get(id) || { id, name: item.name || id, count: 0 };
      entry.count += 1;
      counts.set(id, entry);
    }
    return [...counts.values()]
      .filter((item) => item.id !== 'popular')
      .sort((a, b) => b.count - a.count)
      .slice(0, top)
      .map(({ id, name }) => ({ id, name: name.charAt(0).toUpperCase() + name.slice(1) }));
  };

  // Each app needs an auth config before anyone can connect it. We use
  // Composio's own OAuth app ("managed auth") unless one exists already, for
  // example one set up in the Composio dashboard with our own credentials.
  const authConfigCache = new Map();
  const findOrCreateAuthConfig = async (toolkitSlug) => {
    if (authConfigCache.has(toolkitSlug)) return authConfigCache.get(toolkitSlug);
    const existing = await request('GET', '/auth_configs', { query: { toolkit_slug: toolkitSlug, limit: 20 } });
    const usable = (existing?.items || []).filter(
      (item) => (item.toolkit?.slug || toolkitSlug) === toolkitSlug && item.status !== 'DISABLED' && !item.is_disabled
    );
    // Prefer our own OAuth app when there is one, so sign-in shows our name.
    const pick = usable.find((item) => item.is_composio_managed === false) || usable[0];
    let id = pick?.id;
    if (!id) {
      const created = await request('POST', '/auth_configs', {
        body: { toolkit: { slug: toolkitSlug }, auth_config: { type: 'use_composio_managed_auth' } },
      });
      id = created?.auth_config?.id || created?.id;
    }
    if (!id) throw new ComposioError(`No auth config for ${toolkitSlug}`, 502);
    authConfigCache.set(toolkitSlug, id);
    return id;
  };

  const createConnectLink = async ({ toolkit, userId, callbackUrl }) => {
    const authConfigId = await findOrCreateAuthConfig(toolkit);
    const data = await request('POST', '/connected_accounts/link', {
      body: { auth_config_id: authConfigId, user_id: userId, callback_url: callbackUrl },
    });
    if (!data?.redirect_url) throw new ComposioError('Composio did not return a sign-in link', 502, data);
    return {
      redirectUrl: data.redirect_url,
      connectionId: data.connected_account_id || data.id || null,
      expiresAt: data.expires_at || null,
    };
  };

  const listConnections = async (userId, { toolkits, statuses } = {}) => {
    const data = await request('GET', '/connected_accounts', {
      query: { user_ids: [userId], toolkit_slugs: toolkits, statuses, limit: 100 },
    });
    return (data?.items || [])
      // Belt and braces: never show another user's account, even if a filter
      // were ignored upstream.
      .filter((item) => !item.user_id || item.user_id === userId)
      .map(simplifyConnection)
      .filter((item) => item.id);
  };

  const deleteConnection = (id) => request('DELETE', `/connected_accounts/${encodeURIComponent(id)}`);

  const simplifyTool = (item = {}, toolkit = '') => ({
    slug: item.slug,
    name: item.name || item.slug,
    description: item.description || item.human_description || '',
    toolkit: item.toolkit?.slug || toolkit,
    inputSchema: item.input_parameters || { type: 'object', properties: {} },
    tags: Array.isArray(item.tags) ? item.tags : [],
  });

  const listTools = async ({ toolkit, important = true, limit = 50 } = {}) => {
    const data = await request('GET', '/tools', {
      query: { toolkit_slug: toolkit, important: important ? 'true' : undefined, limit },
    });
    return (data?.items || []).map((item) => simplifyTool(item, toolkit)).filter((item) => item.slug);
  };

  // Every tool of one or more apps, searched by words and paged. Always pass
  // toolkits: a search across all of Composio's apps returns noise.
  const searchTools = async ({ toolkits = [], search, cursor, limit = 20 } = {}) => {
    const list = (Array.isArray(toolkits) ? toolkits : [toolkits]).filter(Boolean);
    if (!list.length) return { items: [], nextCursor: null, total: 0 };
    const data = await request('GET', '/tools', {
      query: { toolkit_slug: list.join(','), search: search || undefined, cursor: cursor || undefined, limit },
    });
    return {
      items: (data?.items || []).map((item) => simplifyTool(item, list[0])).filter((item) => item.slug),
      nextCursor: data?.next_cursor || null,
      total: Number(data?.total_items) || 0,
    };
  };

  const getTool = async (slug) => simplifyTool(await request('GET', `/tools/${encodeURIComponent(slug)}`));

  const executeTool = async (toolSlug, { userId, connectedAccountId, args }) => {
    const data = await request('POST', `/tools/execute/${encodeURIComponent(toolSlug)}`, {
      body: { user_id: userId, connected_account_id: connectedAccountId, arguments: args || {} },
    });
    return { successful: Boolean(data?.successful), data: data?.data ?? null, error: data?.error || null };
  };

  // A raw call to the app's own REST API (e.g. GitHub's) made by Composio
  // with the user's connected account. Composio answers 200 and passes the
  // app's own status and body through, so errors are left to the caller.
  const proxy = async ({ userId, connectedAccountId, method = 'GET', endpoint, body }) => {
    const data = await request('POST', '/tools/execute/proxy', {
      // Big trees (a whole project in one request) take longer than a lookup.
      timeoutMs: 60 * 1000,
      body: {
        endpoint,
        method,
        connected_account_id: connectedAccountId,
        // Required when the Composio project has 2FA on; harmless otherwise.
        user_id: userId,
        ...(body !== undefined ? { body } : {}),
      },
    });
    return { status: Number(data?.status) || 0, data: data?.data ?? null, headers: data?.headers || {} };
  };

  return {
    proxy,
    listToolkits,
    getToolkit,
    listCategories,
    findOrCreateAuthConfig,
    createConnectLink,
    listConnections,
    deleteConnection,
    listTools,
    searchTools,
    getTool,
    executeTool,
  };
};

let sharedClient = null;
let sharedKey = null;

// The client for this server, or null when COMPOSIO_API_KEY is not set.
const getComposioClient = () => {
  const apiKey = process.env.COMPOSIO_API_KEY;
  if (!apiKey) return null;
  if (!sharedClient || sharedKey !== apiKey) {
    sharedClient = createComposioClient({ apiKey, baseUrl: process.env.COMPOSIO_BASE_URL || DEFAULT_BASE_URL });
    sharedKey = apiKey;
  }
  return sharedClient;
};

module.exports = { ComposioError, createComposioClient, getComposioClient, simplifyToolkit, toQuery };
