// Runs any tool of a user's connected apps (all of each app's tools, not a
// short list), for both the Connectors page and the room AI.
//
// Safety: the AI runs read-only tools (Composio tags them readOnlyHint) at
// once. Anything that writes, sends or deletes is queued as a pending action
// the user approves or declines in the room. A person clicking Run on the
// Connectors page has approved it already; destructive tools also need an
// explicit confirm there.
const crypto = require('crypto');

const TOOL_TTL_MS = 30 * 60 * 1000;
const ACTION_TTL_MS = 15 * 60 * 1000;
const MAX_PENDING_PER_USER = 20;
// What the AI reads back from a tool (it shares the model's context).
const MAX_RESULT_CHARACTERS = 6000;
// What a person sees on screen after running or approving a tool.
const MAX_SHOWN_CHARACTERS = 200000;
const TOOL_SLUG_PATTERN = /^[A-Z0-9][A-Z0-9_]{1,119}$/;

// read: only reads. destructive: deletes or overwrites. write: anything else
// (create, send, update…). Untagged tools count as writes.
const toolKind = (tags = []) => {
  if (tags.includes('destructiveHint')) return 'destructive';
  if (tags.includes('readOnlyHint')) return 'read';
  return 'write';
};

const isToolSlug = (value) => typeof value === 'string' && TOOL_SLUG_PATTERN.test(value);

// The parameters a person (or the model) needs to fill in.
const describeParams = (schema = {}) => {
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  return Object.entries(schema.properties || {}).slice(0, 40).map(([name, value = {}]) => ({
    name,
    type: Array.isArray(value.type) ? value.type.find((item) => item !== 'null') || 'string' : value.type || (value.enum ? 'string' : 'object'),
    required: required.has(name),
    description: typeof value.description === 'string' ? value.description.slice(0, 400) : '',
    enum: Array.isArray(value.enum) ? value.enum.slice(0, 50) : undefined,
    example: Array.isArray(value.examples) ? value.examples[0] : undefined,
    default: value.default,
  }));
};

const describeTool = (tool, { withParams = false } = {}) => ({
  slug: tool.slug,
  name: tool.name,
  app: tool.toolkit,
  description: (tool.description || '').slice(0, withParams ? 1200 : 240),
  kind: toolKind(tool.tags),
  required: (tool.inputSchema?.required || []).slice(0, 12),
  ...(withParams ? { params: describeParams(tool.inputSchema) } : {}),
});

// Keeps the arguments the tool declares and reports missing required ones.
const checkArgs = (tool, args) => {
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const properties = tool.inputSchema?.properties || {};
  const known = Object.keys(properties);
  const clean = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === '') continue;
    if (!known.length || known.includes(key)) clean[key] = value;
  }
  const missing = (tool.inputSchema?.required || []).filter((name) => clean[name] === undefined || clean[name] === null);
  return { args: clean, missing };
};

const truncate = (value, limit = MAX_RESULT_CHARACTERS) => {
  const text = JSON.stringify(value ?? null);
  if (text.length <= limit) return value;
  return { truncated: true, preview: text.slice(0, limit) };
};

class RunnerError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const createConnectorRunner = ({ now = () => Date.now(), newId = () => crypto.randomUUID() } = {}) => {
  const toolCache = new Map();
  const pending = new Map();

  const getTool = async (client, slug) => {
    if (!isToolSlug(slug)) throw new RunnerError('Unknown tool.', 404);
    const hit = toolCache.get(slug);
    if (hit && hit.expiresAt > now()) return hit.value;
    let value;
    try {
      value = await client.getTool(slug);
    } catch (error) {
      if (error.status === 404 || error.status === 400) throw new RunnerError('Unknown tool.', 404);
      throw error;
    }
    if (!value?.slug) throw new RunnerError('Unknown tool.', 404);
    toolCache.set(slug, { value, expiresAt: now() + TOOL_TTL_MS });
    if (toolCache.size > 500) toolCache.delete(toolCache.keys().next().value);
    return value;
  };

  const activeConnections = async (client, userId) => (await client.listConnections(userId, { statuses: ['ACTIVE'] }))
    .filter((item) => item.status === 'ACTIVE' && item.toolkit);

