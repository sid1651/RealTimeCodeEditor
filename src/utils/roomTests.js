// Browser side of room tests: which files are tests, starter test files, the
// React test runner (a hidden iframe using the preview runtime), and the
// "Fix with AI" request to /api/ai/chat. Server side: utils/testRunner.js and
// utils/roomTests.js.
import { buildProjectPreviewDocument } from './reactProjectPreview';
import { getApiBaseUrl } from './api';
import { getStoredToken } from './auth';

const TEST_FILE_PATTERNS = {
  python: /(^|\/)(test_[^/]*|[^/]*_test)\.py$/i,
  c: /(^|\/)(test_[^/]*|[^/]*_test)\.c$/i,
  cpp: /(^|\/)(test_[^/]*|[^/]*_test)\.(cpp|cc|cxx)$/i,
  react: /(\.(test|spec)\.(jsx?|tsx?|mjs)$)|((^|\/)(tests|__tests__)\/[^/]+\.(jsx?|tsx?|mjs)$)/i,
};

const isFolderKey = (key) => key.endsWith('/');
const isText = (value) => typeof value === 'string' && !value.startsWith('data:');

export const isTestFile = (language, path = '') => Boolean(TEST_FILE_PATTERNS[language]?.test(path));

export const findTestFiles = (language, files = {}) => Object.keys(files)
  .filter((path) => !isFolderKey(path) && isText(files[path]) && isTestFile(language, path))
  .sort();

