const { jsonSchema, tool } = require('ai');

// Tools from the user's connected apps, for the room AI. The AI can reach
// every tool of every connected app: it searches them (findAppTools), reads
// one tool's parameters (getAppToolDetails) and runs it (runAppTool). Apps the
// message names also get a few direct tools, so simple requests take one step.
// Writes always wait for the user's approval (utils/connectorRunner.js).

// Apps people often name; kept for the aliases below and for reference.
const DEFAULT_AI_TOOLKITS = [
  'github', 'gmail', 'googledrive', 'googledocs', 'googlesheets',
  'googlecalendar', 'notion', 'slack', 'supabase', 'linear',
];

// Words that count as naming an app in a message.
const TOOLKIT_ALIASES = {
  github: ['github', 'pull request'],
  gmail: ['gmail', 'email', 'inbox'],
  googledrive: ['google drive', 'gdrive'],
  googledocs: ['google docs', 'google doc'],
  googlesheets: ['google sheets', 'google sheet', 'spreadsheet'],
  googlecalendar: ['google calendar', 'calendar'],
  notion: ['notion'],
  slack: ['slack'],
  supabase: ['supabase'],
  linear: ['linear'],
};

const MAX_TOOLS_PER_TOOLKIT = Math.max(1, Number(process.env.CONNECTOR_AI_TOOLS_PER_APP) || 4);
const MAX_TOOLS_TOTAL = Math.max(1, Number(process.env.CONNECTOR_AI_MAX_TOOLS) || 8);
const TOOL_LIST_TTL_MS = 30 * 60 * 1000;

const parseList = (value) => (value || '').split(',').map((item) => item.trim()).filter(Boolean);

// Exact tool slugs (e.g. GITHUB_CREATE_AN_ISSUE) to offer instead of each
// app's "important" tools. Optional.
const getAllowedToolSlugs = () => parseList(process.env.CONNECTOR_AI_TOOLS).map((item) => item.toUpperCase());

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const mentionsToolkit = (prompt, slug) => {
  const words = TOOLKIT_ALIASES[slug] || [slug];
  return words.some((word) => new RegExp(`\\b${escapeRegExp(word)}s?\\b`, 'i').test(prompt));
};

// Groq and other providers reject some JSON-schema features; keep the shape
// the model needs (an object with typed properties) and drop the rest.
const cleanSchema = (schema) => {
  const source = schema && typeof schema === 'object' ? schema : {};
  const properties = {};
  for (const [name, value] of Object.entries(source.properties || {}).slice(0, 25)) {
    if (!value || typeof value !== 'object') continue;
    const { examples, default: _default, file_uploadable: _upload, title: _title, ...rest } = value;
    if (typeof rest.description === 'string') rest.description = rest.description.slice(0, 300);
    properties[name] = rest;
  }
  const required = Array.isArray(source.required) ? source.required.filter((name) => name in properties) : [];
  return { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false };
};

const STOP_WORDS = new Set(['the', 'a', 'an', 'to', 'for', 'of', 'in', 'on', 'my', 'me', 'and', 'with', 'this', 'that', 'it', 'please', 'from', 'is', 'are', 'all']);
const WRITE_WORDS = /\b(add|create|send|post|reply|comment|open|make|write|update|edit|draft|schedule|invite|upload|share|star|merge|close|label|assign|insert|append)\b/i;

// Short forms people type, mapped to the words tool names use.
const SHORT_FORMS = { repo: 'repository', repos: 'repository', repositorie: 'repository', pr: 'pull', prs: 'pull', mail: 'email', msg: 'message', doc: 'document', docs: 'document' };

const wordsOf = (text) => (text.toLowerCase().match(/[a-z0-9]+/g) || [])
  .map((word) => SHORT_FORMS[word] || word)
  .map((word) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word))
  .map((word) => SHORT_FORMS[word] || word)
  .filter((word) => word.length > 1 && !STOP_WORDS.has(word));