  const connectionFor = async (client, userId, toolkit) => {
    const found = (await activeConnections(client, userId)).find((item) => item.toolkit === toolkit);
    if (!found) throw new RunnerError(`Connect ${toolkit} on the Connectors page first.`, 409);
    return found;
  };

  const execute = async (client, { userId, tool, connectionId, args, limit }) => {
    try {
      const result = await client.executeTool(tool.slug, { userId, connectedAccountId: connectionId, args });
      return result.successful
        ? { ok: true, data: truncate(result.data, limit) }
        : { ok: false, error: `${result.error || 'The app returned an error.'}`.slice(0, 600) };
    } catch (error) {
      console.error('[connectors:run]', tool.slug, error.message);
      return { ok: false, error: 'The app could not be reached. Try again later.' };
    }
  };

  const sweep = () => {
    const time = now();
    for (const [id, action] of pending) if (action.expiresAt <= time) pending.delete(id);
  };

  const publicAction = (action) => ({
    id: action.id,
    tool: action.tool.slug,
    name: action.tool.name,
    app: action.tool.toolkit,
    kind: toolKind(action.tool.tags),
    description: (action.tool.description || '').slice(0, 300),
    args: action.args,
    reason: action.reason,
    expiresAt: new Date(action.expiresAt).toISOString(),
  });

  // by: 'user' (a click on the Connectors page) or 'ai' (the room AI).
  const run = async ({ client, userId, slug, args, by = 'ai', confirmed = false, reason = '' }) => {
    const tool = await getTool(client, slug);
    const checked = checkArgs(tool, args);
    if (checked.missing.length) {
      return { status: 'invalid', ok: false, error: `Missing required ${checked.missing.join(', ')}.`, params: describeParams(tool.inputSchema) };
    }
    const connection = await connectionFor(client, userId, tool.toolkit);
    const kind = toolKind(tool.tags);

    if (by === 'user') {
      if (kind === 'destructive' && !confirmed) {
        throw new RunnerError('This tool can delete or overwrite data. Confirm to run it.', 428);
      }
      return { status: 'done', kind, ...(await execute(client, { userId, tool, connectionId: connection.id, args: checked.args, limit: MAX_SHOWN_CHARACTERS })) };
    }

    if (kind === 'read') {
      return { status: 'done', kind, ...(await execute(client, { userId, tool, connectionId: connection.id, args: checked.args })) };
    }

    sweep();
    const mine = [...pending.values()].filter((item) => item.userId === userId);
    if (mine.length >= MAX_PENDING_PER_USER) {
      throw new RunnerError('Too many actions are waiting for approval. Approve or decline some first.', 429);
    }
    const action = {
      id: newId(),
      userId,
      tool,
      connectionId: connection.id,
      args: checked.args,
      reason: `${reason || ''}`.slice(0, 300),
      expiresAt: now() + ACTION_TTL_MS,
    };
    pending.set(action.id, action);
    return { status: 'needs_approval', kind, action: publicAction(action) };
  };

  const takeAction = (id, userId) => {
    sweep();
    const action = pending.get(id);
    // Another user's action looks the same as a missing one.
    if (!action || action.userId !== userId) throw new RunnerError('This action has expired or was already handled.', 404);
    pending.delete(id);
    return action;
  };

  const approve = async ({ client, userId, id }) => {
    const action = takeAction(id, userId);
    const result = await execute(client, { userId, tool: action.tool, connectionId: action.connectionId, args: action.args, limit: MAX_SHOWN_CHARACTERS });
    return { status: 'done', action: publicAction(action), ...result };
  };

  const decline = ({ userId, id }) => ({ status: 'declined', action: publicAction(takeAction(id, userId)) });

  const listPending = (userId) => {
    sweep();
    return [...pending.values()].filter((item) => item.userId === userId).map(publicAction);
  };

  return { activeConnections, approve, decline, getTool, listPending, run };
};

const sharedRunner = createConnectorRunner();

module.exports = {
  RunnerError,
  checkArgs,
  createConnectorRunner,
  describeParams,
  describeTool,
  isToolSlug,
  sharedRunner,
  toolKind,
};
