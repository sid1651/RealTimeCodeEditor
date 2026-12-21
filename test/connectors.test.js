const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { createComposioClient, toQuery } = require('../utils/composio');
const { createConnectorRouter } = require('../routes/connectorRoutes');
const { cleanSchema, createConnectorToolkit, mentionsToolkit, pickTools } = require('../utils/connectorTools');

// A fake fetch that records calls and answers from a route table.
const fakeFetch = (routes) => {
  const calls = [];
  const fn = async (url, init = {}) => {
    const parsed = new URL(url);
    const call = { method: init.method || 'GET', path: parsed.pathname, query: parsed.searchParams, headers: init.headers, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    const handler = routes[`${call.method} ${call.path}`];
    if (!handler) return { ok: false, status: 404, text: async () => JSON.stringify({ message: 'nope' }) };
    const { status = 200, body } = handler(call);
    return { ok: status < 400, status, text: async () => JSON.stringify(body) };
  };
  fn.calls = calls;
  return fn;
};

test('toQuery repeats array values and skips empty ones', () => {
  assert.equal(toQuery({ a: 'x', b: ['1', '2'], c: '', d: undefined }), '?a=x&b=1&b=2');
  assert.equal(toQuery({}), '');
});

test('Composio client sends the key, reuses an auth config and creates a sign-in link', async () => {
  const fetchImpl = fakeFetch({
    'GET /api/v3/toolkits': () => ({ body: { items: [{ slug: 'github', name: 'GitHub', meta: { description: 'Code', logo: 'https://logo', categories: [{ name: 'Developer Tools' }], tools_count: 42 }, composio_managed_auth_schemes: ['OAUTH2'] }], next_cursor: 'c2' } }),
    'GET /api/v3/auth_configs': () => ({ body: { items: [] } }),
    'POST /api/v3/auth_configs': () => ({ status: 201, body: { auth_config: { id: 'ac_1' } } }),
    'POST /api/v3/connected_accounts/link': () => ({ status: 201, body: { redirect_url: 'https://connect.composio.dev/x', connected_account_id: 'ca_1' } }),
    'GET /api/v3/connected_accounts': () => ({ body: { items: [
      { id: 'ca_1', toolkit: { slug: 'github' }, status: 'ACTIVE', user_id: 'u1' },
      { id: 'ca_other', toolkit: { slug: 'gmail' }, status: 'ACTIVE', user_id: 'someone-else' },
    ] } }),
  });
  const client = createComposioClient({ apiKey: 'key123', fetchImpl });

  const page = await client.listToolkits({ search: 'git' });
  assert.deepEqual(page.items[0], {
    slug: 'github', name: 'GitHub', description: 'Code', logo: 'https://logo',
    categories: ['Developer Tools'], toolsCount: 42, noAuth: false, managedAuth: true,
  });
  assert.equal(page.nextCursor, 'c2');
  assert.equal(fetchImpl.calls[0].headers['x-api-key'], 'key123');
  assert.equal(fetchImpl.calls[0].query.get('search'), 'git');

  const link = await client.createConnectLink({ toolkit: 'github', userId: 'u1', callbackUrl: 'http://localhost:3000/connectors' });
  assert.deepEqual(link, { redirectUrl: 'https://connect.composio.dev/x', connectionId: 'ca_1', expiresAt: null });
  const created = fetchImpl.calls.find((call) => call.method === 'POST' && call.path.endsWith('/auth_configs'));
  assert.deepEqual(created.body, { toolkit: { slug: 'github' }, auth_config: { type: 'use_composio_managed_auth' } });
  const linkCall = fetchImpl.calls.find((call) => call.path.endsWith('/connected_accounts/link'));
  assert.deepEqual(linkCall.body, { auth_config_id: 'ac_1', user_id: 'u1', callback_url: 'http://localhost:3000/connectors' });

  // The auth config is remembered, not created again.
  await client.createConnectLink({ toolkit: 'github', userId: 'u1', callbackUrl: 'x' });
  assert.equal(fetchImpl.calls.filter((call) => call.path.endsWith('/auth_configs')).length, 2);

  const connections = await client.listConnections('u1');
  assert.deepEqual(connections.map((item) => item.id), ['ca_1']);
  assert.deepEqual(fetchImpl.calls.at(-1).query.getAll('user_ids'), ['u1']);
});

test('Composio client prefers our own OAuth app over the managed one', async () => {
  const fetchImpl = fakeFetch({
    'GET /api/v3/auth_configs': () => ({ body: { items: [
      { id: 'ac_managed', toolkit: { slug: 'gmail' }, is_composio_managed: true },
      { id: 'ac_ours', toolkit: { slug: 'gmail' }, is_composio_managed: false },
    ] } }),
  });
  const client = createComposioClient({ apiKey: 'k', fetchImpl });
  assert.equal(await client.findOrCreateAuthConfig('gmail'), 'ac_ours');
});

test('Composio errors carry the HTTP status', async () => {
  const client = createComposioClient({ apiKey: 'k', fetchImpl: fakeFetch({}) });
  await assert.rejects(client.listCategories(), (error) => error.status === 404);
});

// --- Routes ---

const startApp = async (router) => {
  const app = express();
  app.use(express.json());
  app.use('/api/connectors', router);
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/connectors`;
  const call = async (method, path, body) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' } : { Origin: 'http://localhost:3000' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  return { call, close: () => new Promise((resolve) => server.close(resolve)) };
};

const fakeAuth = (req, res, next) => { req.user = { _id: 'u1', name: 'Ada' }; next(); };

const makeClient = () => {
  const calls = { listToolkits: 0, deleted: [], links: [] };
  return {
    calls,
    listToolkits: async (args) => { calls.listToolkits += 1; return { items: [{ slug: 'github', name: 'GitHub' }], nextCursor: null, total: 1, args }; },
    listCategories: async () => [{ id: 'dev', name: 'Developer Tools' }],
    getToolkit: async (slug) => ({ slug, name: slug.toUpperCase(), description: '', logo: '', categories: [], toolsCount: 3 }),
    listConnections: async (userId) => (userId === 'u1' ? [{ id: 'ca_1', toolkit: 'github', status: 'ACTIVE' }] : []),
    createConnectLink: async (args) => { calls.links.push(args); return { redirectUrl: 'https://connect.example/abc', connectionId: 'ca_2' }; },
    deleteConnection: async (id) => { calls.deleted.push(id); return {}; },
  };
};

test('connector routes answer 503 when no platform key is set', async () => {
  const app = await startApp(createConnectorRouter({ getClient: () => null, auth: fakeAuth }));
  try {
    assert.deepEqual((await app.call('GET', '/status')).body, { configured: false });
    const catalog = await app.call('GET', '/catalog');
    assert.equal(catalog.status, 503);
    assert.equal(catalog.body.configured, false);
    assert.equal((await app.call('POST', '/connect', { toolkit: 'github' })).status, 503);
  } finally {
    await app.close();
  }
});

test('connector routes require sign-in', async () => {
  const deny = (req, res) => res.status(401).json({ message: 'no' });
  const app = await startApp(createConnectorRouter({ getClient: makeClient, auth: deny }));
  try {
    assert.equal((await app.call('GET', '/catalog')).status, 401);
  } finally {
    await app.close();
  }
});

test('connector routes cache the catalog, start connections, and only disconnect your own accounts', async () => {
  const client = makeClient();
  const app = await startApp(createConnectorRouter({ getClient: () => client, auth: fakeAuth }));
  try {
    const first = await app.call('GET', '/catalog?search=Git');
    assert.equal(first.status, 200);
    assert.equal(first.body.items[0].slug, 'github');
    await app.call('GET', '/catalog?search=git');
    assert.equal(client.calls.listToolkits, 1, 'second search is served from cache');

    const categories = await app.call('GET', '/categories');
    assert.deepEqual(categories.body.items, [{ id: 'dev', name: 'Developer Tools' }]);

    const connections = await app.call('GET', '/connections');
    assert.equal(connections.body.items[0].id, 'ca_1');
    assert.equal(connections.body.toolkits.github.name, 'GITHUB');

    assert.equal((await app.call('POST', '/connect', { toolkit: '../etc' })).status, 400);
    const started = await app.call('POST', '/connect', { toolkit: 'Gmail' });
    assert.equal(started.status, 201);
    assert.equal(started.body.redirectUrl, 'https://connect.example/abc');
    assert.deepEqual(client.calls.links[0], {
      toolkit: 'gmail',
      userId: 'u1',
      callbackUrl: 'http://localhost:3000/connectors?connected=gmail',
    });

    assert.equal((await app.call('DELETE', '/connections/ca_someone_else')).status, 404);
    assert.deepEqual(client.calls.deleted, []);
    assert.equal((await app.call('DELETE', '/connections/ca_1')).status, 200);
    assert.deepEqual(client.calls.deleted, ['ca_1']);
  } finally {
    await app.close();
  }
});

test('connector routes limit how often one user starts connections', async () => {
  const client = makeClient();
  const app = await startApp(createConnectorRouter({ getClient: () => client, auth: fakeAuth }));
  try {
    let last;
    for (let i = 0; i < 21; i += 1) last = await app.call('POST', '/connect', { toolkit: 'github' });
    assert.equal(last.status, 429);
    assert.equal(client.calls.links.length, 20);
  } finally {
    await app.close();
  }
});

test('upstream failures become a generic 502', async () => {
  const client = { ...makeClient(), listToolkits: async () => { throw Object.assign(new Error('boom'), { status: 500 }); } };
  const app = await startApp(createConnectorRouter({ getClient: () => client, auth: fakeAuth }));
  try {
    const response = await app.call('GET', '/catalog');
    assert.equal(response.status, 502);
    assert.doesNotMatch(response.body.message, /boom/);
  } finally {
    await app.close();
  }
});

// --- AI tools ---

test('apps count as mentioned only by their names', () => {
  assert.equal(mentionsToolkit('Open a GitHub issue for this bug', 'github'), true);
  assert.equal(mentionsToolkit('Email this snippet to Sam', 'gmail'), true);
  assert.equal(mentionsToolkit('fix the issue in my click event handler', 'github'), false);
  assert.equal(mentionsToolkit('fix the issue in my click event handler', 'googlecalendar'), false);
});

test('cleanSchema keeps typed properties and drops unsupported keys', () => {
  const cleaned = cleanSchema({
    type: 'object',
    title: 'Args',
    properties: { owner: { type: 'string', title: 'Owner', examples: ['a'], default: 'x' }, repo: { type: 'string' } },
    required: ['owner', 'missing'],
  });
  assert.deepEqual(cleaned, {
    type: 'object',
    properties: { owner: { type: 'string' }, repo: { type: 'string' } },
    required: ['owner'],
    additionalProperties: false,
  });
});

test('the code chat offers app tools only when the message names a connected app', async () => {
  const executed = [];
  const listToolsCalls = [];
  const client = {
    listConnections: async () => [
      { id: 'ca_gh', toolkit: 'github', status: 'ACTIVE' },
      { id: 'ca_pending', toolkit: 'gmail', status: 'INITIATED' },
    ],
    listTools: async ({ toolkit }) => {
      listToolsCalls.push(toolkit);
      return Array.from({ length: 6 }, (_, i) => ({
        slug: `${toolkit.toUpperCase()}_TOOL_${i}`,
        description: `tool ${i}`,
        inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
        tags: ['readOnlyHint'],
      }));
    },
    getTool: async (slug) => ({ slug, name: slug, toolkit: 'github', tags: ['readOnlyHint'], inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } }),
    executeTool: async (slug, args) => { executed.push([slug, args]); return { successful: true, data: { url: 'https://github.com/x/y/issues/1' } }; },
  };
  const { buildConnectorTools } = createConnectorToolkit();

  const none = await buildConnectorTools({ client, userId: 'u1', prompt: 'refactor this function' });
  assert.deepEqual(none, { tools: {}, apps: [], named: [] });

  const pendingOnly = await buildConnectorTools({ client, userId: 'u1', prompt: 'email Sam' });
  assert.deepEqual(pendingOnly.apps, []);

  const { tools, apps } = await buildConnectorTools({ client, userId: 'u1', prompt: 'Create a GitHub issue for this bug' });
  assert.deepEqual(apps, ['github']);
  assert.ok(tools.findAppTools && tools.getAppToolDetails && tools.runAppTool, 'search, details and run are offered');
  assert.equal(Object.keys(tools).filter((name) => name.startsWith('GITHUB_')).length, 4, 'direct tools capped per app');
  const result = await tools.GITHUB_TOOL_0.execute({ title: 'Bug' }, { toolCallId: 't1', messages: [] });
  assert.deepEqual(result, { ok: true, data: { url: 'https://github.com/x/y/issues/1' } });
  assert.deepEqual(executed[0], ['GITHUB_TOOL_0', { userId: 'u1', connectedAccountId: 'ca_gh', args: { title: 'Bug' } }]);

  // The Connectors tab gets the app tools without naming an app.
  const appsMode = await buildConnectorTools({ client, userId: 'u1', prompt: 'what can you do', mode: 'apps' });
  assert.ok(appsMode.tools.runAppTool);

  // Tool lists are cached per app.
  await buildConnectorTools({ client, userId: 'u1', prompt: 'list my github repos' });
  assert.deepEqual(listToolsCalls, ['github']);
});

test('a failing app tool reports an error to the model instead of throwing', async () => {
  const client = {
    listConnections: async () => [{ id: 'ca', toolkit: 'slack', status: 'ACTIVE' }],
    listTools: async () => [{ slug: 'SLACK_LIST', description: 'list', inputSchema: {}, tags: ['readOnlyHint'] }],
    getTool: async (slug) => ({ slug, toolkit: 'slack', tags: ['readOnlyHint'], inputSchema: {} }),
    executeTool: async () => { throw new Error('network down'); },
  };
  const { buildConnectorTools } = createConnectorToolkit();
  const { tools } = await buildConnectorTools({ client, userId: 'u1', prompt: 'list my slack channels' });
  const result = await tools.SLACK_LIST.execute({}, { toolCallId: 't', messages: [] });
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.error, /network down/);
});

test('categories are counted and the most common kept', async () => {
  const rows = [
    ...Array(5).fill({ id: 'developer-tools', name: 'developer tools' }),
    ...Array(3).fill({ id: 'email', name: 'email' }),
    ...Array(9).fill({ id: 'popular', name: 'popular' }),
    { id: 'rare', name: 'rare' },
  ];
  const client = createComposioClient({ apiKey: 'k', fetchImpl: fakeFetch({ 'GET /api/v3/toolkits/categories': () => ({ body: { items: rows } }) }) });
  assert.deepEqual(await client.listCategories({ top: 2 }), [
    { id: 'developer-tools', name: 'Developer tools' },
    { id: 'email', name: 'Email' },
  ]);
});

test('pickTools matches the request and never offers destructive tools', () => {
  const tools = [
    { slug: 'GITHUB_ADD_A_REPOSITORY_COLLABORATOR', description: '', tags: [] },
    { slug: 'GITHUB_CREATE_AN_ISSUE', description: 'Create an issue', tags: [] },
    { slug: 'GITHUB_DELETE_A_REPOSITORY', description: 'Delete', tags: ['destructiveHint'] },
    { slug: 'GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER', description: 'List repos', tags: ['readOnlyHint'] },
  ];
  assert.equal(pickTools(tools, 'create a github issue for this bug', 1)[0].slug, 'GITHUB_CREATE_AN_ISSUE');
  assert.equal(pickTools(tools, 'list my github repos', 1)[0].slug, 'GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER');
  assert.ok(!pickTools(tools, 'delete my github repository', 4).some((t) => t.slug.includes('DELETE')));
});
