// The Kódikos MCP server: tools an AI agent uses to work in a user's rooms.
// One McpServer is built per request (stateless Streamable HTTP); the
// authenticated user comes from the bearer token, never from tool input.

const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { z } = require('zod');
const User = require('../models/User');
const { ToolError } = require('./roomService');

const INSTRUCTIONS = `Kódikos is a real-time collaborative code editor. Each room is a project:
- React Studio rooms ("react") are multi-file React projects (src/App.jsx, src/main.jsx, package.json…). The live preview bundles them in the browser; npm imports resolve from esm.sh using versions in package.json, so add dependencies there. There is no terminal or npm install.
- Web rooms ("vanilla") have exactly index.html, style.css and script.js.
- Python / C / C++ rooms are multi-file projects like React Studio: create, rename and delete any file or folder. One file is the entry point that runs (main.py / main.c / main.cpp unless the room picked another; get_room shows it). Python imports between files and reads data files by relative path; C/C++ compiles every other source file without its own main() together with the entry.
Every write is saved and appears instantly in the editors of anyone who has the room open.

Work like this:
1. list_rooms (or create_room), then get_room for the file tree and read_files for the code you need.
2. Before a large change, save_checkpoint so the user can roll back.
3. Make focused edits with edit_file; use write_file for new files or full rewrites.
4. Verify: in React and web rooms call get_preview_logs with waitMs (about 4000) after editing to see console output and runtime errors from the live preview. In Python/C/C++ rooms call run_code. Fix what fails and verify again.
5. Finish with a short summary of what changed and the room link.`;

const json = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });

const withErrors = (handler) => async (args, extra) => {
  try {
    return await handler(args, extra);
  } catch (error) {
    const message = error instanceof ToolError ? error.message : 'Something went wrong on the Kódikos server.';
    if (!(error instanceof ToolError)) {
      console.error('[mcp] tool failed:', error);
    }
    return { isError: true, content: [{ type: 'text', text: message }] };
  }
};

const requireScope = (extra, scope) => {
  if (!extra.authInfo?.scopes?.includes(scope)) {
    throw new ToolError(`This connection was not granted ${scope}. Reconnect and allow it.`);
  }
};

const LANGUAGES = ['react', 'vanilla', 'python', 'c', 'cpp'];

