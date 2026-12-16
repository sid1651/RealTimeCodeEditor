// Optional Redis connections for the Socket.IO adapter and the rate
// limiters. They exist only when REDIS_URL is set; without it the server keeps
// everything in memory, as a single instance.
//
// ioredis (v5) rather than the `redis` package, because `redis` v5+ needs
// Node 20 and this app still declares Node 18.

let client;

const getRedisUrl = () => (process.env.REDIS_URL || '').trim();

const isRedisEnabled = () => Boolean(getRedisUrl());

const describeUrl = (url) => {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}`;
  } catch {
    return 'redis';
  }
};

const createClient = (name, options) => {
  const Redis = require('ioredis');
  const url = getRedisUrl();
  const redis = new Redis(url, { enableReadyCheck: true, connectionName: `kodikos-${name}`, ...options });
  let wasReady = false;
  let lastError = '';
  redis.on('ready', () => {
    console.log(`[redis:${name}] ${wasReady ? 'reconnected to' : 'connected to'} ${describeUrl(url)}`);
    wasReady = true;
    lastError = '';
  });
  redis.on('error', (error) => {
    // ioredis retries forever; log each distinct error once per outage.
    if (error.message === lastError) return;
    lastError = error.message;
    console.error(`[redis:${name}]`, error.message);
  });
  return redis;
};

// The client for rate-limit counters, created on first use; null when
// REDIS_URL is not set. While Redis is unreachable its commands fail at once
// (no offline queue), and the limiters let requests through instead of
// making them wait.
const getRedisClient = () => {
  if (!isRedisEnabled()) return null;
  if (!client) client = createClient('rate-limit', { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  return client;
};

// The client for the Socket.IO adapter. Its commands wait for Redis to come
// back instead of failing (the adapter does not handle those failures).
let adapterClient;
const getAdapterClient = () => {
  if (!isRedisEnabled()) return null;
  if (!adapterClient) adapterClient = createClient('socket.io', { maxRetriesPerRequest: null });
  return adapterClient;
};

// Resolves once the client is ready, or rejects after timeoutMs.
const waitForRedis = (redis, timeoutMs = 10000) => new Promise((resolve, reject) => {
  if (redis.status === 'ready') return resolve(redis);
  const timer = setTimeout(() => {
    cleanup();
    reject(new Error(`Redis was not ready after ${timeoutMs / 1000}s`));
  }, timeoutMs);
  const onReady = () => { cleanup(); resolve(redis); };
  const cleanup = () => {
    clearTimeout(timer);
    redis.off('ready', onReady);
  };
  redis.on('ready', onReady);
  return undefined;
});

module.exports = { getAdapterClient, getRedisClient, isRedisEnabled, waitForRedis };
