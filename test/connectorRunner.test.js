const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { checkArgs, createConnectorRunner, describeParams, toolKind } = require('../utils/connectorRunner');
const { createConnectorRouter } = require('../routes/connectorRoutes');
const { createConnectorToolkit } = require('../utils/connectorTools');

const TOOLS = {
  GITHUB_LIST_REPOS: { slug: 'GITHUB_LIST_REPOS', name: 'List repos', toolkit: 'github', tags: ['readOnlyHint'], inputSchema: { type: 'object', properties: { per_page: { type: 'integer' } } } },
  GITHUB_CREATE_AN_ISSUE: {
    slug: 'GITHUB_CREATE_AN_ISSUE',
    name: 'Create an issue',
    toolkit: 'github',
    tags: ['important'],
    inputSchema: { type: 'object', required: ['owner', 'repo', 'title'], properties: { owner: { type: 'string' }, repo: { type: 'string' }, title: { type: 'string', examples: ['Bug'] } } },
  },
  GITHUB_DELETE_A_REPOSITORY: { slug: 'GITHUB_DELETE_A_REPOSITORY', name: 'Delete a repo', toolkit: 'github', tags: ['destructiveHint'], inputSchema: { type: 'object', properties: {} } },
  GMAIL_SEND_EMAIL: { slug: 'GMAIL_SEND_EMAIL', name: 'Send email', toolkit: 'gmail', tags: [], inputSchema: { type: 'object', properties: { to: { type: 'string' } } } },
};

const fakeClient = () => {
  const executed = [];
  return {
    executed,
    listConnections: async (userId) => (userId === 'u1' ? [{ id: 'ca_gh', toolkit: 'github', status: 'ACTIVE' }] : []),
    getTool: async (slug) => {
      if (!TOOLS[slug]) { const error = new Error('no'); error.status = 404; throw error; }
      return TOOLS[slug];
    },
    searchTools: async ({ toolkits, search }) => ({
      items: Object.values(TOOLS).filter((item) => toolkits.includes(item.toolkit) && (!search || item.name.toLowerCase().includes(search.toLowerCase()))),
      nextCursor: null,
      total: 3,
    }),
    listTools: async () => [],
    executeTool: async (slug, payload) => { executed.push([slug, payload]); return { successful: true, data: { slug } }; },
  };
};

test('toolKind reads Composio tags', () => {
  assert.equal(toolKind(['readOnlyHint']), 'read');
  assert.equal(toolKind(['destructiveHint', 'readOnlyHint']), 'destructive');
  assert.equal(toolKind([]), 'write');
});

test('checkArgs drops unknown keys and reports missing required ones', () => {
  const { args, missing } = checkArgs(TOOLS.GITHUB_CREATE_AN_ISSUE, { owner: 'me', title: 'x', evil: 1, repo: '' });
  assert.deepEqual(args, { owner: 'me', title: 'x' });
  assert.deepEqual(missing, ['repo']);
  assert.equal(describeParams(TOOLS.GITHUB_CREATE_AN_ISSUE.inputSchema).find((p) => p.name === 'title').example, 'Bug');
});

test('the AI runs reads at once and queues writes for approval', async () => {
  const client = fakeClient();
  const runner = createConnectorRunner();

  const read = await runner.run({ client, userId: 'u1', slug: 'GITHUB_LIST_REPOS', args: {} });
  assert.equal(read.status, 'done');
  assert.equal(client.executed.length, 1);

  const write = await runner.run({ client, userId: 'u1', slug: 'GITHUB_CREATE_AN_ISSUE', args: { owner: 'a', repo: 'b', title: 'Bug' }, reason: 'file the bug' });
  assert.equal(write.status, 'needs_approval');
  assert.equal(client.executed.length, 1, 'nothing ran yet');
  assert.deepEqual(runner.listPending('u1').map((item) => item.tool), ['GITHUB_CREATE_AN_ISSUE']);
  assert.deepEqual(runner.listPending('u2'), []);

  // Another user cannot approve it.
  await assert.rejects(runner.approve({ client, userId: 'u2', id: write.action.id }), /expired or was already handled/);
  const approved = await runner.approve({ client, userId: 'u1', id: write.action.id });
  assert.equal(approved.ok, true);
  assert.deepEqual(client.executed[1], ['GITHUB_CREATE_AN_ISSUE', { userId: 'u1', connectedAccountId: 'ca_gh', args: { owner: 'a', repo: 'b', title: 'Bug' } }]);
  await assert.rejects(runner.approve({ client, userId: 'u1', id: write.action.id }), /already handled/, 'runs once');

  const another = await runner.run({ client, userId: 'u1', slug: 'GITHUB_DELETE_A_REPOSITORY', args: {} });
  assert.equal(runner.decline({ userId: 'u1', id: another.action.id }).status, 'declined');
  assert.equal(client.executed.length, 2);
});

test('runs need a connected app, valid arguments and a known tool', async () => {
  const client = fakeClient();
  const runner = createConnectorRunner();
  await assert.rejects(runner.run({ client, userId: 'u1', slug: 'GMAIL_SEND_EMAIL', args: { to: 'x' } }), /Connect gmail/);
  const invalid = await runner.run({ client, userId: 'u1', slug: 'GITHUB_CREATE_AN_ISSUE', args: { owner: 'a' } });
  assert.equal(invalid.status, 'invalid');
  assert.match(invalid.error, /repo, title/);
  await assert.rejects(runner.run({ client, userId: 'u1', slug: 'not a slug', args: {} }), /Unknown tool/);
  await assert.rejects(runner.run({ client, userId: 'u1', slug: 'GITHUB_NOPE', args: {} }), /Unknown tool/);
});

