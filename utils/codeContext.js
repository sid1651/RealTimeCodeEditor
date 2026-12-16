const EDITOR_ALIASES = { js: 'javascript', 'react-css': 'reactCss' };

const normalizeEditorKey = (key = '') => EDITOR_ALIASES[key] || key;

const getRoomFile = (roomCode, editorType) => {
  const key = normalizeEditorKey(editorType);
  if (roomCode?.get) return roomCode.get(key) || '';
  return roomCode?.[key] || '';
};

const readCodeRange = (roomCode, editorType, startLine = 1, endLine = startLine + 79) => {
  const key = normalizeEditorKey(editorType);
  const lines = getRoomFile(roomCode, key).split('\n');
  const start = Math.max(1, Math.min(lines.length || 1, Number(startLine) || 1));
  const end = Math.max(start, Math.min(lines.length, Number(endLine) || start + 79, start + 99));
  return {
    editorType: key,
    startLine: start,
    endLine: end,
    content: lines.slice(start - 1, end).join('\n').slice(0, 3500),
  };
};

const searchCode = (roomCode, query, editorTypes = [], maxResults = 6) => {
  const terms = `${query || ''}`.toLowerCase().match(/[a-z_$][\w$-]{1,}/g) || [];
  const requested = editorTypes.length ? new Set(editorTypes.map(normalizeEditorKey)) : null;
  const plainCode = typeof roomCode?.toObject === 'function' ? roomCode.toObject() : roomCode;
  const entries = plainCode?.entries ? [...plainCode.entries()] : Object.entries(plainCode || {});
  const results = [];

  for (const [editorType, contentValue] of entries) {
    if (requested && !requested.has(editorType)) continue;
    const lines = `${contentValue || ''}`.split('\n');
    lines.forEach((line, index) => {
      const lower = line.toLowerCase();
      const score = terms.reduce((total, term) => total + (lower.includes(term) ? 1 : 0), 0);
      if (!score) return;
      const startLine = Math.max(1, index - 5);
      const endLine = Math.min(lines.length, index + 7);
      results.push({
        editorType,
        startLine,
        endLine,
        score,
        content: lines.slice(startLine - 1, endLine).join('\n'),
      });
    });
  }

  let remaining = 3500;
  return results.sort((left, right) => right.score - left.score).slice(0, Math.min(6, maxResults)).map((result) => {
    const content = result.content.slice(0, remaining);
    remaining -= content.length;
    return { ...result, content };
  }).filter((result) => result.content);
};

const readSymbol = (roomCode, editorType, symbol) => {
  const key = normalizeEditorKey(editorType);
  const content = getRoomFile(roomCode, key);
  const lines = content.split('\n');
  const escaped = `${symbol || ''}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matcher = new RegExp(`(?:function|class|struct|interface|def|const|let|var|enum)\\s+${escaped}\\b|\\b${escaped}\\s*\\(`);
  const index = lines.findIndex((line) => matcher.test(line));
  if (index < 0) return { found: false, editorType: key, symbol };

  let depth = 0;
  let sawBrace = false;
  let endIndex = Math.min(lines.length - 1, index + 79);
  for (let cursor = index; cursor <= endIndex; cursor += 1) {
    for (const character of lines[cursor]) {
      if (character === '{') { depth += 1; sawBrace = true; }
      if (character === '}') depth -= 1;
    }
    if (sawBrace && depth <= 0) { endIndex = cursor; break; }
  }
  return { found: true, ...readCodeRange(roomCode, key, index + 1, endIndex + 1), symbol };
};

const applyLineEdits = (source = '', edits = []) => {
  const lines = source.split('\n');
  const normalized = edits.map((edit) => ({
    startLine: Math.max(1, Number(edit.startLine) || 1),
    endLine: Math.max(Number(edit.startLine) || 1, Number(edit.endLine) || Number(edit.startLine) || 1),
    newCode: `${edit.newCode ?? ''}`,
  })).sort((left, right) => left.startLine - right.startLine);

  for (let index = 1; index < normalized.length; index += 1) {
    if (normalized[index].startLine <= normalized[index - 1].endLine) {
      throw new Error('Proposal contains overlapping line edits.');
    }
  }

  for (const edit of normalized.reverse()) {
    if (edit.startLine > lines.length + 1 || edit.endLine > lines.length) {
      throw new Error(`Edit range ${edit.startLine}-${edit.endLine} is outside the file.`);
    }
    const replacement = edit.newCode === '' ? [] : edit.newCode.split('\n');
    lines.splice(edit.startLine - 1, edit.endLine - edit.startLine + 1, ...replacement);
  }
  return lines.join('\n');
};

// The room's code as the AI tools see it: the old single-file fields plus,
// for project rooms (Python, C, C++, React), every text file by its path.
const roomCodeForAI = (room) => {
  // Required here so this module stays free of model code for its tests.
  // eslint-disable-next-line global-require
  const { isProjectRoom, readRoomFiles, isFolderKey, isDataUrl } = require('./projectFiles');
  let raw = typeof room?.code?.toObject === 'function' ? room.code.toObject() : (room?.code || {});
  if (raw instanceof Map) raw = Object.fromEntries(raw);
  const plain = { ...raw };
  delete plain.projectFiles;
  delete plain.reactFiles;
  const paths = [];
  if (room && isProjectRoom(room)) {
    const { files } = readRoomFiles({ language: room.language, code: raw });
    Object.entries(files).forEach(([path, content]) => {
      if (paths.length >= 80 || isFolderKey(path) || isDataUrl(content) || typeof content !== 'string') return;
      if (content.length > 100 * 1024 || plain[path] !== undefined) return;
      plain[path] = content;
      paths.push(path);
    });
  }
  return { code: plain, paths };
};

module.exports = { roomCodeForAI, applyLineEdits, getRoomFile, normalizeEditorKey, readCodeRange, readSymbol, searchCode };
