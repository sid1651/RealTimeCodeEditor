const test = require('node:test');
const assert = require('node:assert/strict');
const {
  applyLineEdits,
  readCodeRange,
  readSymbol,
  searchCode,
} = require('../utils/codeContext');

const roomCode = {
  react: [
    'function Header() {',
    '  return <h1 className="title">Hello</h1>;',
    '}',
    '',
    'function App() {',
    '  return <Header />;',
    '}',
  ].join('\n'),
  reactCss: '.title {\n  color: cyan;\n}',
};

test('searchCode returns focused snippets instead of the whole project', () => {
  const results = searchCode(roomCode, 'Header', ['react'], 3);
  assert.equal(results.length > 0, true);
  assert.equal(results[0].editorType, 'react');
  assert.match(results[0].content, /Header/);
  assert.equal(results[0].content.length < JSON.stringify(roomCode).length, true);
});

test('readCodeRange clamps reads to 100 lines', () => {
  const source = Array.from({ length: 300 }, (_, index) => `line ${index + 1}`).join('\n');
  const result = readCodeRange({ cpp: source }, 'cpp', 1, 300);
  assert.equal(result.content.split('\n').length, 100);
  assert.equal(result.endLine, 100);
});

test('readSymbol returns a bounded definition', () => {
  const result = readSymbol(roomCode, 'react', 'Header');
  assert.equal(result.found, true);
  assert.equal(result.startLine, 1);
  assert.equal(result.endLine, 3);
});

test('applyLineEdits builds a full proposal while preserving unrelated code', () => {
  const result = applyLineEdits(roomCode.react, [{
    startLine: 2,
    endLine: 2,
    newCode: '  return <h1 className="title">Welcome</h1>;',
  }]);
  assert.match(result, /Welcome/);
  assert.match(result, /function App/);
});

test('applyLineEdits rejects stale out-of-range edits', () => {
  assert.throws(() => applyLineEdits('one\ntwo', [{ startLine: 5, endLine: 5, newCode: 'x' }]), /outside/);
});

test('applyLineEdits rejects overlapping edits', () => {
  assert.throws(() => applyLineEdits('one\ntwo\nthree', [
    { startLine: 1, endLine: 2, newCode: 'first' },
    { startLine: 2, endLine: 3, newCode: 'second' },
  ]), /overlapping/);
});
