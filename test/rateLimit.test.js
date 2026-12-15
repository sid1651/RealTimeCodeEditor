const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const { clientKey, createRateLimiters, envName, resolveLimit } = require('../utils/rateLimit');
const { createCodeChangeThrottle } = require('../utils/socketThrottle');
const { createAgentHub } = require('../mcp/agents');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

// Starts an Express app on a random port; returns { url, close }.
const listen = (app) => new Promise((resolve) => {
  const server = http.createServer(app);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    resolve({
      url: `http://127.0.0.1:${port}`,
      close: () => new Promise((done) => {
        server.closeAllConnections?.();
        server.close(done);
      }),
    });
  });
});

const withApp = async (setup, fn) => {
  const app = express();
  app.use(express.json());
  setup(app);
  const server = await listen(app);
  try {
    return await fn(server.url);
  } finally {
    await server.close();
  }
};

const ok = (req, res) => res.json({ ok: true });

test('clientKey uses a verified user id, else the IP', () => {
  const ip = { ip: '203.0.113.9', headers: {} };
  assert.equal(clientKey({ ...ip, user: { _id: 'u1' } }), 'user:u1');
  assert.equal(clientKey({ ...ip, agentUserId: 'u2' }), 'user:u2');
  assert.equal(clientKey({ ...ip, auth: { extra: { userId: 'u3' } } }), 'user:u3');

  const session = jwt.sign({ userId: 'u4' }, process.env.JWT_SECRET);
  assert.equal(clientKey({ ...ip, headers: { authorization: `Bearer ${session}` } }), 'user:u4');

  // A forged or opaque token does not pick the key.
  const forged = jwt.sign({ userId: 'u5' }, 'not-the-secret');
  assert.equal(clientKey({ ...ip, headers: { authorization: `Bearer ${forged}` } }), 'ip:203.0.113.9');
  assert.equal(clientKey({ ...ip, headers: { authorization: 'Bearer kdk_made_up' } }), 'ip:203.0.113.9');
  assert.equal(clientKey(ip), 'ip:203.0.113.9');
});

test('limits can be changed with environment variables', () => {
  assert.equal(envName('executeDaily'), 'RATE_LIMIT_EXECUTE_DAILY');
  assert.equal(resolveLimit('execute', {}), 20);
  assert.equal(resolveLimit('execute', { RATE_LIMIT_EXECUTE: '5' }), 5);
  assert.equal(resolveLimit('execute', { RATE_LIMIT_EXECUTE: 'lots' }), 20);
  assert.equal(resolveLimit('ai', { AI_REQUESTS_PER_MINUTE: '30' }), 30);
  assert.equal(resolveLimit('ai', { AI_REQUESTS_PER_MINUTE: '30', RATE_LIMIT_AI: '7' }), 7);
});

test('a limit returns a JSON 429 with a message once used up', async () => {
  const limiters = createRateLimiters({ env: {}, overrides: { execute: { limit: 2 } } });
  await withApp((app) => app.post('/api/execute', limiters.execute, ok), async (url) => {
    const run = () => fetch(`${url}/api/execute`, { method: 'POST' });
    assert.equal((await run()).status, 200);
    const second = await run();
    assert.equal(second.status, 200);
    assert.match(second.headers.get('ratelimit') || '', /remaining=0/);

    const third = await run();
    assert.equal(third.status, 429);
    assert.match(third.headers.get('content-type'), /application\/json/);
    const body = await third.json();
    assert.match(body.message, /running code too often/);
    assert.ok(body.retryAfterSeconds >= 1);
    assert.ok(Number(third.headers.get('retry-after')) >= 1);
  });
});

test('signed-in users are counted separately from each other', async () => {
  const limiters = createRateLimiters({ env: {}, overrides: { auth: { limit: 1 } } });
  const as = (userId) => ({ authorization: `Bearer ${jwt.sign({ userId }, process.env.JWT_SECRET)}` });
  await withApp((app) => app.put('/api/auth/password', limiters.auth, ok), async (url) => {
    const put = (headers) => fetch(`${url}/api/auth/password`, { method: 'PUT', headers });
    assert.equal((await put(as('alice'))).status, 200);
    assert.equal((await put(as('alice'))).status, 429);
    assert.equal((await put(as('bob'))).status, 200);
  });
});

test('the MCP limit answers with a JSON-RPC error', async () => {
  const limiters = createRateLimiters({ env: {}, overrides: { mcp: { limit: 1 } } });
  await withApp((app) => app.post('/mcp', limiters.mcp, ok), async (url) => {
    await fetch(`${url}/mcp`, { method: 'POST' });
    const res = await fetch(`${url}/mcp`, { method: 'POST' });
    assert.equal(res.status, 429);
    const body = await res.json();
    assert.equal(body.jsonrpc, '2.0');
    assert.equal(body.error.code, -32000);
    assert.match(body.error.message, /Too many requests/);
  });
});

