const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { bundleProject, resolveEntry } = require('../utils/bundleProject');

const has = (command) => spawnSync(command, ['--version'], { encoding: 'utf8' }).status === 0;

// Runs a bundled Python program the way the execution service does: one file.
const runPython = (code, input = '') => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodikos-py-'));
  const file = path.join(dir, 'main.py');
  fs.writeFileSync(file, code);
  return spawnSync('python3', [file], { input, encoding: 'utf8', cwd: dir });
};

const runCompiled = (compiler, code, extension, input = '') => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodikos-c-'));
  const source = path.join(dir, `main.${extension}`);
  const binary = path.join(dir, 'a.out');
  fs.writeFileSync(source, code);
  const build = spawnSync(compiler, [source, '-o', binary], { encoding: 'utf8' });
  if (build.status !== 0) return { build };
  return { build, run: spawnSync(binary, [], { input, encoding: 'utf8' }) };
};

test('resolveEntry prefers the chosen file, then main.<ext>, then the file with main()', () => {
  const files = { 'app.cpp': 'int main() {}', 'util.cpp': 'int add(int a, int b) { return a + b; }' };
  assert.equal(resolveEntry('cpp', files, 'util.cpp'), 'util.cpp');
  assert.equal(resolveEntry('cpp', files, 'missing.cpp'), 'app.cpp');
  assert.equal(resolveEntry('python', { 'main.py': '', 'a.py': '' }, null), 'main.py');
  assert.equal(resolveEntry('python', { 'src/main.py': '' }, null), 'src/main.py');
  assert.equal(resolveEntry('python', { 'notes.txt': '' }, null), null);
});

test('bundleProject explains a project with nothing to run', () => {
  assert.match(bundleProject({ language: 'python', files: { 'README.md': 'hi' } }).error, /no file to run/);
  assert.match(bundleProject({ language: 'cpp', files: { 'main.cpp': '  ' } }).error, /main.cpp is empty/);
});

test('python: imports modules and packages, reads data files, takes stdin', { skip: !has('python3') }, () => {
  const { code, entry } = bundleProject({
    language: 'python',
    entry: 'main.py',
    files: {
      'main.py': [
        'from utils import greet',
        'from shapes.circle import area',
        'name = input()',
        'print(greet(name))',
        'print(round(area(2), 2))',
        'print(open("data/numbers.txt").read().split())',
        'print(__name__)',
      ].join('\n'),
      'utils.py': 'def greet(name):\n    return f"Hello, {name}!"\n',
      'shapes/__init__.py': '',
      'shapes/circle.py': 'import math\n\ndef area(r):\n    return math.pi * r * r\n',
      'data/numbers.txt': '1 2 3',
      'img/logo.png': 'data:image/png;base64,AAAA',
      'empty/': '',
    },
  });
  assert.equal(entry, 'main.py');
  const result = runPython(code, 'Ada\n');
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, "Hello, Ada!\n12.57\n['1', '2', '3']\n__main__\n");
});

test('python: an entry in a sub-folder imports its neighbours', { skip: !has('python3') }, () => {
  const { code } = bundleProject({
    language: 'python',
    entry: 'src/app.py',
    files: {
      'src/app.py': 'import helpers\nprint(helpers.VALUE)\n',
      'src/helpers.py': 'VALUE = 42\n',
    },
  });
  const result = runPython(code);
  assert.equal(result.stdout, '42\n');
});

test('python: errors point at the project file and line, not the launcher', { skip: !has('python3') }, () => {
  const { code } = bundleProject({
    language: 'python',
    files: {
      'main.py': 'import calc\nprint("before")\ncalc.divide(1, 0)\n',
      'calc.py': 'def divide(a, b):\n    return a / b\n',
    },
  });
  const result = runPython(code);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, 'before\n');
  assert.match(result.stderr, /File "main.py", line 3, in <module>/);
  assert.match(result.stderr, /File "calc.py", line 2, in divide/);
  assert.match(result.stderr, /ZeroDivisionError: division by zero/);
  assert.doesNotMatch(result.stderr, /runpy|kodikos-|_kodikos/);
});