// Pick the app's tools that best match what the user asked. Tools the app
// marks as destructive (delete, trash…) are never offered.
const pickTools = (tools, prompt, max) => {
  const asked = new Set(wordsOf(prompt));
  const wantsWrite = WRITE_WORDS.test(prompt);
  return tools
    .filter((item) => !(item.tags || []).includes('destructiveHint'))
    .map((item, index) => {
      const slugWords = wordsOf(item.slug.replace(/_/g, ' '));
      const descriptionWords = wordsOf(item.description || '').slice(0, 40);
      let score = 0;
      for (const word of new Set(slugWords)) if (asked.has(word)) score += 3;
      for (const word of new Set(descriptionWords)) if (asked.has(word)) score += 1;
      const readOnly = (item.tags || []).includes('readOnlyHint');
      if (!wantsWrite && readOnly) score += 1;
      return { item, score, index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, max)
    .map(({ item }) => item);
};

// Composio's search finds tools but does not order them by relevance. Rank
// by the asked words found in the tool name (most), then its description;
// tools Composio marks "important" break ties.
// Tools Composio has replaced say so at the start of their description.
const isDeprecated = (item) => /^\s*deprecated\b/i.test(item.description || '');

const rankTools = (tools, query) => {
  const asked = new Set(wordsOf(query || ''));
  return tools
    .map((item, index) => {
      // Replaced tools always go last.
      if (isDeprecated(item)) return { item, score: -1000, index };
      if (!asked.size) return { item, score: 0, index };
      const slugWords = new Set(wordsOf(item.slug.replace(/_/g, ' ')));
      const descriptionWords = new Set(wordsOf(item.description || '').slice(0, 40));
      let score = 0;
      for (const word of asked) {
        if (slugWords.has(word)) score += 3;
        else if (descriptionWords.has(word)) score += 1;
      }
      // Fewer extra words in the name: a closer match.
      score -= Math.max(0, slugWords.size - asked.size) * 0.1;
      if ((item.tags || []).includes('important')) score += 0.5;
      return { item, score, index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ item }) => item);
};

const RUN_DESCRIPTION_NOTE = 'Read-only tools run at once. Tools that create, send, update or delete are queued for the user to approve in the room; then tell the user it is waiting for their approval.';

// Apps the AI may use: every connected app, or only those listed in
// CONNECTOR_AI_TOOLKITS when that is set.
const appAllowed = (slug) => {
  const fromEnv = parseList(process.env.CONNECTOR_AI_TOOLKITS).map((item) => item.toLowerCase());
  return !fromEnv.length || fromEnv.includes(slug);
};

// For the model: what a run returned, minus anything it does not need.
const forModel = (result) => {
  if (result.status === 'needs_approval') {
    return {
      status: 'needs_approval',
      actionId: result.action.id,
      action: result.action,
      message: 'Queued. The user must approve this in the room before it runs. Do not call it again.',
    };
  }
  if (result.status === 'invalid') return { ok: false, error: result.error, params: result.params };
  return { ok: result.ok, ...(result.ok ? { data: result.data } : { error: result.error }) };
};

const createConnectorToolkit = ({ now = () => Date.now(), runner: givenRunner } = {}) => {
  const toolListCache = new Map();
  const runner = givenRunner || require('./connectorRunner').createConnectorRunner({ now });
  const { describeTool, RunnerError } = require('./connectorRunner');

  const importantTools = async (client, toolkit) => {
    const hit = toolListCache.get(toolkit);
    if (hit && hit.expiresAt > now()) return hit.value;
    const value = await client.listTools({ toolkit, important: true, limit: 50 });
    toolListCache.set(toolkit, { value, expiresAt: now() + TOOL_LIST_TTL_MS });
    return value;
  };

  const safeRun = async (params) => {
    try {
      return forModel(await runner.run({ ...params, by: 'ai' }));
    } catch (error) {
      if (error instanceof RunnerError) return { ok: false, error: error.message };
      console.error('[connectors:tool]', params.slug, error.message);
      return { ok: false, error: 'The app could not be reached. Try again later.' };
    }
  };

  // Returns { tools, apps, named }: an AI SDK tool map, the connected apps,
  // and the ones the user's message names.
  // mode 'apps' (the room's Connectors tab) always offers the app tools; the
  // code chat offers them only when the message names a connected app.
  const buildConnectorTools = async ({ client, userId, prompt = '', mode = 'code' }) => {
    if (!client || !userId || (!prompt && mode !== 'apps')) return { tools: {}, apps: [], named: [] };
    const connections = (await runner.activeConnections(client, userId)).filter((item) => appAllowed(item.toolkit));
    const apps = [...new Set(connections.map((item) => item.toolkit))];
    const named = apps.filter((slug) => mentionsToolkit(prompt, slug));
    if (!apps.length || (mode !== 'apps' && !named.length)) return { tools: {}, apps: [], named: [] };

    const tools = {};
    const appEnum = apps.slice(0, 50);

    tools.findAppTools = tool({
      description: `Search every tool of the user's connected apps (${appEnum.join(', ')}). Each app has hundreds of tools; search with a few words about the action, e.g. "list pull requests" or "send email". Returns tool slugs, what they do, kind (read, write, destructive) and required parameters.`,
      inputSchema: jsonSchema({
        type: 'object',
        properties: {
          query: { type: 'string', description: 'A few words describing the action.' },
          app: { type: 'string', enum: appEnum, description: 'Only this app. Leave out to search all connected apps.' },
        },
        required: ['query'],
        additionalProperties: false,
      }),
      execute: async ({ query, app }) => {
        try {
          const search = `${query || ''}`.slice(0, 120);
          const page = await client.searchTools({ toolkits: app ? [app] : appEnum, search, limit: 50 });
          return { tools: rankTools(page.items, search).slice(0, 8).map((item) => describeTool(item)), total: page.total };
        } catch (error) {
          console.error('[connectors:find]', error.message);
          return { tools: [], error: 'Tool search is unavailable right now.' };
        }
      },
    });

    tools.getAppToolDetails = tool({
      description: 'Get the full parameter list of one app tool before running it.',
      inputSchema: jsonSchema({
        type: 'object',
        properties: { toolSlug: { type: 'string', description: 'A slug from findAppTools, e.g. GITHUB_CREATE_AN_ISSUE.' } },
        required: ['toolSlug'],
        additionalProperties: false,
      }),
      execute: async ({ toolSlug }) => {
        try {
          const found = await runner.getTool(client, `${toolSlug || ''}`.toUpperCase());
          if (!apps.includes(found.toolkit)) return { ok: false, error: `${found.toolkit} is not connected.` };
          return describeTool(found, { withParams: true });
        } catch (error) {
          return { ok: false, error: error instanceof RunnerError ? error.message : 'Unavailable right now.' };
        }
      },
    });

    tools.runAppTool = tool({
      description: `Run one tool of a connected app on the user's own account. ${RUN_DESCRIPTION_NOTE}`,
      inputSchema: jsonSchema({
        type: 'object',
        properties: {
          toolSlug: { type: 'string', description: 'The tool slug, e.g. GITHUB_CREATE_AN_ISSUE.' },
          arguments: { type: 'object', description: 'The tool parameters, by name.', additionalProperties: true },
          reason: { type: 'string', description: 'One short sentence the user sees when approving.' },
        },
        required: ['toolSlug', 'arguments'],
        additionalProperties: false,
      }),
      execute: async ({ toolSlug, arguments: args, reason }) => safeRun({
        client,
        userId,
        slug: `${toolSlug || ''}`.toUpperCase(),
        args,
        reason,
      }),
    });

    // Shortcuts: the best-matching tools of the apps the message names, so
    // simple requests take one step. They go through the same approval rule.
    const allowedSlugs = getAllowedToolSlugs();
    let added = 0;
    for (const app of named) {
      let available = [];
      try {
        available = await importantTools(client, app);
      } catch (error) {
        console.error('[connectors:important]', app, error.message);
      }
      const picked = pickTools(
        allowedSlugs.length ? available.filter((item) => allowedSlugs.includes(item.slug)) : available,
        prompt,
        MAX_TOOLS_PER_TOOLKIT
      );
      for (const item of picked) {
        if (added >= MAX_TOOLS_TOTAL) break;
        added += 1;
        tools[item.slug] = tool({
          description: `[${app}, the user's connected account] ${item.description}`.slice(0, 600),
          inputSchema: jsonSchema(cleanSchema(item.inputSchema)),
          execute: async (args) => safeRun({ client, userId, slug: item.slug, args }),
        });
      }
    }
    return { tools, apps, named };
  };

  return { buildConnectorTools, runner };
};

const { sharedRunner } = require('./connectorRunner');

const { buildConnectorTools } = createConnectorToolkit({ runner: sharedRunner });

module.exports = {
  DEFAULT_AI_TOOLKITS,
  buildConnectorTools,
  cleanSchema,
  createConnectorToolkit,
  mentionsToolkit,
  pickTools,
  rankTools,
};
