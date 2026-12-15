// Server-side view of a room's code as files, shared by the MCP tools.
//
// Rooms store code in different shapes depending on their language:
//   react   → code.reactFiles: JSON map { "src/App.jsx": "...", "src/ui/": "" }
//             (older rooms only have code.react + code.reactCss)
//   vanilla → code.html / code.css / code.javascript
//   python / c / cpp → code.projectFiles: JSON map like React, plus
//             code.projectEntry (the file to run) and code.<lang>Input (stdin).
//             Older rooms only have code.<lang>, which becomes main.<ext>.
//             code.<lang> keeps a copy of the entry file for old readers.
// Every room is exposed to agents as a flat set of paths. The rules mirror
// src/utils/reactProject.js, which the browser uses.

const PROJECT_LIMITS = {
  maxFiles: 600,
  maxTextFileBytes: 400 * 1024,
  maxTotalBytes: 3 * 1024 * 1024,
};

const REACT_HOOKS = [
  'Fragment', 'useCallback', 'useContext', 'useDebugValue', 'useDeferredValue', 'useEffect', 'useId',
  'useImperativeHandle', 'useLayoutEffect', 'useMemo', 'useReducer', 'useRef', 'useState', 'useTransition',
];

// Fixed files for rooms that are not multi-file projects.
// field: where it lives in room.code; namespace + editorType: how open
// browsers receive live edits over Socket.IO.
const FIXED_LAYOUTS = {
  vanilla: {
    'index.html': { field: 'html', namespace: '/html', editorType: 'html' },
    'style.css': { field: 'css', namespace: '/css', editorType: 'css' },
    'script.js': { field: 'javascript', namespace: '/js', editorType: 'js' },
  },
};

// Multi-file rooms that run on the execution service.
const COMPILED_PROJECTS = {
  python: { entry: 'main.py', legacyField: 'python', inputField: 'pythonInput' },
  c: { entry: 'main.c', legacyField: 'c', inputField: 'cInput' },
  cpp: { entry: 'main.cpp', legacyField: 'cpp', inputField: 'cppInput' },
};

const isFolderKey = (key) => key.endsWith('/');
const isDataUrl = (value) => typeof value === 'string' && value.startsWith('data:');
const byteLength = (value) => Buffer.byteLength(value || '', 'utf8');

const legacyToProjectFiles = (reactSource = '', cssSource = '') => {
  const body = reactSource
    .replace(/^\s*import\s.+?;?\s*$/gm, '')
    .replace(/^\s*export\s+default\s+/gm, '')
    .trim() || 'function App() {\n  return <div />;\n}';

  const destructuresReact = /=\s*React\s*;/.test(body);
  const usedHooks = destructuresReact ? [] : REACT_HOOKS.filter((name) => new RegExp(`\\b${name}\\b`).test(body));
  const reactImport = usedHooks.length
    ? `import React, { ${usedHooks.join(', ')} } from 'react';`
    : "import React from 'react';";
  const hasRenderCall = /ReactDOM\.createRoot|ReactDOM\.render|createRoot\s*\(/.test(body);

  if (hasRenderCall) {
    return {
      'src/index.jsx': `${reactImport}\nimport ReactDOM from 'react-dom';\nimport { createRoot } from 'react-dom/client';\nimport './styles.css';\n\n${body}\n`,
      'src/styles.css': cssSource,
    };
  }

  return {
    'src/App.jsx': `${reactImport}\nimport './styles.css';\n\n${body}\n\nexport default App;\n`,
    'src/index.jsx': "import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App';\n\ncreateRoot(document.getElementById('root')).render(<App />);\n",
    'src/styles.css': cssSource,
  };
};

const parseProjectFiles = (raw) => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

// Normalises an agent-supplied path: forward slashes, no leading "./" or "/",
// no "..", no empty segments. Returns null when the path is unusable.
const normalizePath = (input) => {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!trimmed || trimmed.length > 300) return null;
  const segments = trimmed.split('/');
  const isFolder = trimmed.endsWith('/');
  const parts = isFolder ? segments.slice(0, -1) : segments;
  if (parts.some((part) => !part || part === '.' || part === '..' || /[\0<>:"|?*]/.test(part))) return null;
  return isFolder ? `${parts.join('/')}/` : parts.join('/');
};

const isCompiledRoom = (room) => Boolean(COMPILED_PROJECTS[room.language]);
const isProjectRoom = (room) => (room.language || 'vanilla') === 'react' || isCompiledRoom(room);

// Where a project room keeps its file map in room.code.
const projectField = (room) => (isCompiledRoom(room) ? 'projectFiles' : 'reactFiles');

// The file a Python / C / C++ room runs.
const roomEntry = (room, files) => {
  const project = COMPILED_PROJECTS[room.language];
  if (!project) return null;
  const chosen = room.code?.projectEntry;
  if (chosen && typeof files[chosen] === 'string') return chosen;
  return typeof files[project.entry] === 'string' ? project.entry : null;
};

// Returns { files: {path: content}, layout } for any room.
const readRoomFiles = (room) => {
  const code = room.code || {};

  if (isCompiledRoom(room)) {
    const { entry, legacyField } = COMPILED_PROJECTS[room.language];
    const files = parseProjectFiles(code.projectFiles) || { [entry]: code[legacyField] || '' };
    return { files, layout: null };
  }

  if (isProjectRoom(room)) {
    const files = parseProjectFiles(code.reactFiles)
      || (code.react || code.reactCss ? legacyToProjectFiles(code.react || '', code.reactCss || '') : {});
    return { files, layout: null };
  }

  const layout = FIXED_LAYOUTS[room.language] || FIXED_LAYOUTS.vanilla;
  const files = {};
  Object.entries(layout).forEach(([path, { field }]) => {
    files[path] = code[field] || '';
  });
  return { files, layout };
};

const totalBytes = (files) => Object.entries(files)
  .filter(([key]) => !isFolderKey(key))
  .reduce((sum, [, value]) => sum + byteLength(value), 0);

const checkProjectLimits = (files) => {
  const fileCount = Object.keys(files).filter((key) => !isFolderKey(key)).length;
  if (fileCount > PROJECT_LIMITS.maxFiles) {
    return `A project can hold at most ${PROJECT_LIMITS.maxFiles} files.`;
  }
  const bytes = totalBytes(files);
  if (bytes > PROJECT_LIMITS.maxTotalBytes) {
    return `The project would be ${(bytes / 1024 / 1024).toFixed(1)} MB; the limit is 3 MB.`;
  }
  return null;
};

// Drops a "dir/" placeholder once something lives inside it.
const pruneFolderPlaceholders = (files) => {
  const next = { ...files };
  Object.keys(next).forEach((key) => {
    if (isFolderKey(key) && Object.keys(next).some((other) => other !== key && other.startsWith(key))) {
      delete next[key];
    }
  });
  return next;
};

const parentFolder = (path) => {
  const index = path.replace(/\/$/, '').lastIndexOf('/');
  return index === -1 ? '' : `${path.slice(0, index)}/`;
};

module.exports = {
  COMPILED_PROJECTS,
  isCompiledRoom,
  projectField,
  roomEntry,
  PROJECT_LIMITS,
  FIXED_LAYOUTS,
  byteLength,
  checkProjectLimits,
  isDataUrl,
  isFolderKey,
  isProjectRoom,
  legacyToProjectFiles,
  normalizePath,
  parentFolder,
  parseProjectFiles,
  pruneFolderPlaceholders,
  readRoomFiles,
  totalBytes,
};
