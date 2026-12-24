// Room access and file edits on behalf of an MCP agent.
// Writes are saved to MongoDB and pushed over Socket.IO, so everyone with the
// room open sees the agent's change immediately.

const { v4: uuidV4 } = require('uuid');
const Room = require('../models/Room');
const ACTIONS = require('../src/Actions');
const previewLogs = require('./previewLogs');
const { executeCode } = require('../utils/executeCode');
const {
  COMPILED_PROJECTS,
  FIXED_LAYOUTS,
  PROJECT_LIMITS,
  isCompiledRoom,
  projectField,
  roomEntry,
  byteLength,
  checkProjectLimits,
  isDataUrl,
  isFolderKey,
  isProjectRoom,
  normalizePath,
  parentFolder,
  pruneFolderPlaceholders,
  readRoomFiles,
} = require('../utils/projectFiles');

const PROJECT_EDITOR_TYPE = 'react-files';
const FILE_EDITOR_PREFIX = 'react-file:';
const ENTRY_EDITOR_TYPE = 'project-entry';
const LANGUAGE_LABEL = { python: 'Python', c: 'C', cpp: 'C++' };

class ToolError extends Error {}

// Interview rooms are open to agents and AI clients of the interviewer only,
// so a candidate cannot bring an assistant into the interview.
const canAccessRoom = (room, userId) => (
  room.owner.toString() === userId
  || (!room.interview?.enabled && (
    room.privacy === 'shared'
    || room.collaborators.some((collaborator) => collaborator.user?.toString() === userId)
  ))
);

const ROOM_ROUTES = { react: 'react-studio', python: 'python-room', c: 'c-room', cpp: 'cpp-room', vanilla: 'editor' };
const roomPath = (room) => `/${ROOM_ROUTES[room.language] || 'editor'}/${room.roomId}`;

const summarizeRoom = (room, userId, appUrl) => ({
  roomId: room.roomId,
  title: room.title,
  language: room.language,
  privacy: room.privacy,
  role: room.owner.toString() === userId ? 'owner' : 'collaborator',
  updatedAt: room.updatedAt,
  url: appUrl ? `${appUrl}${roomPath(room)}` : roomPath(room),
});