// A starter test file for an empty Tests tab.
export const starterTestFile = (language, files = {}, entry = '') => {
  if (language === 'python') {
    const module = (entry || 'main.py').replace(/\.py$/, '').replace(/\//g, '.');
    return {
      path: 'tests/test_main.py',
      content: `# Tests run with "Run tests". Plain functions named test_* using assert work,
# and so do unittest.TestCase classes. Import your code from the project root.
import unittest
# from ${module} import my_function


def test_example():
    assert 1 + 1 == 2


class TestExample(unittest.TestCase):
    def test_upper(self):
        self.assertEqual("kodikos".upper(), "KODIKOS")
`,
    };
  }
  if (language === 'c' || language === 'cpp') {
    const ext = language === 'c' ? 'c' : 'cpp';
    const header = Object.keys(files).find((path) => /\.(h|hpp)$/i.test(path) && !path.includes('/'));
    return {
      path: `tests/test_main.${ext}`,
      content: `// Tests run with "Run tests". Write each test as TEST(name) { ... }.
// Checks: EXPECT(cond), EXPECT_EQ(a, b), EXPECT_STREQ(a, b), EXPECT_NEAR(a, b, eps),
// or plain assert(). The runner provides main(); the project's other source
// files (except the one with main) are compiled in.
#include "kodikos_test.h"
${header ? `#include "../${header}"` : '// #include "../my_code.h"'}

TEST(example) {
  EXPECT_EQ(1 + 1, 2);
}
`,
    };
  }
  return {
    path: 'src/App.test.js',
    content: `// Tests run with "Run tests" in your browser. test(), describe() and a small
// expect() are built in: toBe, toEqual, toBeTruthy, toBeFalsy, toContain,
// toThrow, toBeGreaterThan, toBeLessThan, toBeCloseTo, toHaveLength, and .not.

describe('example', () => {
  test('adds numbers', () => {
    expect(1 + 1).toBe(2);
  });
});
`,
  };
};

// ---------- React: run in a hidden iframe ----------

const HARNESS_PATH = '__kodikos_tests__.js';

// Plain JS (compiled by the preview runtime's Babel like any project file).
const harnessSource = (testPaths) => `
var __kt_tests = [];
var __kt_prefix = [];
var __kt_errors = [];
var __kt_current = null;

var __kt_format = function (value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'function') return '[Function ' + (value.name || 'anonymous') + ']';
  if (value instanceof Error) return value.name + ': ' + value.message;
  try { var text = JSON.stringify(value); return text === undefined ? String(value) : text; } catch (e) { return String(value); }
};

var __kt_equal = function (a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  var keysA = Object.keys(a);
  var keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(function (key) { return Object.prototype.hasOwnProperty.call(b, key) && __kt_equal(a[key], b[key]); });
};

var __kt_fail = function (message) {
  var error = new Error(message);
  error.name = 'AssertionError';
  throw error;
};

var __kt_matchers = function (actual, negate) {
  var check = function (pass, message) {
    if (negate ? pass : !pass) __kt_fail((negate ? 'not ' : '') + message);
  };
  var describeValues = function (expected) {
    return '\\n  got:      ' + __kt_format(actual) + '\\n  expected: ' + __kt_format(expected);
  };
  return {
    toBe: function (expected) { check(Object.is(actual, expected), 'expect(received).toBe(expected)' + describeValues(expected)); },
    toEqual: function (expected) { check(__kt_equal(actual, expected), 'expect(received).toEqual(expected)' + describeValues(expected)); },
    toStrictEqual: function (expected) { check(__kt_equal(actual, expected), 'expect(received).toStrictEqual(expected)' + describeValues(expected)); },
    toBeTruthy: function () { check(!!actual, 'expected ' + __kt_format(actual) + ' to be truthy'); },
    toBeFalsy: function () { check(!actual, 'expected ' + __kt_format(actual) + ' to be falsy'); },
    toBeNull: function () { check(actual === null, 'expected ' + __kt_format(actual) + ' to be null'); },
    toBeUndefined: function () { check(actual === undefined, 'expected ' + __kt_format(actual) + ' to be undefined'); },
    toBeDefined: function () { check(actual !== undefined, 'expected value to be defined'); },
    toContain: function (item) { check(actual != null && actual.indexOf(item) !== -1, 'expected ' + __kt_format(actual) + ' to contain ' + __kt_format(item)); },
    toHaveLength: function (length) { check(actual != null && actual.length === length, 'expected length ' + length + ', got ' + (actual && actual.length)); },
    toBeGreaterThan: function (n) { check(actual > n, 'expected ' + __kt_format(actual) + ' > ' + n); },
    toBeGreaterThanOrEqual: function (n) { check(actual >= n, 'expected ' + __kt_format(actual) + ' >= ' + n); },
    toBeLessThan: function (n) { check(actual < n, 'expected ' + __kt_format(actual) + ' < ' + n); },
    toBeLessThanOrEqual: function (n) { check(actual <= n, 'expected ' + __kt_format(actual) + ' <= ' + n); },
    toBeCloseTo: function (n, digits) { var d = digits === undefined ? 2 : digits; check(Math.abs(actual - n) < Math.pow(10, -d) / 2, 'expected ' + __kt_format(actual) + ' to be close to ' + n); },
    toMatch: function (pattern) { check(typeof actual === 'string' && (pattern instanceof RegExp ? pattern.test(actual) : actual.indexOf(pattern) !== -1), 'expected ' + __kt_format(actual) + ' to match ' + String(pattern)); },
    toThrow: function (expected) {
      var threw = false; var error;
      try { actual(); } catch (e) { threw = true; error = e; }
      var matches = threw && (expected === undefined
        || (typeof expected === 'string' && String(error && error.message).indexOf(expected) !== -1)
        || (expected instanceof RegExp && expected.test(String(error && error.message)))
        || (typeof expected === 'function' && error instanceof expected));
      check(matches, 'expected function to throw' + (expected !== undefined ? ' ' + String(expected) : '') + (threw ? ', it threw ' + __kt_format(error) : ''));
    },
  };
};

globalThis.expect = function (actual) {
  var matchers = __kt_matchers(actual, false);
  matchers.not = __kt_matchers(actual, true);
  return matchers;
};
globalThis.describe = function (name, fn) {
  __kt_prefix.push(name);
  try { fn(); } finally { __kt_prefix.pop(); }
};
globalThis.test = globalThis.it = function (name, fn) {
  __kt_tests.push({ file: __kt_current, name: __kt_prefix.concat([name]).join(' > '), fn: fn });
};
globalThis.test.skip = globalThis.it.skip = function (name) {
  __kt_tests.push({ file: __kt_current, name: __kt_prefix.concat([name]).join(' > '), skip: true });
};

var __kt_load = function (path, load) {
  __kt_current = path;
  try { load(); } catch (error) {
    __kt_tests.push({ file: path, name: '(loading ' + path + ')', loadError: error });
  }
  __kt_current = null;
};

${testPaths.map((path) => `__kt_load(${JSON.stringify(path)}, function () { require(${JSON.stringify(`./${path}`)}); });`).join('\n')}

var __kt_describe = function (error) {
  if (!error) return 'Unknown error';
  var stack = String(error.stack || '');
  var frames = stack.split('\\n').filter(function (line) { return /kodikos:\\/\\/\\//.test(line) && line.indexOf('${HARNESS_PATH}') === -1; })
    .map(function (line) { return '  at ' + line.replace(/^\\s*at\\s*/, '').replace(/kodikos:\\/\\/\\//g, ''); });
  return (error.name && error.name !== 'Error' && error.name !== 'AssertionError' ? error.name + ': ' : '') + (error.message || String(error)) + (frames.length ? '\\n' + frames.slice(0, 4).join('\\n') : '');
};

var __kt_runOne = function (entry) {
  if (entry.skip) return Promise.resolve({ file: entry.file, name: entry.name, status: 'skip', message: '', ms: 0 });
  if (entry.loadError) return Promise.resolve({ file: entry.file, name: entry.name, status: 'error', message: __kt_describe(entry.loadError), ms: 0 });
  var started = performance.now();
  return new Promise(function (resolve) {
    var timer = setTimeout(function () { resolve({ status: 'error', message: 'Timed out after 5000 ms' }); }, 5000);
    Promise.resolve().then(entry.fn).then(function () {
      clearTimeout(timer); resolve({ status: 'pass', message: '' });
    }, function (error) {
      clearTimeout(timer);
      resolve({ status: error && error.name === 'AssertionError' ? 'fail' : 'error', message: __kt_describe(error) });
    });
  }).then(function (outcome) {
    return { file: entry.file, name: entry.name, status: outcome.status, message: outcome.message, ms: Math.round((performance.now() - started) * 100) / 100 };
  });
};

(function () {
  var results = [];
  var index = 0;
  var next = function () {
    if (index >= __kt_tests.length) { window.__ktPost('results', { tests: results }); return; }
    __kt_runOne(__kt_tests[index++]).then(function (result) { results.push(result); next(); });
  };
  next();
}());
`;

const PRELUDE = (runId) => `(function () {
  var realParent = window.parent;
  window.__ktPost = function (type, payload) {
    realParent.postMessage({ source: 'kodikos-tests', runId: ${JSON.stringify(runId)}, type: type, payload: payload }, '*');
  };
  try {
    window.parent = { postMessage: function (message) {
      if (message && message.source === 'react-studio-preview') window.__ktPost('log', message);
    } };
  } catch (error) { /* the preview keeps logging to the page; harmless */ }
}());`;

// Runs a React project's tests in a hidden, sandboxed iframe.
// Resolves to { tests, output, error, files, durationMs }.
export const runReactTestsInBrowser = (files, { runId = `run-${Date.now()}`, timeoutMs = 60000 } = {}) => {
  const testPaths = findTestFiles('react', files);
  const started = performance.now();
  if (!testPaths.length) {
    return Promise.resolve({ tests: [], output: '', error: 'No test files found. Add a file such as src/App.test.js.', files: [], durationMs: 0 });
  }

  return new Promise((resolve) => {
    const logs = [];
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('title', 'Test runner');
    frame.style.cssText = 'position:fixed;width:1px;height:1px;left:-9999px;top:-9999px;border:0;opacity:0;';

    let settled = false;
    const finish = (fields) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', handleMessage);
      clearTimeout(timer);
      frame.remove();
      resolve({
        tests: fields.tests || [],
        output: logs.join('\n').slice(-8000),
        error: fields.error || '',
        files: testPaths,
        durationMs: Math.round(performance.now() - started),
      });
    };

    const handleMessage = (event) => {
      const data = event.data;
      if (event.source !== frame.contentWindow || data?.source !== 'kodikos-tests' || data.runId !== runId) return;
      if (data.type === 'results') {
        finish({ tests: Array.isArray(data.payload?.tests) ? data.payload.tests : [] });
        return;
      }
      if (data.type === 'log' && data.payload) {
        const { type, payload } = data.payload;
        if (type === 'status') return;
        logs.push(`${type === 'console' ? '' : `[${type}] `}${payload}`);
        // A compile error or a failed package load stops the run before any test.
        if (type === 'runtime-error' && /Compile error|Could not load package|Failed to compile|Babel failed/i.test(payload)) {
          finish({ error: payload });
        }
      }
    };

    const timer = setTimeout(() => finish({ error: `The tests did not finish within ${Math.round(timeoutMs / 1000)}s.` }), timeoutMs);
    window.addEventListener('message', handleMessage);
    frame.srcdoc = buildProjectPreviewDocument(
      { ...files, [HARNESS_PATH]: harnessSource(testPaths) },
      { entry: HARNESS_PATH, prelude: PRELUDE(runId) },
    );
    document.body.appendChild(frame);
  });
};

// ---------- Fix with AI ----------

const clip = (value = '', limit) => (value.length > limit ? `${value.slice(0, limit)}\n…` : value);

const numberLines = (content) => content.split('\n').map((line, index) => `${index + 1}| ${line}`).join('\n');

// The request body for /api/ai/chat: the failing tests and the code they test.
export const buildFixRequest = ({ language, files, entry, run }) => {
  const failing = (run?.tests || []).filter((test) => test.status === 'fail' || test.status === 'error');
  const testPaths = new Set(findTestFiles(language, files));
  const failingFiles = [...new Set(failing.map((test) => test.file).filter((file) => file && typeof files[file] === 'string'))];

  const failures = failing.slice(0, 8).map((test) => (
    `- ${test.file ? `${test.file} › ` : ''}${test.name} (${test.status})\n${clip(test.message || '', 600).split('\n').map((line) => `    ${line}`).join('\n')}`
  )).join('\n');

  // The code under test: the entry first, then the other source files.
  const sources = Object.keys(files)
    .filter((path) => !isFolderKey(path) && isText(files[path]) && !testPaths.has(path) && /\.(py|c|cc|cpp|cxx|h|hpp|js|jsx|ts|tsx|mjs)$/i.test(path))
    .sort((a, b) => (a === entry ? -1 : b === entry ? 1 : 0));

  let budget = 4400;
  const chunks = [];
  sources.forEach((path) => {
    if (budget <= 200 || chunks.length >= 8) return;
    const content = files[path].slice(0, budget);
    budget -= content.length;
    chunks.push({ editorType: path, startLine: 1, endLine: content.split('\n').length, symbol: '', content });
  });

  let testSection = '';
  failingFiles.forEach((path) => {
    const remaining = 5600 - failures.length - testSection.length - 600;
    if (remaining > 300) testSection += `\n\n${path} (test file, do not change unless a test is wrong):\n${clip(numberLines(files[path]), remaining)}`;
  });

  const text = clip([
    `Fix the code so these failing tests pass. Propose one change with proposeCodeChange, using a file path as targetEditor and line numbers from that file (the code chunks start at line 1).`,
    `\nFailing tests (${failing.length} of ${run?.total || failing.length}):\n${failures}`,
    testSection,
  ].join('\n'), 5900);

  return {
    text,
    context: {
      activeEditor: entry || sources[0] || '',
      activeEditorKey: entry || sources[0] || '',
      runtimeOutput: clip(run?.output || run?.error || '', 1400),
      manifest: sources.slice(0, 12).map((path) => ({ editorType: path, lineCount: files[path].split('\n').length })),
      chunks,
    },
  };
};

const randomId = (prefix) => (window.crypto?.randomUUID ? `${prefix}-${window.crypto.randomUUID()}` : `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`);

// Sends the request and reads the streamed reply.
// Resolves to { proposal, explanation } or throws an Error with a user message.
export const requestAIFix = async ({ roomId, participantId, language, files, entry, run, signal }) => {
  const { text, context } = buildFixRequest({ language, files, entry, run });
  const token = getStoredToken();
  const response = await fetch(`${getApiBaseUrl()}/api/ai/chat`, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      roomId,
      participantId,
      messages: [{ id: randomId('msg'), role: 'user', parts: [{ type: 'text', text }] }],
      context,
    }),
  });

  if (!response.ok) {
    let message = `The AI request failed (${response.status}).`;
    try {
      const body = await response.json();
      message = body.message || message;
    } catch { /* keep the default */ }
    if (response.status === 401) message = 'Sign in to use the room AI.';
    throw new Error(message);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let explanation = '';
  let proposal = null;
  let streamError = '';

  const handleLine = (line) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    try {
      const chunk = JSON.parse(data);
      if (chunk.type === 'text-delta' && typeof chunk.delta === 'string') explanation += chunk.delta;
      if (chunk.type === 'tool-output-available' && chunk.output && typeof chunk.output.proposedCode === 'string') proposal = chunk.output;
      if (chunk.type === 'tool-output-error' || chunk.type === 'error') streamError = chunk.errorText || 'The AI could not make a proposal.';
    } catch { /* partial or unknown line */ }
  };

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    lines.forEach(handleLine);
  }
  if (buffer) handleLine(buffer);

  if (!proposal) throw new Error(streamError || 'The AI answered without proposing a change. Try again.');
  return { proposal, explanation: explanation.trim() };
};

// Which project file a proposal changes. Older single-file keys ("python")
// mean the entry file.
export const proposalTargetPath = (proposal, files, { entry, legacyKey } = {}) => {
  const target = proposal?.targetPath || proposal?.targetEditor;
  if (target && typeof files[target] === 'string') return target;
  if (legacyKey && proposal?.targetEditor === legacyKey && entry) return entry;
  return null;
};
