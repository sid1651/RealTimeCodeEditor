const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  MARKER,
  buildCProgram,
  buildPythonProgram,
  findCTests,
  findTestFiles,
  isTestFile,
  parseRun,
  runTests,
} = require('../utils/testRunner');

const has = (command) => spawnSync(command, ['--version'], { encoding: 'utf8' }).status === 0;

// ---------- the compiler API, mocked ----------

// Replaces global fetch with a fake onlinecompiler.io; `respond` gets the
// request body and returns the JSON the service would send.
const mockCompiler = (t, respond) => {
  const calls = [];
  const originalFetch = global.fetch;
  const originalKey = process.env.ONLINE_COMPILER_API_KEY;
  process.env.ONLINE_COMPILER_API_KEY = 'test-key';
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body, headers: init.headers });
    const reply = await respond(body);
    return {
      ok: reply.httpStatus ? reply.httpStatus < 400 : true,
      status: reply.httpStatus || 200,
      text: async () => JSON.stringify(reply),
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.ONLINE_COMPILER_API_KEY;
    else process.env.ONLINE_COMPILER_API_KEY = originalKey;
  });
  return calls;
};

const marker = (result) => `${MARKER}${JSON.stringify({ ms: 1, output: '', message: '', ...result })}`;

const PYTHON_PROJECT = {
  'main.py': 'from mathx import add\nprint(add(1, 2))\n',
  'mathx.py': 'def add(a, b):\n    return a - b\n\ndef mul(a, b):\n    return a * b\n',
  'tests/test_mathx.py': [
    'import unittest',
    'from mathx import add, mul',
    '',
    'def test_add():',
    '    print("checking add")',
    '    assert add(2, 3) == 5',
    '',
    'def test_mul():',
    '    assert mul(2, 3) == 6',
    '',
    'class TestMath(unittest.TestCase):',
    '    def test_eq(self):',
    '        self.assertEqual(add(1, 1), 2)',
    '    def test_ok(self):',
    '        self.assertTrue(True)',
    '    def test_boom(self):',
    '        raise ValueError("bad input")',
    '    @unittest.skip("later")',
    '    def test_later(self):',
    '        pass',
    '',
  ].join('\n'),
  'tests/': '',
  'logo.png': 'data:image/png;base64,AAAA',
};

const C_PROJECT = {
  'main.c': '#include <stdio.h>\n#include "mathx.h"\nint main(void) { printf("%d\\n", add(1, 2)); return 0; }\n',
  'mathx.h': 'int add(int a, int b);\n',
  'mathx.c': '#include "mathx.h"\nint add(int a, int b) { return a - b; }\n',
  'tests/test_mathx.c': [
    '#include <assert.h>',
    '#include "kodikos_test.h"',
    '#include "../mathx.h"',
    'TEST(adds) { EXPECT_EQ(add(2, 3), 5); }',
    'TEST(zero) { EXPECT(add(0, 0) == 0); }',
    'TEST(plain_assert) { assert(add(1, 1) == 2); }',
    '// TEST(commented_out) { }',
    'TEST(strings) { EXPECT_STREQ("a", "b"); }',
    '',
  ].join('\n'),
};

const CPP_PROJECT = {
  'main.cpp': '#include <iostream>\n#include "mathx.hpp"\nint main() { std::cout << add(1, 2); }\n',
  'mathx.hpp': '#include <string>\nint add(int a, int b);\nstd::string greet(std::string name);\n',
  'mathx.cpp': '#include "mathx.hpp"\nint add(int a, int b) { return a + b; }\nstd::string greet(std::string name) { return "hi " + name; }\n',
  'tests/test_mathx.cpp': '#include "kodikos_test.h"\n#include "../mathx.hpp"\nTEST(adds) { EXPECT_EQ(add(2, 3), 5); }\nTEST(greets) { EXPECT_EQ(greet("bo"), std::string("hello bo")); }\n',
};

// ---------- which files are tests ----------