test('the global /api limit skips the health check and the agent helper', async () => {
  const limiters = createRateLimiters({ env: {}, overrides: { api: { limit: 1 } } });
  await withApp((app) => {
    app.use('/api', limiters.api);
    app.get('/api/health', ok);
    app.get('/api/agents/agent/next', ok);
    app.get('/api/rooms/x', ok);
  }, async (url) => {
    for (let i = 0; i < 5; i += 1) {
      assert.equal((await fetch(`${url}/api/health`)).status, 200);
      assert.equal((await fetch(`${url}/api/agents/agent/next`)).status, 200);
    }
    assert.equal((await fetch(`${url}/api/rooms/x`)).status, 200);
    assert.equal((await fetch(`${url}/api/rooms/x`)).status, 429);
  });
});

test('RATE_LIMIT_DISABLED turns every limit off', async () => {
  const limiters = createRateLimiters({ env: { RATE_LIMIT_DISABLED: 'true' }, overrides: { execute: { limit: 1 } } });
  await withApp((app) => app.post('/api/execute', limiters.execute, ok), async (url) => {
    for (let i = 0; i < 3; i += 1) {
      assert.equal((await fetch(`${url}/api/execute`, { method: 'POST' })).status, 200);
    }
  });
});

test('agent pairing is limited, the helper long-poll has a high ceiling', async () => {
  const limiters = createRateLimiters({ env: {}, overrides: { agentLink: { limit: 1 } } });
  const provider = {
    verifyAccessToken: async (token) => {
      if (token !== 'agent-token') throw new Error('bad token');
      return { clientId: 'kodikos-agent', extra: { userId: 'u1', tokenId: 't1' } };
    },
  };
  const hub = createAgentHub({
    io: { of: () => ({ to: () => ({ emit() {} }) }) },
    provider,
    mcpUrl: new URL('http://localhost/mcp'),
    appUrl: () => 'http://localhost',
    limiters,
  });
  await withApp((app) => app.use('/api/agents', hub.router), async (url) => {
    const start = () => fetch(`${url}/api/agents/link/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hostname: 'laptop' }),
    });
    assert.equal((await start()).status, 200);
    const limited = await start();
    assert.equal(limited.status, 429);
    assert.match((await limited.json()).message, /pairing attempts/);

    // An unknown agent gets its usual 404 (not a 429) many times over.
    const auth = { authorization: 'Bearer agent-token' };
    for (let i = 0; i < 50; i += 1) {
      const res = await fetch(`${url}/api/agents/agent/next?agentId=agt_unknown1`, { headers: auth });
      assert.equal(res.status, 404);
    }
  });
});

test('code changes over the limit are held and the latest one is sent', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sent = [];
  const throttle = createCodeChangeThrottle({ limit: 3, windowMs: 1000, now: () => Date.now() });

  for (let i = 1; i <= 10; i += 1) {
    throttle.submit('room\u0000js', () => sent.push(`js${i}`));
  }
  throttle.submit('room\u0000css', () => sent.push('css1'));
  assert.deepEqual(sent, ['js1', 'js2', 'js3']);
  assert.equal(throttle.heldCount, 2);

  t.mock.timers.tick(1000);
  assert.deepEqual(sent, ['js1', 'js2', 'js3', 'js10', 'css1']);
  assert.equal(throttle.heldCount, 0);

  // A new window after a quiet second relays straight away again.
  t.mock.timers.tick(1000);
  throttle.submit('room\u0000js', () => sent.push('js11'));
  assert.equal(sent.at(-1), 'js11');
});

test('closing the throttle sends what it holds', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sent = [];
  const throttle = createCodeChangeThrottle({ limit: 1, windowMs: 1000, now: () => Date.now() });
  throttle.submit('k', () => sent.push(1));
  throttle.submit('k', () => sent.push(2));
  throttle.submit('k', () => sent.push(3));
  throttle.close();
  assert.deepEqual(sent, [1, 3]);
  t.mock.timers.tick(2000);
  assert.deepEqual(sent, [1, 3]);
});

// Runs only with a Redis to talk to, e.g. TEST_REDIS_URL=redis://127.0.0.1:6379
test('counts are shared through Redis', { skip: !process.env.TEST_REDIS_URL && 'set TEST_REDIS_URL to run' }, async () => {
  const Redis = require('ioredis');
  const redis = new Redis(process.env.TEST_REDIS_URL);
  try {
    const keys = await redis.keys('kodikos:rl:execute:*');
    if (keys.length) await redis.del(...keys);
    // Two separate limiter sets, as two server instances would have.
    const a = createRateLimiters({ redis, env: {}, overrides: { execute: { limit: 2 } } });
    const b = createRateLimiters({ redis, env: {}, overrides: { execute: { limit: 2 } } });
    await withApp((app) => app.post('/a', a.execute, ok).post('/b', b.execute, ok), async (url) => {
      assert.equal((await fetch(`${url}/a`, { method: 'POST' })).status, 200);
      assert.equal((await fetch(`${url}/b`, { method: 'POST' })).status, 200);
      assert.equal((await fetch(`${url}/a`, { method: 'POST' })).status, 429);
    });
  } finally {
    const keys = await redis.keys('kodikos:rl:execute:*');
    if (keys.length) await redis.del(...keys);
    await redis.quit();
  }
});
