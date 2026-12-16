const express = require('express');
const { protect } = require('../middleware/authMiddleware');
const { getComposioClient } = require('../utils/composio');

// Connectors: let a signed-in user connect their own apps (GitHub, Gmail,
// Notion…) through Composio, so the room AI can use them. Composio hosts the
// OAuth sign-in and stores the tokens; this server only passes our user id.

const CATALOG_TTL_MS = 10 * 60 * 1000;
const CONNECT_WINDOW_MS = 10 * 60 * 1000;
const CONNECTS_PER_WINDOW = 20;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

const getUserId = (user) => user?._id?.toString?.() || user?.id?.toString?.() || '';

// Where Composio sends the user's browser after they sign in to the app.
const resolveClientOrigin = (req) => {
  const configured = process.env.CLIENT_URL || process.env.FRONTEND_URL;
  if (configured) return configured.replace(/\/+$/, '');
  const origin = req.get('origin');
  if (origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  // The server also serves the built client, so its own address works.
  return `${req.protocol}://${req.get('host')}`;
};

const createConnectorRouter = ({ getClient = getComposioClient, auth = protect, now = () => Date.now() } = {}) => {
  const router = express.Router();
  const catalogCache = new Map();
  const connectWindows = new Map();

  const cached = async (key, load) => {
    const hit = catalogCache.get(key);
    if (hit && hit.expiresAt > now()) return hit.value;
    const value = await load();
    catalogCache.set(key, { value, expiresAt: now() + CATALOG_TTL_MS });
    // Searches make many keys; keep the cache from growing without bound.
    if (catalogCache.size > 300) catalogCache.delete(catalogCache.keys().next().value);
    return value;
  };

  const allowConnect = (userId) => {
    const current = connectWindows.get(userId);
    if (!current || current.resetAt <= now()) {
      connectWindows.set(userId, { count: 1, resetAt: now() + CONNECT_WINDOW_MS });
      return true;
    }
    if (current.count >= CONNECTS_PER_WINDOW) return false;
    current.count += 1;
    return true;
  };

  const handle = (fn) => async (req, res) => {
    const client = getClient();
    if (!client) {
      return res.status(503).json({ configured: false, message: 'Connectors are not configured on this server.' });
    }
    try {
      return await fn(req, res, client);
    } catch (error) {
      console.error('[connectors]', error.message);
      const status = error.status === 404 ? 404 : 502;
      return res.status(status).json({ message: status === 404 ? 'Not found.' : 'The connector service is unavailable right now.' });
    }
  };

  router.use(auth);

  router.get('/status', (req, res) => {
    res.json({ configured: Boolean(getClient()) });
  });

  router.get('/catalog', handle(async (req, res, client) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80) : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim().slice(0, 80) : '';
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.slice(0, 200) : '';
    const key = JSON.stringify({ search: search.toLowerCase(), category, cursor });
    const page = await cached(`toolkits:${key}`, () => client.listToolkits({ search, category, cursor }));
    res.json({ configured: true, ...page });
  }));

  router.get('/categories', handle(async (req, res, client) => {
    const items = await cached('categories', () => client.listCategories());
    res.json({ items });
  }));

  router.get('/connections', handle(async (req, res, client) => {
    const items = await client.listConnections(getUserId(req.user));
    // Add each app's name and logo so the Installed tab can show apps that
    // are not on the catalog page currently loaded.
    const slugs = [...new Set(items.map((item) => item.toolkit).filter(Boolean))];
    const toolkits = {};
    await Promise.all(slugs.map(async (slug) => {
      try {
        toolkits[slug] = await cached(`toolkit:${slug}`, () => client.getToolkit(slug));
      } catch {
        toolkits[slug] = { slug, name: slug, description: '', logo: '', categories: [], toolsCount: 0 };
      }
    }));
    res.json({ items, toolkits });
  }));

  router.post('/connect', handle(async (req, res, client) => {
    const userId = getUserId(req.user);
    const toolkit = typeof req.body?.toolkit === 'string' ? req.body.toolkit.trim().toLowerCase() : '';
    if (!SLUG_PATTERN.test(toolkit)) return res.status(400).json({ message: 'Pick an app to connect.' });
    if (!allowConnect(userId)) {
      return res.status(429).json({ message: 'Too many connection attempts. Please wait a few minutes.' });
    }
    const callbackUrl = `${resolveClientOrigin(req)}/connectors?connected=${encodeURIComponent(toolkit)}`;
    const link = await client.createConnectLink({ toolkit, userId, callbackUrl });
    res.status(201).json(link);
  }));

  // Called by the page after the user comes back from the app's sign-in.
  router.get('/connections/:id', handle(async (req, res, client) => {
    const items = await client.listConnections(getUserId(req.user));
    const found = items.find((item) => item.id === req.params.id);
    if (!found) return res.status(404).json({ message: 'Connection not found.' });
    res.json(found);
  }));

  router.delete('/connections/:id', handle(async (req, res, client) => {
    const items = await client.listConnections(getUserId(req.user));
    // Only disconnect an account that belongs to this user.
    if (!items.some((item) => item.id === req.params.id)) {
      return res.status(404).json({ message: 'Connection not found.' });
    }
    await client.deleteConnection(req.params.id);
    res.json({ ok: true });
  }));

  return router;
};

module.exports = createConnectorRouter();
module.exports.createConnectorRouter = createConnectorRouter;
module.exports.resolveClientOrigin = resolveClientOrigin;
