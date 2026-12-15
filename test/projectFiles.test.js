const test = require('node:test');
const assert = require('node:assert/strict');
const {
  checkProjectLimits,
  normalizePath,
  parentFolder,
  pruneFolderPlaceholders,
  readRoomFiles,
  roomEntry,
} = require('../utils/projectFiles');

test('normalizePath cleans relative paths and rejects traversal or invalid characters', () => {
  assert.equal(normalizePath('./src\\App.jsx'), 'src/App.jsx');
  assert.equal(normalizePath('/src/components/'), 'src/components/');
  assert.equal(normalizePath('../secret.js'), null);
  assert.equal(normalizePath('src/../secret.js'), null);
  assert.equal(normalizePath('src/bad<file>.js'), null);
  assert.equal(normalizePath('   '), null);
});

test('readRoomFiles exposes react projects, legacy react rooms, and fixed-layout rooms', () => {
  const reactProject = readRoomFiles({
    language: 'react',
    code: { reactFiles: JSON.stringify({ 'src/App.jsx': 'export default function App() {}' }) },
  });
  assert.equal(reactProject.layout, null);
  assert.deepEqual(reactProject.files, { 'src/App.jsx': 'export default function App() {}' });

  const legacyReact = readRoomFiles({
    language: 'react',
    code: { react: 'function App() { const [n] = useState(1); return <p>{n}</p>; }', reactCss: 'p { color: red; }' },
  });
  assert.equal(legacyReact.layout, null);
  assert.match(legacyReact.files['src/App.jsx'], /import React, \{ useState \} from 'react';/);
  assert.equal(legacyReact.files['src/styles.css'], 'p { color: red; }');

  const vanilla = readRoomFiles({
    language: 'vanilla',
    code: { html: '<div />', css: 'body {}', javascript: 'console.log(1);' },
  });
  assert.ok(vanilla.layout['index.html']);
  assert.deepEqual(vanilla.files, {
    'index.html': '<div />',
    'style.css': 'body {}',
    'script.js': 'console.log(1);',
  });

  const python = readRoomFiles({
    language: 'python',
    code: { python: 'print(1)', pythonInput: '42' },
  });
  assert.equal(python.layout, null);
  assert.deepEqual(python.files, { 'main.py': 'print(1)' });
});

test('readRoomFiles and roomEntry read Python / C / C++ projects', () => {
  const room = {
    language: 'cpp',
    code: { cpp: 'old', projectFiles: JSON.stringify({ 'app.cpp': 'int main() {}', 'lib/a.h': '' }), projectEntry: 'app.cpp' },
  };
  assert.deepEqual(readRoomFiles(room).files, { 'app.cpp': 'int main() {}', 'lib/a.h': '' });
  assert.equal(roomEntry(room, readRoomFiles(room).files), 'app.cpp');

  const legacy = { language: 'c', code: { c: 'int main(void) { return 0; }' } };
  assert.deepEqual(readRoomFiles(legacy).files, { 'main.c': 'int main(void) { return 0; }' });
  assert.equal(roomEntry(legacy, readRoomFiles(legacy).files), 'main.c');

  const missingEntry = { language: 'python', code: { projectFiles: JSON.stringify({ 'a.py': '' }), projectEntry: 'gone.py' } };
  assert.equal(roomEntry(missingEntry, readRoomFiles(missingEntry).files), null);
});

test('pruneFolderPlaceholders removes folder markers once files exist inside them', () => {
  const pruned = pruneFolderPlaceholders({
    'src/': '',
    'src/empty/': '',
    'src/App.jsx': 'code',
  });
  assert.deepEqual(pruned, {
    'src/empty/': '',
    'src/App.jsx': 'code',
  });
  assert.equal(parentFolder('src/components/Button.jsx'), 'src/components/');
  assert.equal(parentFolder('App.jsx'), '');
});

test('checkProjectLimits enforces file count and total size caps', () => {
  assert.equal(checkProjectLimits({ 'src/App.jsx': 'ok' }), null);
  const tooMany = {};
  for (let i = 0; i < 601; i += 1) {
    tooMany[`f${i}.js`] = 'x';
  }
  assert.match(checkProjectLimits(tooMany), /at most 600 files/);
});