test('finds test files by language', () => {
  assert.ok(isTestFile('python', 'tests/test_math.py'));
  assert.ok(isTestFile('python', 'math_test.py'));
  assert.ok(!isTestFile('python', 'testing.py'));
  assert.ok(!isTestFile('python', 'tests/helpers.py'));
  assert.ok(isTestFile('c', 'tests/test_list.c'));
  assert.ok(!isTestFile('c', 'tests/test_list.cpp'));
  assert.ok(isTestFile('cpp', 'test_list.cpp'));
  assert.ok(isTestFile('react', 'src/App.test.jsx'));
  assert.ok(isTestFile('react', '__tests__/sum.js'));
  assert.ok(!isTestFile('react', 'src/App.jsx'));
  assert.deepEqual(findTestFiles('python', PYTHON_PROJECT), ['tests/test_mathx.py']);
});

test('finds TEST(name) blocks, ignoring commented-out ones', () => {
  assert.deepEqual(findCTests(C_PROJECT['tests/test_mathx.c']), ['adds', 'zero', 'plain_assert', 'strings']);
});

// ---------- programs ----------

test('a Python run is one program that carries the project and the tests', () => {
  const program = buildPythonProgram(PYTHON_PROJECT, ['tests/test_mathx.py']);
  assert.equal(program.error, undefined);
  assert.equal(program.entry, '__kodikos_tests__.py');
  assert.match(program.code, /_KODIKOS_FILES/);
  // Assets and folder placeholders are not sent.
  assert.doesNotMatch(program.code, /data:image/);
});

test('a C test program has the test header, the code under test and a generated main', () => {
  const program = buildCProgram('c', C_PROJECT, 'tests/test_mathx.c');
  assert.equal(program.error, undefined);
  assert.deepEqual(program.tests, ['adds', 'zero', 'plain_assert', 'strings']);
  assert.match(program.code, /KODIKOS_TEST_H/);
  assert.match(program.code, /int add\(int a, int b\) \{ return a - b; \}/);
  // main.c (the program's own main) is left out; the runner's main is added.
  assert.doesNotMatch(program.code, /printf\("%d\\n", add\(1, 2\)\)/);
  assert.match(program.code, /kt_run\("adds", kt_test_adds\);/);
});

test('a C test file must not define main() and must have tests', () => {
  assert.match(buildCProgram('c', { ...C_PROJECT, 'tests/test_x.c': 'int main(void) { return 0; }\nTEST(a) {}' }, 'tests/test_x.c').error, /defines main/);
  assert.match(buildCProgram('c', { ...C_PROJECT, 'tests/test_x.c': 'int x;' }, 'tests/test_x.c').error, /has no tests/);
});

// ---------- parsing ----------

test('parses marker lines and keeps the rest as program output', () => {
  const parsed = parseRun({
    output: ['hello', marker({ file: 'tests/test_a.py', name: 'test_one', status: 'pass' }), `noise${marker({ name: 'test_two', status: 'fail', message: 'boom' })}`, `${MARKER}{not json`].join('\n'),
    error: 'warning: something\n',
  });
  assert.equal(parsed.tests.length, 2);
  assert.deepEqual(parsed.tests.map((t) => [t.name, t.status]), [['test_one', 'pass'], ['test_two', 'fail']]);
  assert.equal(parsed.tests[1].message, 'boom');
  assert.match(parsed.output, /hello/);
  assert.match(parsed.output, /noise/);
  assert.equal(parsed.stderr, 'warning: something');
});

// ---------- runs, with the compiler API mocked ----------

