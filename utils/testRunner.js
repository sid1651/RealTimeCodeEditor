// Runs a room's tests on the execution service (see executeCode.js).
//
// Tests are ordinary files in the room's project:
//   Python: test_*.py or *_test.py anywhere (tests/test_math.py). Plain
//           functions named test_* with assert, and unittest.TestCase classes.
//   C/C++:  test_*.c / test_*.cpp or *_test.* files. Each test is a
//           TEST(name) { ... } block; EXPECT / EXPECT_EQ / plain assert() all
//           work. The runner provides "kodikos_test.h" and the main().
//
// One call to the execution service per run (per test file for C/C++, since
// each test file is its own program). The program prints one marker line per
// test, "@@KT {json}", which is parsed back into results here.

const { bundleProject } = require('./bundleProject');
const { executeCode } = require('./executeCode');

const MARKER = '@@KT ';
const MAX_TEST_FILES = 8;
const MAX_MESSAGE = 4000;
const MAX_OUTPUT = 8000;

const isFolderKey = (key) => key.endsWith('/');
const isText = (value) => typeof value === 'string' && !value.startsWith('data:');

const TEST_FILE_PATTERNS = {
  python: /(^|\/)(test_[^/]*|[^/]*_test)\.py$/i,
  c: /(^|\/)(test_[^/]*|[^/]*_test)\.c$/i,
  cpp: /(^|\/)(test_[^/]*|[^/]*_test)\.(cpp|cc|cxx)$/i,
  // React / JavaScript rooms: *.test.js(x), *.spec.ts(x), or any script under tests/ or __tests__/.
  javascript: /(\.(test|spec)\.(jsx?|tsx?|mjs)$)|((^|\/)(tests|__tests__)\/[^/]+\.(jsx?|tsx?|mjs)$)/i,
};

const isTestFile = (language, path) => {
  const pattern = TEST_FILE_PATTERNS[language === 'react' ? 'javascript' : language];
  return Boolean(pattern && pattern.test(path));
};

const findTestFiles = (language, files = {}) => Object.keys(files)
  .filter((path) => !isFolderKey(path) && isText(files[path]) && isTestFile(language, path))
  .sort();

const clip = (value, limit) => {
  const text = `${value ?? ''}`;
  return text.length > limit ? `${text.slice(0, limit)}\n… (${text.length - limit} more characters)` : text;
};

// ---------- Python ----------

const PYTHON_HARNESS = `
import base64, contextlib, io, json, linecache, sys, time, traceback, types, unittest

_TESTS = json.loads(base64.b64decode("__TESTS__").decode("utf-8"))
_OUT = sys.stdout

def _emit(result):
    _OUT.write("${MARKER}" + json.dumps(result) + "\\n")
    _OUT.flush()

def _describe(error):
    # The traceback, without the runner's own frames.
    frames = [f for f in traceback.extract_tb(error.__traceback__)
              if not f.filename.endswith("__kodikos_tests__.py") and "/unittest/" not in f.filename.replace("\\\\", "/")]
    lines = traceback.format_list(frames) + traceback.format_exception_only(type(error), error)
    return "".join(lines).strip()

def _run(path, name, call):
    captured = io.StringIO()
    started = time.perf_counter()
    status, message = "pass", ""
    try:
        with contextlib.redirect_stdout(captured):
            call()
    except unittest.SkipTest as skip:
        status, message = "skip", str(skip)
    except AssertionError as error:
        status, message = "fail", _describe(error)
    except BaseException as error:
        status, message = "error", _describe(error)
    _emit({"file": path, "name": name, "status": status, "message": message,
           "output": captured.getvalue(), "ms": round((time.perf_counter() - started) * 1000, 2)})

class _Case(unittest.TestResult):
    def __init__(self):
        super().__init__()
        self.problem = None
    def addFailure(self, test, err):
        self.problem = ("fail", err)
    def addError(self, test, err):
        self.problem = ("fail" if issubclass(err[0], AssertionError) else "error", err)
    def addSkip(self, test, reason):
        self.problem = ("skip", reason)

def _unittest_call(case):
    def call():
        result = _Case()
        case.run(result)
        if result.problem:
            kind, detail = result.problem
            if kind == "skip":
                raise unittest.SkipTest(detail)
            raise detail[1].with_traceback(detail[2])
    return call

for _path, _source in _TESTS.items():
    _name = _path[:-3].replace("/", ".")
    _module = types.ModuleType(_name)
    _module.__file__ = _path
    sys.modules[_name] = _module
    linecache.cache[_path] = (len(_source), None, _source.splitlines(True), _path)
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            exec(compile(_source, _path, "exec"), _module.__dict__)
    except BaseException as error:
        _emit({"file": _path, "name": "(loading " + _path + ")", "status": "error",
               "message": _describe(error), "output": "", "ms": 0})
        continue
    for _key, _value in list(vars(_module).items()):
        if isinstance(_value, types.FunctionType) and _key.startswith("test") and _value.__module__ == _name:
            _run(_path, _key, _value)
        elif isinstance(_value, type) and issubclass(_value, unittest.TestCase) and _value.__module__ == _name:
            for _case in unittest.TestLoader().loadTestsFromTestCase(_value):
                _run(_path, _key + "." + _case._testMethodName, _unittest_call(_case))
`;

