const { jsonSchema, tool } = require('ai');

// Tools from the user's connected apps, for the room AI. To keep the prompt
// small (and the model from wandering into apps nobody asked about), an app's
// tools are offered only when it is on the allow-list, the user has connected
// it, and their latest message names it.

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
const MAX_RESULT_CHARACTERS = 4000;
const TOOL_LIST_TTL_MS = 30 * 60 * 1000;

const parseList = (value) => (value || '').split(',').map((item) => item.trim()).filter(Boolean);

const getAllowedToolkits = () => {
  const fromEnv = parseList(process.env.CONNECTOR_AI_TOOLKITS).map((item) => item.toLowerCase());
  return fromEnv.length ? fromEnv : DEFAULT_AI_TOOLKITS;
};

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

const truncateResult = (value) => {
  const text = JSON.stringify(value ?? null);
  if (text.length <= MAX_RESULT_CHARACTERS) return value;
  return { truncated: true, preview: text.slice(0, MAX_RESULT_CHARACTERS) };
};

const createConnectorToolkit = ({ now = () => Date.now() } = {}) => {
  const toolListCache = new Map();

  const toolsFor = async (client, toolkit) => {
    const hit = toolListCache.get(toolkit);
    if (hit && hit.expiresAt > now()) return hit.value;
    const value = await client.listTools({ toolkit, important: true, limit: 20 });
    toolListCache.set(toolkit, { value, expiresAt: now() + TOOL_LIST_TTL_MS });
    return value;
  };

  // Returns { tools, apps } where tools is an AI SDK tool map.
  const buildConnectorTools = async ({ client, userId, prompt = '' }) => {
    if (!client || !userId || !prompt) return { tools: {}, apps: [] };
    const allowed = getAllowedToolkits();
    const wanted = allowed.filter((slug) => mentionsToolkit(prompt, slug));
    if (!wanted.length) return { tools: {}, apps: [] };

    const connections = (await client.listConnections(userId, { toolkits: wanted, statuses: ['ACTIVE'] }))
      .filter((item) => item.status === 'ACTIVE' && wanted.includes(item.toolkit));
    if (!connections.length) return { tools: {}, apps: [] };

    const allowedSlugs = getAllowedToolSlugs();
    const tools = {};
    const apps = [];
    for (const connection of connections) {
      if (apps.includes(connection.toolkit)) continue;
      apps.push(connection.toolkit);
      const available = await toolsFor(client, connection.toolkit);
      const picked = (allowedSlugs.length
        ? available.filter((item) => allowedSlugs.includes(item.slug))
        : available
      ).slice(0, MAX_TOOLS_PER_TOOLKIT);

      for (const item of picked) {
        if (Object.keys(tools).length >= MAX_TOOLS_TOTAL) break;
        tools[item.slug] = tool({
          description: `[${connection.toolkit}, the user's connected account] ${item.description}`.slice(0, 600),
          inputSchema: jsonSchema(cleanSchema(item.inputSchema)),
          execute: async (args) => {
            try {
              const result = await client.executeTool(item.slug, {
                userId,
                connectedAccountId: connection.id,
                args,
              });
              return result.successful
                ? { ok: true, data: truncateResult(result.data) }
                : { ok: false, error: `${result.error || 'The app returned an error.'}`.slice(0, 500) };
            } catch (error) {
              console.error('[connectors:tool]', item.slug, error.message);
              return { ok: false, error: 'The app could not be reached. Try again later.' };
            }
          },
        });
      }
    }
    return { tools, apps };
  };

  return { buildConnectorTools };
};

const { buildConnectorTools } = createConnectorToolkit();

module.exports = {
  DEFAULT_AI_TOOLKITS,
  buildConnectorTools,
  cleanSchema,
  createConnectorToolkit,
  mentionsToolkit,
};