const createMcpServer = ({ rooms, getTemplateCode, appUrl }) => {
  const server = new McpServer(
    { name: 'kodikos', title: 'Kódikos', version: '1.0.0' },
    { instructions: INSTRUCTIONS }
  );

  // The Kódikos helper names the tool it runs (e.g. "Claude Code") in a header,
  // so room activity reads "Claude Code edited src/App.jsx".
  const who = (extra) => {
    const named = extra.requestInfo?.headers?.['x-kodikos-agent'];
    const label = typeof named === 'string' ? named.replace(/[^\w .()'’-]/g, '').trim().slice(0, 40) : '';
    return {
      userId: extra.authInfo.extra.userId,
      agent: label || extra.authInfo.extra.clientName,
    };
  };

  server.registerTool(
    'list_rooms',
    {
      title: 'List rooms',
      description: 'List the rooms you own or collaborate on, most recently edited first.',
      inputSchema: { query: z.string().optional().describe('Filter by title or language') },
      annotations: { readOnlyHint: true },
    },
    withErrors(async ({ query }, extra) => {
      requireScope(extra, 'rooms:read');
      return json({ rooms: await rooms.listRooms({ userId: who(extra).userId, appUrl: appUrl(), query }) });
    })
  );

  server.registerTool(
    'get_room',
    {
      title: 'Get room',
      description: 'Get a room\'s details and its full file tree (paths and sizes, no contents).',
      inputSchema: { roomId: z.string().describe('Room id from list_rooms') },
      annotations: { readOnlyHint: true },
    },
    withErrors(async ({ roomId }, extra) => {
      requireScope(extra, 'rooms:read');
      return json(await rooms.getRoom({ userId: who(extra).userId, roomId, appUrl: appUrl() }));
    })
  );

  server.registerTool(
    'read_files',
    {
      title: 'Read files',
      description: 'Read file contents. Pass paths to read specific files, or leave it out to read every text file in the room (up to ~600 KB).',
      inputSchema: {
        roomId: z.string(),
        paths: z.array(z.string()).max(100).optional().describe('e.g. ["src/App.jsx", "package.json"]'),
      },
      annotations: { readOnlyHint: true },
    },
    withErrors(async ({ roomId, paths }, extra) => {
      requireScope(extra, 'rooms:read');
      return json({ files: await rooms.readFiles({ userId: who(extra).userId, roomId, paths }) });
    })
  );

  server.registerTool(
    'search_files',
    {
      title: 'Search files',
      description: 'Search every text file in a room for a string (or regular expression). Returns matching lines.',
      inputSchema: {
        roomId: z.string(),
        query: z.string().min(1),
        isRegex: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    withErrors(async ({ roomId, query, isRegex }, extra) => {
      requireScope(extra, 'rooms:read');
      return json(await rooms.searchFiles({ userId: who(extra).userId, roomId, query, isRegex }));
    })
  );

  server.registerTool(
    'write_file',
    {
      title: 'Write file',
      description: 'Create a file or replace its whole content. Collaborators see the change live. For small changes to an existing file, use edit_file.',
      inputSchema: {
        roomId: z.string(),
        path: z.string().describe('e.g. "src/components/Button.jsx"'),
        content: z.string(),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    withErrors(async ({ roomId, path, content }, extra) => {
      requireScope(extra, 'rooms:write');
      return json(await rooms.writeFile({ ...who(extra), roomId, path, content }));
    })
  );

  server.registerTool(
    'edit_file',
    {
      title: 'Edit file',
      description: 'Replace an exact piece of text in a file. old_text must match exactly once unless replace_all is true.',
      inputSchema: {
        roomId: z.string(),
        path: z.string(),
        old_text: z.string().min(1),
        new_text: z.string(),
        replace_all: z.boolean().optional(),
      },
      annotations: { destructiveHint: true },
    },
    withErrors(async ({ roomId, path, old_text: oldText, new_text: newText, replace_all: replaceAll }, extra) => {
      requireScope(extra, 'rooms:write');
      return json(await rooms.editFile({ ...who(extra), roomId, path, oldText, newText, replaceAll }));
    })
  );

  server.registerTool(
    'rename_path',
    {
      title: 'Rename or move',
      description: 'Rename or move a file or folder in a React Studio room.',
      inputSchema: { roomId: z.string(), from: z.string(), to: z.string() },
      annotations: { destructiveHint: true },
    },
    withErrors(async ({ roomId, from, to }, extra) => {
      requireScope(extra, 'rooms:write');
      return json(await rooms.renamePath({ ...who(extra), roomId, from, to }));
    })
  );

  server.registerTool(
    'delete_path',
    {
      title: 'Delete',
      description: 'Delete a file, or a folder and everything in it, from a React Studio room.',
      inputSchema: { roomId: z.string(), path: z.string() },
      annotations: { destructiveHint: true },
    },
    withErrors(async ({ roomId, path }, extra) => {
      requireScope(extra, 'rooms:write');
      return json(await rooms.deletePath({ ...who(extra), roomId, path }));
    })
  );

  server.registerTool(
    'get_preview_logs',
    {
      title: 'Get preview output',
      description: 'Console output and runtime errors from the live preview of a React or web room, as rendered in the browser of whoever has the room open. Pass waitMs after an edit to wait for the preview to rebuild.',
      inputSchema: {
        roomId: z.string(),
        waitMs: z.number().int().min(0).max(15000).optional().describe('Wait up to this long for the preview to rebuild and settle'),
        sinceSeconds: z.number().int().min(1).max(3600).optional().describe('Only lines from the last N seconds'),
      },
      annotations: { readOnlyHint: true },
    },
    withErrors(async ({ roomId, waitMs, sinceSeconds }, extra) => {
      requireScope(extra, 'rooms:read');
      return json(await rooms.getPreviewLogs({ userId: who(extra).userId, roomId, waitMs, sinceSeconds, appUrl: appUrl() }));
    })
  );

  server.registerTool(
    'run_code',
    {
      title: 'Run code',
      description: 'Run a Python, C or C++ room\'s project from its entry file (or another file given as entry, for this run only) with the room\'s stdin unless stdin is given, and return stdout, stderr and exit code. In web rooms this runs script.js in Node.js. The output also appears in the room.',
      inputSchema: {
        roomId: z.string(),
        stdin: z.string().max(20000).optional(),
        entry: z.string().max(300).optional().describe('File to run instead of the room\'s entry, e.g. "tests/test_math.py".'),
      },
    },
    withErrors(async ({ roomId, stdin, entry }, extra) => {
      requireScope(extra, 'rooms:write');
      return json(await rooms.runCode({ ...who(extra), roomId, stdin, entry }));
    })
  );

  server.registerTool(
    'save_checkpoint',
    {
      title: 'Save checkpoint',
      description: 'Save the room\'s current code to its version history so it can be restored later. Do this before large changes.',
      inputSchema: { roomId: z.string(), message: z.string().min(1).max(160) },
    },
    withErrors(async ({ roomId, message }, extra) => {
      requireScope(extra, 'rooms:write');
      return json(await rooms.saveCheckpoint({ ...who(extra), roomId, message }));
    })
  );

  server.registerTool(
    'list_checkpoints',
    {
      title: 'List checkpoints',
      description: 'The room\'s version history, newest first.',
      inputSchema: { roomId: z.string() },
      annotations: { readOnlyHint: true },
    },
    withErrors(async ({ roomId }, extra) => {
      requireScope(extra, 'rooms:read');
      return json(await rooms.listCheckpoints({ userId: who(extra).userId, roomId }));
    })
  );

  server.registerTool(
    'restore_checkpoint',
    {
      title: 'Restore checkpoint',
      description: 'Roll the room back to a checkpoint. The current state is saved as a new checkpoint first.',
      inputSchema: { roomId: z.string(), snapshotId: z.string() },
      annotations: { destructiveHint: true },
    },
    withErrors(async ({ roomId, snapshotId }, extra) => {
      requireScope(extra, 'rooms:write');
      return json(await rooms.restoreCheckpoint({ ...who(extra), roomId, snapshotId }));
    })
  );

  server.registerTool(
    'create_room',
    {
      title: 'Create room',
      description: 'Create a new private room owned by you. Returns its id and link.',
      inputSchema: {
        title: z.string().min(1).max(120),
        language: z.enum(LANGUAGES).default('react').describe('react = React Studio, vanilla = HTML/CSS/JS'),
      },
    },
    withErrors(async ({ title, language }, extra) => {
      requireScope(extra, 'rooms:write');
      const { userId } = who(extra);
      const user = await User.findById(userId).select('name email').lean();
      const room = await rooms.createRoom({
        userId,
        user,
        title,
        language,
        privacy: 'private',
        templateCode: getTemplateCode(language, 'blank'),
      });
      return json(rooms.summarizeRoom(room, userId, appUrl()));
    })
  );

  return server;
};

module.exports = { createMcpServer };