const HARNESS_PATH = '__kodikos_tests__.py';

const buildPythonProgram = (files, testPaths) => {
  const tests = Object.fromEntries(testPaths.map((path) => [path, files[path]]));
  const payload = Buffer.from(JSON.stringify(tests), 'utf8').toString('base64');
  const harness = PYTHON_HARNESS.replace('__TESTS__', payload).trimStart();
  const textFiles = Object.fromEntries(
    Object.entries(files).filter(([path, value]) => !isFolderKey(path) && isText(value))
  );
  return bundleProject({ language: 'python', files: { ...textFiles, [HARNESS_PATH]: harness }, entry: HARNESS_PATH });
};

// ---------- C / C++ ----------

// Provided to test files as "kodikos_test.h" (unless the project has its own).
const C_TEST_HEADER = `#ifndef KODIKOS_TEST_H
#define KODIKOS_TEST_H
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
static char kt_message[2048];
static int kt_failed = 0;
#define TEST(name) static void kt_test_##name(void)
#define KT_FAIL(...) do { kt_failed = 1; snprintf(kt_message, sizeof kt_message, __VA_ARGS__); return; } while (0)
#define EXPECT(cond) do { if (!(cond)) KT_FAIL("%s:%d: expected %s", __FILE__, __LINE__, #cond); } while (0)
#define EXPECT_TRUE(cond) EXPECT(cond)
#define EXPECT_FALSE(cond) EXPECT(!(cond))
#define EXPECT_STREQ(a, b) do { const char *kt_a = (a), *kt_b = (b); \\
  if (!kt_a || !kt_b || strcmp(kt_a, kt_b) != 0) \\
    KT_FAIL("%s:%d: expected %s == %s\\n  got:      \\"%s\\"\\n  expected: \\"%s\\"", __FILE__, __LINE__, #a, #b, kt_a ? kt_a : "(null)", kt_b ? kt_b : "(null)"); } while (0)
#define EXPECT_NEAR(a, b, eps) do { double kt_a = (double)(a), kt_b = (double)(b); \\
  if (fabs(kt_a - kt_b) > (eps)) KT_FAIL("%s:%d: expected %s ≈ %s\\n  got:      %g\\n  expected: %g", __FILE__, __LINE__, #a, #b, kt_a, kt_b); } while (0)
#ifdef __cplusplus
#include <sstream>
#include <string>
template <typename A, typename B>
static std::string kt_pair(const A &a, const B &b) { std::ostringstream out; out << "\\n  got:      " << a << "\\n  expected: " << b; return out.str(); }
#define EXPECT_EQ(a, b) do { auto kt_a = (a); auto kt_b = (b); \\
  if (!(kt_a == kt_b)) KT_FAIL("%s:%d: expected %s == %s%s", __FILE__, __LINE__, #a, #b, kt_pair(kt_a, kt_b).c_str()); } while (0)
#else
#define EXPECT_EQ(a, b) do { long long kt_a = (long long)(a), kt_b = (long long)(b); \\
  if (kt_a != kt_b) KT_FAIL("%s:%d: expected %s == %s\\n  got:      %lld\\n  expected: %lld", __FILE__, __LINE__, #a, #b, kt_a, kt_b); } while (0)
#endif
#endif
`;