test('runTests sends one Python program and returns results with counts', async (t) => {
  const calls = mockCompiler(t, () => ({
    status: 'success',
    output: [
      'module noise',
      marker({ file: 'tests/test_mathx.py', name: 'test_add', status: 'fail', message: 'AssertionError', output: 'checking add\n' }),
      marker({ file: 'tests/test_mathx.py', name: 'test_mul', status: 'pass' }),
      marker({ file: 'tests/test_mathx.py', name: 'TestMath.test_later', status: 'skip', message: 'later' }),
    ].join('\n'),
    error: '',
  }));

  const result = await runTests({ language: 'python', files: PYTHON_PROJECT, entry: 'main.py' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.compiler, 'python-3.14');
  assert.equal(calls[0].headers.Authorization, 'test-key');
  assert.equal(result.ok, true);
  assert.equal(result.total, 3);
  assert.equal(result.passed, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.skipped, 1);
  assert.deepEqual(result.files, ['tests/test_mathx.py']);
  assert.equal(result.tests[0].output, 'checking add\n');
  assert.equal(result.output, 'module noise');
  assert.ok(result.durationMs >= 0);
});

test('a program that does not compile becomes one failing entry with the compiler error', async (t) => {
  mockCompiler(t, () => ({ status: 'compilation error', output: '', error: 'tests/test_mathx.c:4: error: expected ;' }));
  const result = await runTests({ language: 'c', files: C_PROJECT });
  assert.equal(result.total, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.tests[0].status, 'error');
  assert.equal(result.tests[0].name, '(building tests/test_mathx.c)');
  assert.match(result.tests[0].message, /expected ;/);
});

test('tests after a crash are reported as not run', async (t) => {
  mockCompiler(t, () => ({
    status: 'runtime error',
    output: marker({ name: 'adds', status: 'pass' }),
    error: 'Segmentation fault',
  }));
  const result = await runTests({ language: 'c', files: C_PROJECT });
  assert.deepEqual(result.tests.map((t) => [t.name, t.status]), [['adds', 'pass'], ['zero', 'error'], ['plain_assert', 'error'], ['strings', 'error']]);
  assert.match(result.tests[1].message, /stopped during this test[\s\S]*Segmentation fault/);
  assert.match(result.tests[2].message, /Did not run/);
});

test('each C++ test file is its own program', async (t) => {
  const calls = mockCompiler(t, (body) => ({
    status: 'success',
    output: body.code.includes('kt_test_b)')
      ? marker({ name: 'b', status: 'pass' })
      : [marker({ name: 'adds', status: 'pass' }), marker({ name: 'greets', status: 'pass' })].join('\n'),
  }));
  const files = { ...CPP_PROJECT, 'tests/test_b.cpp': '#include "kodikos_test.h"\nTEST(b) { EXPECT(true); }\n' };
  const result = await runTests({ language: 'cpp', files });
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.body.compiler === 'g++-15'));
  // Each program holds only its own test file.
  assert.ok(calls.every((call) => !(call.body.code.includes('kt_test_b)') && call.body.code.includes('kt_test_adds)'))));
  assert.equal(result.total, 3);
  assert.deepEqual(result.tests.map((test) => test.file), ['tests/test_b.cpp', 'tests/test_mathx.cpp', 'tests/test_mathx.cpp']);
});

test('reports the execution service failing, and no test files', async (t) => {
  mockCompiler(t, () => ({ httpStatus: 429, message: 'Rate limit exceeded' }));
  const failed = await runTests({ language: 'python', files: PYTHON_PROJECT });
  assert.equal(failed.tests[0].status, 'error');
  assert.match(failed.tests[0].message, /Rate limit exceeded/);

  const none = await runTests({ language: 'python', files: { 'main.py': 'print(1)' } });
  assert.equal(none.ok, false);
  assert.match(none.error, /No test files found/);

  const react = await runTests({ language: 'react', files: {} });
  assert.match(react.error, /run in the browser/);
});

test('a missing API key is reported, not thrown', async () => {
  const originalKey = process.env.ONLINE_COMPILER_API_KEY;
  delete process.env.ONLINE_COMPILER_API_KEY;
  try {
    const result = await runTests({ language: 'python', files: PYTHON_PROJECT });
    assert.match(result.tests[0].message, /ONLINE_COMPILER_API_KEY is missing/);
  } finally {
    if (originalKey !== undefined) process.env.ONLINE_COMPILER_API_KEY = originalKey;
  }
});

// ---------- the generated programs, run for real when the tools exist ----------