test('pending actions expire', async () => {
  let time = 0;
  const client = fakeClient();
  const runner = createConnectorRunner({ now: () => time });
  const queued = await runner.run({ client, userId: 'u1', slug: 'GITHUB_CREATE_AN_ISSUE', args: { owner: 'a', repo: 'b', title: 'c' } });
  time += 16 * 60 * 1000;
  await assert.rejects(runner.approve({ client, userId: 'u1', id: queued.action.id }), /expired/);
});

test('the AI can find and run any tool of a connected app', async () => {
  const client = fakeClient();
  const { buildConnectorTools } = createConnectorToolkit({ runner: createConnectorRunner() });
  const { tools } = await buildConnectorTools({ client, userId: 'u1', prompt: 'help', mode: 'apps' });
  const found = await tools.findAppTools.execute({ query: 'create' }, { toolCallId: 't', messages: [] });
  assert.deepEqual(found.tools.map((item) => [item.slug, item.kind]), [['GITHUB_CREATE_AN_ISSUE', 'write']]);
  const details = await tools.getAppToolDetails.execute({ toolSlug: 'github_create_an_issue' }, { toolCallId: 't', messages: [] });
  assert.deepEqual(details.params.map((item) => item.name), ['owner', 'repo', 'title']);
  const queued = await tools.runAppTool.execute({ toolSlug: 'GITHUB_CREATE_AN_ISSUE', arguments: { owner: 'a', repo: 'b', title: 'c' } }, { toolCallId: 't', messages: [] });
  assert.equal(queued.status, 'needs_approval');
  assert.ok(queued.actionId);
  const unknown = await tools.runAppTool.execute({ toolSlug: 'GITHUB_NOPE', arguments: {} }, { toolCallId: 't', messages: [] });
  assert.equal(unknown.ok, false);
});

test('connector routes browse tools, run them, and approve queued actions', async () => {
  const client = fakeClient();
  const runner = createConnectorRunner();
  const app = express();
  app.use(express.json());
  app.use('/api/connectors', createConnectorRouter({
    getClient: () => client,
    auth: (req, res, next) => { req.user = { _id: req.get('x-user') || 'u1' }; next(); },
    runner,
  }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/connectors`;
  const post = (path, body, user = 'u1') => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': user }, body: JSON.stringify(body || {}) });
  try {
    let res = await fetch(`${base}/tools?toolkit=github&search=issue`);
    assert.deepEqual((await res.json()).items.map((item) => item.slug), ['GITHUB_CREATE_AN_ISSUE']);
    assert.equal((await fetch(`${base}/tools?toolkit=bad%20slug`)).status, 400);

    res = await fetch(`${base}/tools/GITHUB_CREATE_AN_ISSUE`);
    assert.equal((await res.json()).params.length, 3);
    assert.equal((await fetch(`${base}/tools/GITHUB_NOPE`)).status, 404);

    res = await post('/tools/GITHUB_CREATE_AN_ISSUE/run', { args: { owner: 'a', repo: 'b', title: 'c' } });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ok, true, "a person's click runs writes");
    assert.equal((await post('/tools/GITHUB_DELETE_A_REPOSITORY/run', { args: {} })).status, 428, 'destructive needs confirm');
    assert.equal((await post('/tools/GITHUB_DELETE_A_REPOSITORY/run', { args: {}, confirm: true })).status, 200);
    assert.equal((await post('/tools/GITHUB_CREATE_AN_ISSUE/run', { args: {} })).status, 400);
    assert.equal((await post('/tools/GMAIL_SEND_EMAIL/run', { args: { to: 'x' } })).status, 409);

    const queued = await runner.run({ client, userId: 'u1', slug: 'GITHUB_CREATE_AN_ISSUE', args: { owner: 'a', repo: 'b', title: 'c' } });
    res = await fetch(`${base}/actions`);
    assert.equal((await res.json()).items.length, 1);
    assert.equal((await post(`/actions/${queued.action.id}/approve`, {}, 'u2')).status, 404);
    res = await post(`/actions/${queued.action.id}/approve`);
    assert.equal((await res.json()).ok, true);
    assert.equal((await post(`/actions/${queued.action.id}/decline`)).status, 404);
  } finally {
    server.close();
  }
});

test('rankTools puts the closest tool name first', () => {
  const { rankTools } = require('../utils/connectorTools');
  const tools = [
    { slug: 'GITHUB_ACTIVITY_LIST_REPO_S_STARRED_BY_AUTHENTICATED_USER', description: '' },
    { slug: 'GITHUB_LIST_PULL_REQUESTS_FILES', description: '' },
    { slug: 'GITHUB_LIST_PULL_REQUESTS', description: 'Lists pull requests' },
  ];
  assert.equal(rankTools(tools, 'list pull requests')[0].slug, 'GITHUB_LIST_PULL_REQUESTS');
  assert.equal(rankTools(tools, '').length, 3);
});

test('rankTools puts deprecated tools last, with or without a search', () => {
  const { rankTools } = require('../utils/connectorTools');
  const tools = [
    { slug: 'GITHUB_OLD_LIST', description: 'Deprecated: use list instead.' },
    { slug: 'GITHUB_LIST', description: 'Lists things' },
  ];
  assert.deepEqual(rankTools(tools, '').map((item) => item.slug), ['GITHUB_LIST', 'GITHUB_OLD_LIST']);
  assert.deepEqual(rankTools(tools, 'old list').map((item) => item.slug), ['GITHUB_LIST', 'GITHUB_OLD_LIST']);
});