// Appended after the test file. Each test runs in a child process when the
// sandbox allows fork(), so a crash or a failed assert() only fails that test;
// its stderr becomes the test's message.
const C_RUNNER = `
#include <stdio.h>
#include <string.h>
#include <time.h>
#if defined(__unix__) || defined(__APPLE__)
#include <unistd.h>
#include <sys/wait.h>
#define KT_CAN_FORK 1
#endif
static void kt_json(const char *text) {
  putchar('"');
  for (const unsigned char *p = (const unsigned char *)text; *p; p++) {
    if (*p == '"' || *p == '\\\\') { putchar('\\\\'); putchar(*p); }
    else if (*p == '\\n') fputs("\\\\n", stdout);
    else if (*p == '\\t') fputs("\\\\t", stdout);
    else if (*p < 0x20) printf("\\\\u%04x", *p);
    else putchar(*p);
  }
  putchar('"');
}
static double kt_now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1000.0 + t.tv_nsec / 1e6; }
static void kt_report(const char *name, const char *status, const char *message, const char *output, double ms) {
  fputs("${MARKER}{\\"file\\":", stdout); kt_json(__KT_FILE__);
  fputs(",\\"name\\":", stdout); kt_json(name);
  printf(",\\"status\\":\\"%s\\",\\"message\\":", status); kt_json(message);
  fputs(",\\"output\\":", stdout); kt_json(output);
  printf(",\\"ms\\":%.2f}\\n", ms);
  fflush(stdout);
}
static void kt_run(const char *name, void (*test)(void)) {
  double started = kt_now();
  fflush(stdout); fflush(stderr);
#ifdef KT_CAN_FORK
  int pipes[2];
  if (pipe(pipes) == 0) {
    pid_t child = fork();
    if (child == 0) {
      close(pipes[0]);
      dup2(pipes[1], 1); dup2(pipes[1], 2);
      kt_failed = 0; kt_message[0] = 0;
      test();
      fflush(stdout); fflush(stderr);
      if (kt_failed) { fputs("\\n@@KT-FAIL ", stdout); fputs(kt_message, stdout); fflush(stdout); _exit(1); }
      _exit(0);
    }
    if (child > 0) {
      close(pipes[1]);
      static char buffer[8192]; size_t used = 0; ssize_t got;
      while ((got = read(pipes[0], buffer + used, sizeof buffer - 1 - used)) > 0) { used += (size_t)got; if (used >= sizeof buffer - 1) break; }
      buffer[used] = 0;
      close(pipes[0]);
      int status = 0; waitpid(child, &status, 0);
      double ms = kt_now() - started;
      char *failure = strstr(buffer, "\\n@@KT-FAIL ");
      if (failure) { *failure = 0; kt_report(name, "fail", failure + 11, buffer, ms); return; }
      if (WIFSIGNALED(status)) {
        char message[256];
        int sig = WTERMSIG(status);
        snprintf(message, sizeof message, sig == 6 ? "aborted (signal 6): an assert() failed" : sig == 11 ? "crashed (signal 11): segmentation fault" : "crashed (signal %d)", sig);
        kt_report(name, strstr(buffer, "Assertion") ? "fail" : "error", message, buffer, ms);
        return;
      }
      if (WIFEXITED(status) && WEXITSTATUS(status) != 0) {
        char message[128]; snprintf(message, sizeof message, "exited with code %d", WEXITSTATUS(status));
        kt_report(name, "error", message, buffer, ms);
        return;
      }
      kt_report(name, "pass", "", buffer, ms);
      return;
    }
    close(pipes[0]); close(pipes[1]);
  }
#endif
  kt_failed = 0; kt_message[0] = 0;
  test();
  fflush(stdout);
  kt_report(name, kt_failed ? "fail" : "pass", kt_failed ? kt_message : "", "", kt_now() - started);
}
int main(void) {
__KT_CALLS__
  return 0;
}
`;