const localExecute = async ({ language, code }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodikos-tests-'));
  if (language === 'python') {
    fs.writeFileSync(path.join(dir, 'main.py'), code);
    const run = spawnSync('python3', ['main.py'], { cwd: dir, encoding: 'utf8' });
    return { status: 200, body: { output: run.stdout, error: run.stderr, status: run.status === 0 ? 'success' : 'error' } };
  }
  const source = path.join(dir, language === 'c' ? 'main.c' : 'main.cpp');
  fs.writeFileSync(source, code);
  const binary = path.join(dir, 'a.out');
  const build = spawnSync(language === 'c' ? 'gcc' : 'g++', [source, '-o', binary, '-lm'], { encoding: 'utf8' });
  if (build.status !== 0) return { status: 200, body: { output: '', error: build.stderr, status: 'compilation error' } };
  const run = spawnSync(binary, [], { encoding: 'utf8' });
  return { status: 200, body: { output: run.stdout, error: run.stderr, status: run.status === 0 ? 'success' : 'error' } };
};

test('the Python harness runs plain functions and unittest classes', { skip: !has('python3') && 'python3 not installed' }, async () => {
  const result = await runTests({ language: 'python', files: PYTHON_PROJECT, execute: localExecute });
  const byName = Object.fromEntries(result.tests.map((t) => [t.name, t]));
  assert.equal(byName.test_add.status, 'fail');
  assert.match(byName.test_add.message, /assert add\(2, 3\) == 5/);
  assert.equal(byName.test_add.output, 'checking add\n');
  assert.equal(byName.test_mul.status, 'pass');
  assert.equal(byName['TestMath.test_eq'].status, 'fail');
  assert.match(byName['TestMath.test_eq'].message, /0 != 2/);
  assert.equal(byName['TestMath.test_ok'].status, 'pass');
  assert.equal(byName['TestMath.test_boom'].status, 'error');
  assert.match(byName['TestMath.test_boom'].message, /ValueError: bad input/);
  assert.equal(byName['TestMath.test_later'].status, 'skip');
  assert.equal(result.total, 6);
  assert.equal(result.passed, 2);
  assert.equal(result.failed, 3);
});

test('a Python test file that fails to import is one error', { skip: !has('python3') && 'python3 not installed' }, async () => {
  const files = { ...PYTHON_PROJECT, 'tests/test_mathx.py': 'from mathx import nope\n\ndef test_a():\n    pass\n' };
  const result = await runTests({ language: 'python', files, execute: localExecute });
  assert.equal(result.total, 1);
  assert.equal(result.tests[0].status, 'error');
  assert.match(result.tests[0].message, /ImportError/);
});

test('the C runner reports EXPECT failures, assert() and crashes per test', { skip: !has('gcc') && 'gcc not installed' }, async () => {
  const files = { ...C_PROJECT, 'tests/test_mathx.c': `${C_PROJECT['tests/test_mathx.c']}TEST(crash) { int *volatile p = 0; *p = 1; }\n` };
  const result = await runTests({ language: 'c', files, execute: localExecute });
  const byName = Object.fromEntries(result.tests.map((t) => [t.name, t]));
  assert.equal(byName.adds.status, 'fail');
  assert.match(byName.adds.message, /^tests\/test_mathx\.c:4: expected add\(2, 3\) == 5\n {2}got: {6}-1\n {2}expected: 5$/);
  assert.equal(byName.zero.status, 'pass');
  assert.equal(byName.plain_assert.status, 'fail');
  assert.match(byName.plain_assert.output, /Assertion/);
  assert.equal(byName.strings.status, 'fail');
  assert.equal(byName.crash.status, 'error');
  assert.match(byName.crash.message, /signal/);
});

test('the C++ runner compares any printable values', { skip: !has('g++') && 'g++ not installed' }, async () => {
  const result = await runTests({ language: 'cpp', files: CPP_PROJECT, execute: localExecute });
  assert.deepEqual(result.tests.map((t) => [t.name, t.status]), [['adds', 'pass'], ['greets', 'fail']]);
  assert.match(result.tests[1].message, /got: {6}hi bo\n {2}expected: hello bo/);
});
