const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'can', 'code', 'do', 'for', 'from',
  'get', 'give', 'how', 'i', 'in', 'is', 'it', 'make', 'me', 'my', 'of', 'on', 'or', 'please',
  'that', 'the', 'this', 'to', 'use', 'want', 'with', 'write', 'you',
]);

const CHAT_ONLY = /^(hi|hello|hey|thanks|thank you|good (morning|afternoon|evening)|who are you)[!.?\s]*$/i;
const MAX_CONTEXT_CHARS = 3500;
const MAX_CHUNKS = 5;

const normalizeEditorKey = (key = '') => ({ js: 'javascript', 'react-css': 'reactCss' }[key] || key);

const getWords = (value = '') => [...new Set(
  value.toLowerCase().match(/[a-z_$][\w$-]{2,}/g)?.filter((word) => !STOP_WORDS.has(word)) || []
)];

const lineNumberAt = (source, index) => source.slice(0, index).split('\n').length;

const findBlockEnd = (lines, startIndex, maxLines = 120) => {
  let depth = 0;
  let sawBrace = false;
  for (let index = startIndex; index < Math.min(lines.length, startIndex + maxLines); index += 1) {
    for (const character of lines[index]) {
      if (character === '{') { depth += 1; sawBrace = true; }
      if (character === '}') depth -= 1;
    }
    if (sawBrace && depth <= 0) return index;
  }
  return Math.min(lines.length - 1, startIndex + 49);
};

const chunkCode = (editorType, content = '') => {
  const lines = content.split('\n');
  const chunks = [];
  const declaration = /^\s*(?:export\s+)?(?:async\s+)?(?:function|class|interface|struct|enum)\s+([\w$]+)|^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>|^\s*(?:def|class)\s+([\w$]+)/;

  lines.forEach((line, index) => {
    const match = line.match(declaration);
    if (!match) return;
    const endIndex = findBlockEnd(lines, index);
    chunks.push({
      editorType,
      startLine: index + 1,
      endLine: endIndex + 1,
      symbol: match[1] || match[2] || match[3] || '',
      content: lines.slice(index, endIndex + 1).join('\n'),
      kind: 'symbol',
    });
  });

  if (/css/i.test(editorType)) {
    const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    while ((match = rulePattern.exec(content))) {
      const startLine = lineNumberAt(content, match.index);
      chunks.push({
        editorType,
        startLine,
        endLine: startLine + match[0].split('\n').length - 1,
        symbol: match[1].trim().slice(0, 100),
        content: match[0],
        kind: 'style',
      });
    }
  }

  for (let index = 0; index < lines.length; index += 50) {
    chunks.push({
      editorType,
      startLine: index + 1,
      endLine: Math.min(lines.length, index + 50),
      symbol: '',
      content: lines.slice(index, index + 50).join('\n'),
      kind: 'window',
    });
  }

  return chunks;
};

const scoreChunk = (chunk, words, focus) => {
  const haystack = `${chunk.symbol} ${chunk.content}`.toLowerCase();
  let score = words.reduce((total, word) => total + (haystack.includes(word) ? (chunk.symbol.toLowerCase().includes(word) ? 8 : 2) : 0), 0);
  if (chunk.editorType === focus.activeEditorKey) score += 5;
  if (focus.startLine && focus.endLine && chunk.editorType === focus.activeEditorKey
      && chunk.startLine <= focus.endLine && chunk.endLine >= focus.startLine) score += 30;
  if (chunk.kind === 'symbol') score += 1;
  return score;
};

const getLastUserText = (messages = []) => {
  const message = [...messages].reverse().find((item) => item?.role === 'user');
  return (message?.parts || []).filter((part) => part?.type === 'text').map((part) => part.text).join('\n');
};

export const buildRelevantAIContext = (context = {}, messages = []) => {
  const prompt = getLastUserText(messages);
  const files = context.files || {};
  const focus = {
    ...(context.editorFocus || {}),
    activeEditorKey: normalizeEditorKey(context.editorFocus?.activeEditorKey || context.activeEditorKey || ''),
  };
  const manifest = Object.entries(files).map(([editorType, content = '']) => ({
    editorType,
    lineCount: content.split('\n').length,
    characters: content.length,
  }));

  const needsRuntime = /error|fail|fix|output|console|preview|run|crash|exception|warning/i.test(prompt);
  const base = {
    language: context.language || '',
    activeEditor: context.activeEditor || '',
    activeEditorKey: focus.activeEditorKey,
    codeVersion: context.codeVersion || 0,
    runtimeOutput: needsRuntime ? (context.runtimeOutput || '') : '',
    editorFocus: focus.startLine ? focus : undefined,
    manifest,
    chunks: [],
  };

  if (CHAT_ONLY.test(prompt.trim())) return base;

  const words = getWords(prompt);
  const candidates = Object.entries(files).flatMap(([editorType, content]) => chunkCode(editorType, content));
  const selected = candidates
    .map((chunk) => ({ ...chunk, score: scoreChunk(chunk, words, focus) }))
    .filter((chunk) => chunk.score > 0)
    .sort((left, right) => right.score - left.score || left.content.length - right.content.length);

  const chosen = [];
  const seen = new Set();
  let usedCharacters = 0;
  for (const chunk of selected) {
    const id = `${chunk.editorType}:${chunk.startLine}:${chunk.endLine}`;
    if (seen.has(id) || chosen.length >= MAX_CHUNKS) continue;
    const remaining = MAX_CONTEXT_CHARS - usedCharacters;
    if (remaining < 200) break;
    const content = chunk.content.slice(0, remaining);
    chosen.push({ ...chunk, id, content });
    seen.add(id);
    usedCharacters += content.length;
  }

  return { ...base, chunks: chosen };
};
