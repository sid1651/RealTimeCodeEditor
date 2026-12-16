// HTTP rate limits (express-rate-limit).
//
// Counters live in Redis when REDIS_URL is set, so every server instance
// shares them; otherwise each instance counts in memory. Requests are counted
// per signed-in user when the request carries a valid Kódikos session (or MCP
// / agent token, for limiters placed after that check), else per IP address.
//
// Each limit can be changed with an environment variable, e.g.
// RATE_LIMIT_EXECUTE=30 allows 30 code runs per window. RATE_LIMIT_DISABLED=true
// turns them all off (for local load testing).

const jwt = require('jsonwebtoken');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const MINUTE = 60 * 1000;

// name → { windowMs, limit, message }. `env` names the variable that
// overrides `limit`.
const LIMITS = {
  api: {
    windowMs: MINUTE,
    limit: 600,
    message: 'Too many requests. Please slow down and try again in a minute.',
  },
  auth: {
    windowMs: 15 * MINUTE,
    limit: 20,
    message: 'Too many sign-in attempts. Please wait 15 minutes and try again.',
  },
  execute: {
    windowMs: MINUTE,
    limit: 20,
    message: 'You are running code too often. Please wait a minute and try again.',
  },
  executeDaily: {
    windowMs: 24 * 60 * MINUTE,
    limit: 500,
    message: 'You have reached today\'s limit for running code. Please try again tomorrow.',
  },
  ai: {
    windowMs: MINUTE,
    limit: 12,
    env: 'AI_REQUESTS_PER_MINUTE',
    message: 'Too many AI requests. Please wait a moment and try again.',
  },
  mcp: {
    windowMs: MINUTE,
    limit: 120,
    message: 'Too many requests from this AI connection. Please wait a minute and try again.',
  },
  oauth: {
    windowMs: 15 * MINUTE,
    limit: 60,
    message: 'Too many authorization requests. Please wait a few minutes and try again.',
  },
  agentLink: {
    windowMs: 15 * MINUTE,
    limit: 10,
    message: 'Too many pairing attempts from this computer. Please wait 15 minutes and run the helper again.',
  },
  agentLinkPoll: {
    windowMs: 15 * MINUTE,
    limit: 400,
    message: 'Too many pairing checks. Please wait a few minutes and run the helper again.',
  },
  // The helper's long-poll (/agent/next) and progress events. Normal use is
  // well under 100 a minute; this only stops a runaway loop.
  agentHelper: {
    windowMs: MINUTE,
    limit: 1200,
    message: 'This helper is sending too many requests. It will retry shortly.',
  },
  agentTasks: {
    windowMs: MINUTE,
    limit: 20,
    message: 'Too many agent tasks. Please wait a minute before sending another.',
  },
};

const envName = (name) => `RATE_LIMIT_${name.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}`;

const resolveLimit = (name, env = process.env) => {
  const spec = LIMITS[name];
  const raw = env[envName(name)] ?? (spec.env ? env[spec.env] : undefined);
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : spec.limit;
};

const isDisabled = (env = process.env) => /^(1|true|yes)$/i.test(String(env.RATE_LIMIT_DISABLED || ''));

const userIdFromSession = (req) => {
  const header = req.headers?.authorization || '';
  if (!header.startsWith('Bearer ') || !process.env.JWT_SECRET) return null;
  try {
    const decoded = jwt.verify(header.slice(7).trim(), process.env.JWT_SECRET);
    return decoded?.userId ? String(decoded.userId) : null;
  } catch {
    return null;
  }
};

// Who a request counts against: a user id that has been verified (by the
// route's own auth middleware, or a valid Kódikos session JWT), else the IP.
// Unverified tokens never pick the key, so making one up does not get a
// fresh allowance.
const clientKey = (req) => {
  const userId = req.user?._id
    || req.agentUserId
    || req.auth?.extra?.userId
    || userIdFromSession(req);
  if (userId) return `user:${userId}`;
  return `ip:${ipKeyGenerator(req.ip || req.socket?.remoteAddress || '')}`;
};