const createRoomService = ({ io, liveDocs = null }) => {
  // The room's files, with what people are typing right now: the saved copy is
  // a few seconds behind, and writing from it would undo their last words.
  const currentFiles = (room) => {
    const { files, layout } = readRoomFiles(room);
    if (!liveDocs) return { files, layout };
    if (!layout) return { files: liveDocs.withOpenFiles('/js', room.roomId, files), layout };
    const next = {};
    Object.entries(layout).forEach(([path, { namespace, editorType }]) => {
      next[path] = liveDocs.getText(namespace, room.roomId, editorType) ?? files[path];
    });
    return { files: next, layout };
  };

  // An open file changes through its shared document, which tells everyone.
  const sendFile = (roomId, namespace, editorType, code) => {
    if (liveDocs?.setText(namespace, roomId, editorType, code)) return;
    io.of(namespace).to(roomId).emit(ACTIONS.CODE_CHANGE, { code, editorType });
  };

  const loadRoom = async (roomId, userId) => {
    if (typeof roomId !== 'string' || !roomId.trim()) {
      throw new ToolError('roomId is required. Call list_rooms to find one.');
    }
    const room = await Room.findOne({ roomId: roomId.trim() });
    if (!room) {
      throw new ToolError(`No room with id "${roomId}". Call list_rooms to see your rooms.`);
    }
    if (!canAccessRoom(room, userId)) {
      throw new ToolError('You do not have access to this room.');
    }
    return room;
  };

  const notify = (room, agent, action, paths) => {
    io.of('/js').to(room.roomId).emit('agent-activity', {
      agent,
      action,
      paths,
      at: new Date().toISOString(),
    });
  };

  const broadcastFile = (room, layoutEntry, path, content) => {
    if (isProjectRoom(room)) {
      sendFile(room.roomId, '/js', `${FILE_EDITOR_PREFIX}${path}`, content);
      return;
    }
    sendFile(room.roomId, layoutEntry.namespace, layoutEntry.editorType, content);
  };

  // changed: the files whose text this write set; left out, all of them.
  const broadcastProject = (room, files, changed) => {
    const json = JSON.stringify(files);
    const code = liveDocs ? liveDocs.applyProject('/js', room.roomId, json, changed) : json;
    io.of('/js').to(room.roomId).emit(ACTIONS.CODE_CHANGE, { code, editorType: PROJECT_EDITOR_TYPE });
  };

  // entry: the new file to run in a Python / C / C++ room (after a rename or
  // delete); left out, the current one is kept if it still exists.
  const saveProject = async (room, files, { entry } = {}) => {
    const limitError = checkProjectLimits(files);
    if (limitError) throw new ToolError(limitError);
    room.code[projectField(room)] = JSON.stringify(files);
    if (isCompiledRoom(room)) {
      const { legacyField } = COMPILED_PROJECTS[room.language];
      const wanted = entry !== undefined ? entry : room.code.projectEntry;
      const before = room.code.projectEntry || '';
      room.code.projectEntry = wanted && typeof files[wanted] === 'string' ? wanted : '';
      // Older pages and previews read code.<lang>: keep the entry file there.
      const running = roomEntry(room, files);
      room.code[legacyField] = running ? files[running] : '';
      if (room.code.projectEntry !== before) {
        io.of('/js').to(room.roomId).emit(ACTIONS.CODE_CHANGE, { code: room.code.projectEntry, editorType: ENTRY_EDITOR_TYPE });
      }
    }
    room.markModified('code');
    room.editCount = (room.editCount || 0) + 1;
    await room.save();
  };

  const requireProjectRoom = (room, action) => {
    if (!isProjectRoom(room)) {
      const names = Object.keys(FIXED_LAYOUTS[room.language] || FIXED_LAYOUTS.vanilla).join(', ');
      throw new ToolError(`${action} only works in React Studio rooms. This ${room.language} room has a fixed set of files: ${names}.`);
    }
  };

  return {
    async listRooms({ userId, appUrl, query }) {
      const rooms = await Room.find({
        $or: [{ owner: userId }, { 'collaborators.user': userId }],
      }).sort({ updatedAt: -1 }).limit(100);

      const needle = (query || '').trim().toLowerCase();
      return rooms
        .filter((room) => !needle || room.title.toLowerCase().includes(needle) || room.language.includes(needle))
        .map((room) => summarizeRoom(room, userId, appUrl));
    },

    async getRoom({ userId, roomId, appUrl }) {
      const room = await loadRoom(roomId, userId);
      const { files } = currentFiles(room);
      const entries = Object.keys(files).sort().map((path) => (
        isFolderKey(path)
          ? { path, type: 'folder' }
          : { path, type: isDataUrl(files[path]) ? 'asset' : 'file', bytes: byteLength(files[path]) }
      ));
      const compiled = isCompiledRoom(room);
      let editableStructure = 'Fixed files: only the paths listed can be written.';
      if (compiled) {
        editableStructure = `${LANGUAGE_LABEL[room.language]} project: any path can be created, renamed or deleted. `
          + `run_code runs the entry file (${roomEntry(room, files) || 'none yet'}) with the other files alongside: `
          + (room.language === 'python'
            ? 'imports between files and reading data files by relative path work.'
            : 'every other source file without its own main() is compiled in, and "..." includes resolve from the including file, the project root, include/ or src/.');
      } else if (isProjectRoom(room)) {
        editableStructure = 'React Studio project: any path can be created, renamed or deleted. npm packages are loaded from esm.sh using package.json versions.';
      }
      return {
        ...summarizeRoom(room, userId, appUrl),
        editableStructure,
        ...(compiled ? { entry: roomEntry(room, files) } : {}),
        files: entries,
      };
    },

    async readFiles({ userId, roomId, paths }) {
      const room = await loadRoom(roomId, userId);
      const { files } = currentFiles(room);
      const wanted = paths?.length ? paths : Object.keys(files).filter((key) => !isFolderKey(key) && !isDataUrl(files[key]));
      let budget = 600 * 1024;
      return wanted.map((raw) => {
        const path = normalizePath(raw);
        if (!path || !(path in files) || isFolderKey(path)) {
          return { path: raw, error: 'File not found' };
        }
        if (isDataUrl(files[path])) {
          return { path, note: 'Binary asset stored as a data URL; content omitted.' };
        }
        const content = files[path];
        const size = byteLength(content);
        if (budget - size < 0) {
          return { path, error: 'Response size limit reached; read this file on its own.' };
        }
        budget -= size;
        return { path, content };
      });
    },

    async writeFile({ userId, roomId, path: rawPath, content, agent }) {
      const room = await loadRoom(roomId, userId);
      const path = normalizePath(rawPath);
      if (!path || isFolderKey(path)) throw new ToolError(`"${rawPath}" is not a valid file path.`);
      if (typeof content !== 'string') throw new ToolError('content must be a string.');
      if (byteLength(content) > PROJECT_LIMITS.maxTextFileBytes) throw new ToolError('Files are limited to 400 KB.');

      const { files, layout } = currentFiles(room);
      const existed = path in files;

      if (layout) {
        const entry = layout[path];
        if (!entry) throw new ToolError(`This ${room.language} room only has: ${Object.keys(layout).join(', ')}.`);
        room.code[entry.field] = content;
        room.markModified('code');
        room.editCount = (room.editCount || 0) + 1;
        await room.save();
        broadcastFile(room, entry, path, content);
      } else {
        const next = pruneFolderPlaceholders({ ...files, [path]: content });
        await saveProject(room, next);
        if (existed) {
          broadcastFile(room, null, path, content);
        } else {
          broadcastProject(room, next, [path]);
        }
      }

      notify(room, agent, existed ? 'edited' : 'created', [path]);
      return { path, created: !existed, bytes: byteLength(content) };
    },

    async editFile({ userId, roomId, path: rawPath, oldText, newText, replaceAll, agent }) {
      const room = await loadRoom(roomId, userId);
      const path = normalizePath(rawPath);
      const { files } = currentFiles(room);
      if (!path || !(path in files) || isFolderKey(path)) throw new ToolError(`File "${rawPath}" not found.`);
      if (isDataUrl(files[path])) throw new ToolError('Cannot edit a binary asset as text.');
      if (typeof oldText !== 'string' || !oldText) throw new ToolError('old_text must be a non-empty string.');

      const current = files[path];
      const occurrences = current.split(oldText).length - 1;
      if (occurrences === 0) throw new ToolError('old_text was not found in the file. Read the file again and copy the text exactly.');
      if (occurrences > 1 && !replaceAll) {
        throw new ToolError(`old_text appears ${occurrences} times. Add more surrounding text to make it unique, or set replace_all.`);
      }

      const updated = replaceAll ? current.split(oldText).join(newText) : current.replace(oldText, () => newText);
      const result = await this.writeFile({ userId, roomId, path, content: updated, agent });
      return { ...result, replacements: replaceAll ? occurrences : 1 };
    },

    async deletePath({ userId, roomId, path: rawPath, agent }) {
      const room = await loadRoom(roomId, userId);
      requireProjectRoom(room, 'Deleting files');
      const path = normalizePath(rawPath);
      const { files } = currentFiles(room);
      if (!path) throw new ToolError(`"${rawPath}" is not a valid path.`);

      const folderPrefix = path.endsWith('/') ? path : `${path}/`;
      const removed = Object.keys(files).filter((key) => key === path || key.startsWith(folderPrefix));
      if (!removed.length) throw new ToolError(`Nothing found at "${rawPath}".`);

      const next = { ...files };
      removed.forEach((key) => delete next[key]);
      const parent = parentFolder(path);
      if (parent && !Object.keys(next).some((key) => key.startsWith(parent))) {
        next[parent] = '';
      }

      await saveProject(room, next);
      broadcastProject(room, next, []);
      notify(room, agent, 'deleted', removed);
      return { deleted: removed };
    },

    async renamePath({ userId, roomId, from: rawFrom, to: rawTo, agent }) {
      const room = await loadRoom(roomId, userId);
      requireProjectRoom(room, 'Renaming files');
      const from = normalizePath(rawFrom);
      const to = normalizePath(rawTo);
      if (!from || !to) throw new ToolError('Both from and to must be valid paths.');
      const { files } = currentFiles(room);

      const fromPrefix = from.replace(/\/$/, '');
      const toPrefix = to.replace(/\/$/, '');
      if (toPrefix.startsWith(`${fromPrefix}/`)) {
        throw new ToolError('Cannot move a folder into itself.');
      }
      const moves = Object.keys(files).filter((key) => key === from || key === `${fromPrefix}/` || key.startsWith(`${fromPrefix}/`));
      if (!moves.length) throw new ToolError(`Nothing found at "${rawFrom}".`);
      if (Object.keys(files).some((key) => key === toPrefix || key.startsWith(`${toPrefix}/`))) {
        throw new ToolError(`"${rawTo}" already exists.`);
      }

      const next = { ...files };
      const renamed = moves.map((key) => {
        const target = `${toPrefix}${key.slice(fromPrefix.length)}`;
        next[target] = next[key];
        delete next[key];
        return { from: key, to: target };
      });

      const cleaned = pruneFolderPlaceholders(next);
      const movedEntry = renamed.find((item) => item.from === room.code?.projectEntry);
      await saveProject(room, cleaned, movedEntry ? { entry: movedEntry.to } : {});
      broadcastProject(room, cleaned, renamed.map((item) => item.to));
      notify(room, agent, 'renamed', renamed.map((item) => item.to));
      return { renamed };
    },

    async searchFiles({ userId, roomId, query, isRegex }) {
      const room = await loadRoom(roomId, userId);
      const { files } = currentFiles(room);
      let matcher;
      try {
        matcher = isRegex ? new RegExp(query, 'i') : null;
      } catch (error) {
        throw new ToolError(`Invalid regular expression: ${error.message}`);
      }
      const needle = String(query || '').toLowerCase();
      if (!needle) throw new ToolError('query is required.');

      const matches = [];
      Object.entries(files).forEach(([path, content]) => {
        if (isFolderKey(path) || isDataUrl(content)) return;
        content.split('\n').forEach((line, index) => {
          if (matches.length >= 200) return;
          const hit = matcher ? matcher.test(line) : line.toLowerCase().includes(needle);
          if (hit) matches.push({ path, line: index + 1, text: line.slice(0, 240) });
        });
      });
      return { matches, truncated: matches.length >= 200 };
    },

    async createRoom({ userId, user, title, language, privacy, templateCode }) {
      const room = await Room.create({
        roomId: uuidV4(),
        title: String(title || '').trim().slice(0, 120) || 'Untitled room',
        owner: userId,
        collaborators: [{ user: userId, name: user?.name, email: user?.email }],
        language,
        privacy,
        template: 'blank',
        code: templateCode,
      });
      return room;
    },

    async getPreviewLogs({ userId, roomId, waitMs, sinceSeconds, appUrl }) {
      const room = await loadRoom(roomId, userId);
      const viewers = io.of('/js').adapter.rooms.get(room.roomId)?.size || 0;
      const startedAt = Date.now();
      const since = sinceSeconds ? startedAt - Math.min(sinceSeconds, 3600) * 1000 : 0;

      let logs;
      if (waitMs && viewers) {
        // Wait for the preview to rebuild after a recent edit and go quiet.
        const timeoutMs = Math.min(Math.max(Number(waitMs) || 0, 500), 15000);
        logs = await previewLogs.waitForSettle(room.roomId, startedAt - 3000, { timeoutMs });
      } else {
        logs = previewLogs.read(room.roomId, since);
      }

      const lines = logs.slice(-80).map((line) => ({
        secondsAgo: Math.round((Date.now() - line.at) / 1000),
        type: line.type,
        text: line.text,
      }));
      const errors = lines.filter((line) => line.type === 'error' || line.type === 'runtime-error');

      return {
        viewers,
        note: viewers
          ? undefined
          : `Nobody has this room open, so its live preview is not running. Ask the user to open ${appUrl}${roomPath(room)} to see preview output.`,
        errorCount: errors.length,
        lines,
      };
    },

    async runCode({ userId, roomId, stdin, entry: requestedEntry, agent }) {
      const room = await loadRoom(roomId, userId);
      const { files } = currentFiles(room);
      const language = room.language;
      let request;
      let input = '';

      if (isCompiledRoom(room)) {
        const { inputField } = COMPILED_PROJECTS[language];
        input = typeof stdin === 'string' ? stdin : room.code?.[inputField] || '';
        const entry = requestedEntry ? normalizePath(requestedEntry) : roomEntry(room, files);
        request = { language, files, entry, input };
      } else if (language === 'vanilla') {
        request = { language: 'javascript', code: files['script.js'] || '', input };
      } else {
        throw new ToolError('React Studio rooms run in the live preview. Use get_preview_logs to see their console output and errors.');
      }

      const { status, body } = await executeCode(request);
      if (status !== 200) {
        throw new ToolError(body?.message || 'The code could not be run.');
      }

      const result = {
        ...(body.entry ? { entry: body.entry } : {}),
        status: body.status,
        exitCode: body.exitCode ?? null,
        stdout: body.output || '',
        stderr: body.error || '',
        time: body.time || undefined,
        memory: body.memory || undefined,
        note: language === 'vanilla' ? 'script.js ran in Node.js, without the page or DOM. Use get_preview_logs for browser behaviour.' : undefined,
      };

      // Show the run in the room, as if a collaborator had pressed Run.
      io.of('/js').to(room.roomId).emit('code-output', {
        username: agent,
        output: [result.stdout, result.stderr].filter(Boolean).join('\n') || 'Execution finished with no output.',
        metadata: { status: result.status, exitCode: result.exitCode, time: body.time || '', total: body.total || '', memory: body.memory || '', input, entry: result.entry || '' },
      });
      return result;
    },

    async saveCheckpoint({ userId, roomId, message, agent }) {
      const room = await loadRoom(roomId, userId);
      const code = room.code?.toObject ? room.code.toObject() : { ...room.code };
      const latest = room.snapshots[room.snapshots.length - 1];
      if (latest && JSON.stringify(latest.code?.toObject ? latest.code.toObject() : latest.code) === JSON.stringify(code)) {
        return { saved: false, snapshotId: latest.snapshotId, note: 'Nothing changed since the latest checkpoint.' };
      }
      const snapshotId = uuidV4();
      room.snapshots.push({
        snapshotId,
        message: String(message || 'Checkpoint').trim().slice(0, 160) || 'Checkpoint',
        authorUser: userId,
        authorName: `${agent || 'AI agent'} (AI)`.slice(0, 80),
        code,
      });
      await room.save();
      notify(room, agent, 'saved checkpoint', [`“${message}”`]);
      return { saved: true, snapshotId };
    },

    async listCheckpoints({ userId, roomId }) {
      const room = await loadRoom(roomId, userId);
      return {
        checkpoints: [...room.snapshots].reverse().slice(0, 30).map((snapshot) => ({
          snapshotId: snapshot.snapshotId,
          message: snapshot.message,
          author: snapshot.authorName,
          createdAt: snapshot.createdAt,
        })),
      };
    },

    async restoreCheckpoint({ userId, roomId, snapshotId, agent }) {
      const room = await loadRoom(roomId, userId);
      const snapshot = room.snapshots.find((item) => item.snapshotId === snapshotId);
      if (!snapshot) throw new ToolError('No checkpoint with that id. Call list_checkpoints.');

      // Keep the current state recoverable before overwriting it.
      const backup = await this.saveCheckpoint({ userId, roomId, message: `Before restoring "${snapshot.message}"`.slice(0, 160), agent });
      const fresh = await loadRoom(roomId, userId);
      const restoredCode = snapshot.code?.toObject ? snapshot.code.toObject() : { ...snapshot.code };
      Object.entries(restoredCode).forEach(([key, value]) => {
        fresh.code[key] = value;
      });
      fresh.markModified('code');
      await fresh.save();

      const { files, layout } = readRoomFiles(fresh);
      if (layout) {
        Object.entries(layout).forEach(([path, entry]) => broadcastFile(fresh, entry, path, files[path]));
      } else {
        broadcastProject(fresh, files);
        if (isCompiledRoom(fresh)) {
          io.of('/js').to(fresh.roomId).emit(ACTIONS.CODE_CHANGE, { code: fresh.code.projectEntry || '', editorType: ENTRY_EDITOR_TYPE });
        }
      }
      notify(fresh, agent, 'restored checkpoint', [`“${snapshot.message}”`]);
      return { restored: snapshot.message, backupSnapshotId: backup.snapshotId };
    },

    summarizeRoom,
  };
};

module.exports = { createRoomService, ToolError, canAccessRoom, roomPath };