test('python: sys.exit codes pass through', { skip: !has('python3') }, () => {
  const { code } = bundleProject({ language: 'python', files: { 'main.py': 'import sys\nprint("bye")\nsys.exit(3)\n' } });
  const result = runPython(code);
  assert.equal(result.status, 3);
  assert.equal(result.stdout, 'bye\n');
});

const cppProject = {
  'main.cpp': [
    '#include <iostream>',
    '#include "math/vec.h"',
    '#include "greeter.hpp"',
    'int main() {',
    '  Vec v{3, 4};',
    '  std::string name;',
    '  std::getline(std::cin, name);',
    '  std::cout << greet(name) << " " << length(v) << std::endl;',
    '  return 0;',
    '}',
  ].join('\n'),
  'math/vec.h': '#pragma once\nstruct Vec { double x, y; };\ndouble length(const Vec& v);\n',
  'math/vec.cpp': '#include "vec.h"\n#include <cmath>\ndouble length(const Vec& v) { return std::sqrt(v.x * v.x + v.y * v.y); }\n',
  'greeter.hpp': '#ifndef GREETER_HPP\n#define GREETER_HPP\n#include <string>\n#include "math/vec.h"\nstd::string greet(const std::string& name);\n#endif\n',
  'greeter.cpp': '#include "greeter.hpp"\nstd::string greet(const std::string& name) { return "Hi " + name; }\n',
  'tools/other_program.cpp': '#include <cstdio>\nint main() { std::puts("not me"); }\n',
};

test('c++: compiles every source file with headers, skips other programs', { skip: !has('g++') }, () => {
  const { code, entry } = bundleProject({ language: 'cpp', files: cppProject });
  assert.equal(entry, 'main.cpp');
  assert.doesNotMatch(code, /not me/);
  const { build, run } = runCompiled('g++', code, 'cpp', 'Ada\n');
  assert.equal(build.status, 0, build.stderr);
  assert.equal(run.stdout, 'Hi Ada 5\n');
});

test('c++: picking another entry runs that program instead', { skip: !has('g++') }, () => {
  const { code } = bundleProject({ language: 'cpp', files: cppProject, entry: 'tools/other_program.cpp' });
  const { build, run } = runCompiled('g++', code, 'cpp');
  assert.equal(build.status, 0, build.stderr);
  assert.equal(run.stdout, 'not me\n');
});

test('c++: compiler errors name the real file and line', { skip: !has('g++') }, () => {
  const { code } = bundleProject({
    language: 'cpp',
    files: {
      'main.cpp': '#include "util.h"\nint main() {\n  return helper();\n}\n',
      'util.h': 'int helper();\n',
      'util.cpp': '#include "util.h"\nint helper() {\n  return undefined_name;\n}\n',
    },
  });
  const { build } = runCompiled('g++', code, 'cpp');
  assert.notEqual(build.status, 0);
  assert.match(build.stderr, /util\.cpp:3:\d+: error: .*undefined_name/);
});

test('c: links functions from other .c files', { skip: !has('gcc') }, () => {
  const { code } = bundleProject({
    language: 'c',
    files: {
      'main.c': '#include <stdio.h>\n#include "lib/sum.h"\nint main(void) { printf("%d\\n", sum(2, 3)); return 0; }\n',
      'lib/sum.h': '#ifndef SUM_H\n#define SUM_H\nint sum(int a, int b);\n#endif\n',
      'lib/sum.c': '#include "sum.h"\nint sum(int a, int b) { return a + b; }\n',
    },
  });
  const { build, run } = runCompiled('gcc', code, 'c');
  assert.equal(build.status, 0, build.stderr);
  assert.equal(run.stdout, '5\n');
});

test('python: modules load from memory when the sandbox cannot write files', { skip: !has('python3') }, () => {
  const { code } = bundleProject({
    language: 'python',
    files: { 'main.py': 'import pkg.mod\nprint(pkg.mod.X)\n', 'pkg/__init__.py': '', 'pkg/mod.py': 'X = "from memory"\n' },
  });
  const forced = code.replace('import runpy, tempfile', 'raise OSError("read-only")');
  const result = runPython(forced);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, 'from memory\n');
  execFileSync('true');
});