const retryAfterSeconds = (req) => {
  const resetTime = req.rateLimit?.resetTime;
  if (!resetTime) return undefined;
  return Math.max(1, Math.ceil((new Date(resetTime).getTime() - Date.now()) / 1000));
};

const jsonHandler = (message) => (req, res, next, options) => {
  res.status(options.statusCode).json({
    message,
    retryAfterSeconds: retryAfterSeconds(req),
  });
};

// MCP clients expect JSON-RPC shaped errors.
const jsonRpcHandler = (message) => (req, res, next, options) => {
  res.status(options.statusCode).json({
    jsonrpc: '2.0',
    error: { code: -32000, message, data: { retryAfterSeconds: retryAfterSeconds(req) } },
    id: null,
  });
};

const passThrough = (req, res, next) => next();

// Until the client has connected once (server start), commands wait up to
// a few seconds for it. After that they fail at once while Redis is down, and
// the limiter lets the request through (passOnStoreError).
const firstConnection = new WeakMap();
const waitForFirstConnection = (redis) => {
  if (redis.status === 'ready') return Promise.resolve();
  if (!firstConnection.has(redis)) {
    firstConnection.set(redis, new Promise((resolve) => {
      const timer = setTimeout(resolve, 5000);
      redis.once('ready', () => { clearTimeout(timer); resolve(); });
    }));
  }
  return firstConnection.get(redis);
};

const createRedisStore = (redis, name) => {
  const { RedisStore } = require('rate-limit-redis');
  let connectedOnce = redis.status === 'ready';
  return new RedisStore({
    sendCommand: async (command, ...args) => {
      if (!connectedOnce) {
        await waitForFirstConnection(redis);
        connectedOnce = true;
      }
      return redis.call(command, ...args);
    },
    prefix: `kodikos:rl:${name}:`,
  });
};

// Builds one middleware per entry in LIMITS.
//   redis: an ioredis client, or null for in-memory counters.
//   overrides: { name: { limit, windowMs } }, used by the tests.
const createRateLimiters = ({ redis = null, env = process.env, overrides = {} } = {}) => {
  const disabled = isDisabled(env);
  const limiters = {};

  Object.keys(LIMITS).forEach((name) => {
    if (disabled) {
      limiters[name] = passThrough;
      return;
    }
    const spec = { ...LIMITS[name], limit: resolveLimit(name, env), ...overrides[name] };
    const handler = name === 'mcp' ? jsonRpcHandler(spec.message) : jsonHandler(spec.message);
    limiters[name] = rateLimit({
      windowMs: spec.windowMs,
      limit: spec.limit,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      keyGenerator: clientKey,
      handler,
      store: redis ? createRedisStore(redis, name) : undefined,
      // If Redis is unreachable, let requests through rather than fail them.
      passOnStoreError: true,
      // A per-limiter id keeps each limiter's counts apart in memory too.
      identifier: name,
      validate: { keyGeneratorIpFallback: false },
    });
  });

  // The global /api limit skips the health check and the agent helper's own
  // routes, which have their own limits (see mcp/agents.js).
  const apiLimiter = limiters.api;
  limiters.api = (req, res, next) => {
    if (req.path === '/health' || req.path.startsWith('/agents/agent/')) {
      return next();
    }
    return apiLimiter(req, res, next);
  };

  return limiters;
};

// The app's limiters, built once (Redis-backed when REDIS_URL is set).
let shared = null;
const getRateLimiters = () => {
  if (!shared) {
    const { getRedisClient } = require('./redis');
    shared = createRateLimiters({ redis: getRedisClient() });
  }
  return shared;
};

module.exports = { LIMITS, clientKey, createRateLimiters, envName, getRateLimiters, resolveLimit };
