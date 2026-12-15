// Multi-file Python / C / C++ projects. Same file map as React Studio
// ({ "path": "content", "folder/": "" }), plus the entry file that runs.
// Mirrors utils/projectFiles.js and utils/bundleProject.js on the server.

import { isDataUrl, isFolderKey, parseProjectFiles } from './reactProject';

export const COMPILED_PROJECTS = {
  python: { entry: 'main.py', runnable: /\.py$/i },
  c: { entry: 'main.c', runnable: /\.c$/i },
  cpp: { entry: 'main.cpp', runnable: /\.(cpp|cc|cxx|c\+\+|c)$/i },
};

const DEFINES_MAIN = /\b(int|void)\s+main\s*\(/;

// A file can be the entry if it has the right extension and, for C/C++,
// its own main(). Pass the content to check main().
export const canRunFile = (language, path = '', content = null) => {
  if (!COMPILED_PROJECTS[language]?.runnable.test(path)) return false;
  if (language === 'python' || typeof content !== 'string') return true;
  return DEFINES_MAIN.test(content);
};

// Entry choices; the current entry stays listed so the picker can show it.
export const runnableFiles = (language, files = {}, current = '') => Object.keys(files)
  .filter((path) => !isFolderKey(path) && !isDataUrl(files[path])
    && (path === current || canRunFile(language, path, files[path])))
  .sort();

// The chosen entry if it still exists, else main.<ext>, else the only file
// with main() (C/C++) or the first .py file.
export const pickEntry = (language, files = {}, chosen = '') => {
  const project = COMPILED_PROJECTS[language];
  if (!project) return '';
  if (chosen && typeof files[chosen] === 'string' && canRunFile(language, chosen)) return chosen;
  if (typeof files[project.entry] === 'string') return project.entry;
  const candidates = Object.keys(files)
    .filter((path) => !isFolderKey(path) && !isDataUrl(files[path]) && canRunFile(language, path))
    .sort();
  if (language === 'python') return candidates[0] || '';
  return candidates.find((path) => DEFINES_MAIN.test(files[path])) || candidates[0] || '';
};

// Room code → { files, entry }. Older rooms only have code.<lang>.
export const projectFromRoomCode = (code = {}, language, legacyField, defaultCode = '') => {
  const project = COMPILED_PROJECTS[language];
  const files = parseProjectFiles(code.projectFiles)
    || { [project.entry]: code[legacyField] || defaultCode };
  return { files, entry: pickEntry(language, files, code.projectEntry) };
};

// What gets saved: the file map, the entry, and a copy of the entry file in
// code.<lang> for older pages and previews.
export const projectToRoomCode = (files, entry, legacyField) => ({
  projectFiles: JSON.stringify(files || {}),
  projectEntry: entry || '',
  [legacyField]: (entry && files?.[entry]) || '',
});

export const defaultOpenFile = (language, files = {}, entry = '') => (
  (entry && files[entry] !== undefined && entry)
  || Object.keys(files).find((path) => !isFolderKey(path) && !isDataUrl(files[path]))
  || null
);