const TEST_BLOCK = /\bTEST\s*\(\s*([A-Za-z_]\w*)\s*\)/g;

const findCTests = (source = '') => {
  const names = [];
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  let match;
  TEST_BLOCK.lastIndex = 0;
  while ((match = TEST_BLOCK.exec(withoutComments))) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
};

const buildCProgram = (language, files, testPath) => {
  // The other test files are separate programs; leave them out of this one.
  const textFiles = Object.fromEntries(
    Object.entries(files).filter(([path, value]) => !isFolderKey(path) && isText(value)
      && (path === testPath || !isTestFile(language, path)))
  );
  if (typeof textFiles['kodikos_test.h'] !== 'string') textFiles['kodikos_test.h'] = C_TEST_HEADER;
  const names = findCTests(textFiles[testPath]);
  if (!names.length) {
    return { error: `${testPath} has no tests. Write each test as TEST(name) { ... } and #include "kodikos_test.h".` };
  }
  if (/\b(int|void)\s+main\s*\(/.test(textFiles[testPath])) {
    return { error: `${testPath} defines main(); the test runner provides it. Remove main() from the test file.` };
  }
  const bundled = bundleProject({ language, files: textFiles, entry: testPath });
  if (bundled.error) return bundled;
  // The header may not have been included by the test file; make sure it is.
  const prelude = bundled.code.includes('KODIKOS_TEST_H') ? '' : `${C_TEST_HEADER}\n`;
  const calls = names.map((name) => `  kt_run(${JSON.stringify(name)}, kt_test_${name});`).join('\n');
  const runner = C_RUNNER
    .replace('__KT_FILE__', JSON.stringify(testPath))
    .replace('__KT_CALLS__', calls);
  return { code: `${prelude}${bundled.code}\n#line 1 "kodikos-test-runner"\n${runner}`, tests: names };
};

// ---------- parsing ----------

const parseRun = (body = {}, { file = null } = {}) => {
  const stdout = `${body.output || ''}`;
  const stderr = `${body.error || ''}`;
  const tests = [];
  const otherLines = [];

  stdout.split('\n').forEach((line) => {
    const index = line.indexOf(MARKER);
    if (index === -1) {
      otherLines.push(line);
      return;
    }
    if (index > 0) otherLines.push(line.slice(0, index));
    try {
      const result = JSON.parse(line.slice(index + MARKER.length));
      tests.push({
        file: typeof result.file === 'string' ? result.file : file,
        name: `${result.name || 'test'}`.slice(0, 200),
        status: ['pass', 'fail', 'error', 'skip'].includes(result.status) ? result.status : 'error',
        message: clip(result.message, MAX_MESSAGE),
        output: clip(result.output, MAX_MESSAGE),
        ms: Math.max(0, Number(result.ms) || 0),
      });
    } catch {
      otherLines.push(line);
    }
  });

  return { tests, output: otherLines.join('\n').trim(), stderr: stderr.trim() };
};

// Counts and a flat shape the room UI and the AI prompt both use.
const summarize = (tests) => ({
  total: tests.length,
  passed: tests.filter((test) => test.status === 'pass').length,
  failed: tests.filter((test) => test.status === 'fail' || test.status === 'error').length,
  skipped: tests.filter((test) => test.status === 'skip').length,
});

// ---------- run ----------

// options: { language, files, entry, execute? } → result object (never throws).
// result: { ok, language, tests[], total, passed, failed, skipped, durationMs,
//           output, error, files[] }
const runTests = async (options = {}) => {
  const language = options.language;
  const execute = options.execute || executeCode;
  const files = options.files && typeof options.files === 'object' && !Array.isArray(options.files) ? options.files : {};
  const started = Date.now();
  const finish = (fields) => {
    const tests = fields.tests || [];
    return {
      ok: !fields.error,
      language,
      tests,
      ...summarize(tests),
      durationMs: Date.now() - started,
      output: clip(fields.output || '', MAX_OUTPUT),
      error: clip(fields.error || '', MAX_OUTPUT),
      files: fields.files || [],
    };
  };

  if (!['python', 'c', 'cpp'].includes(language)) {
    return finish({ error: `Tests for ${language || 'this room'} run in the browser, not on the server.` });
  }

  const testPaths = findTestFiles(language, files).slice(0, MAX_TEST_FILES);
  if (!testPaths.length) {
    const example = language === 'python' ? 'tests/test_main.py' : `tests/test_main.${language === 'c' ? 'c' : 'cpp'}`;
    return finish({ error: `No test files found. Add a file such as ${example}.` });
  }

  const programs = language === 'python'
    ? [{ file: null, ...buildPythonProgram(files, testPaths) }]
    : testPaths.map((path) => ({ file: path, ...buildCProgram(language, files, path) }));

  const runs = await Promise.all(programs.map(async (program) => {
    if (program.error) return { file: program.file, error: program.error, tests: [] };
    const { status, body } = await execute({ language, code: program.code });
    if (status !== 200) {
      return { file: program.file, error: body?.message || 'The execution service failed to run the tests.', tests: [] };
    }
    const parsed = parseRun(body, { file: program.file });
    // A C/C++ program that crashed part way (no fork() in the sandbox) did
    // not report the tests after the crash; list them as errors.
    const reported = new Set(parsed.tests.map((test) => test.name));
    const missing = parsed.tests.length ? (program.tests || []).filter((name) => !reported.has(name)) : [];
    missing.forEach((name, index) => parsed.tests.push({
      file: program.file,
      name,
      status: 'error',
      message: index === 0
        ? clip(`The test program stopped during this test.\n${parsed.stderr || `status: ${body.status}`}`, MAX_MESSAGE)
        : 'Did not run: the test program stopped before reaching this test.',
      output: '',
      ms: 0,
    }));
    // Nothing reported: the program did not compile or crashed while loading.
    const crashed = !parsed.tests.length && (parsed.stderr || body.status !== 'success');
    return {
      file: program.file,
      tests: parsed.tests,
      output: parsed.output,
      error: crashed ? (parsed.stderr || parsed.output || `The test program ended with status "${body.status}".`) : '',
      stderr: parsed.stderr,
    };
  }));

  const tests = runs.flatMap((run) => run.tests);
  const errors = runs.filter((run) => run.error).map((run) => (run.file ? `${run.file}:\n${run.error}` : run.error));
  const output = runs
    .map((run) => [run.output, !run.error && run.tests.length ? run.stderr : ''].filter(Boolean).join('\n'))
    .filter(Boolean)
    .join('\n');

  // A file that failed to build still shows up as one failing entry, so the
  // counts and "Fix with AI" see it.
  runs.forEach((run) => {
    if (run.error && !run.tests.length) {
      tests.push({
        file: run.file,
        name: run.file ? `(building ${run.file})` : '(running tests)',
        status: 'error',
        message: clip(run.error, MAX_MESSAGE),
        output: '',
        ms: 0,
      });
    }
  });

  return finish({ tests, output, error: tests.length ? '' : errors.join('\n\n'), files: testPaths });
};

module.exports = {
  C_TEST_HEADER,
  MARKER,
  buildCProgram,
  buildPythonProgram,
  findCTests,
  findTestFiles,
  isTestFile,
  parseRun,
  runTests,
  summarize,
};
