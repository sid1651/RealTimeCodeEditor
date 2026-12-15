// Turns a multi-file Python, C or C++ project into one program, so it runs on
// an execution service that takes a single source file.
//
//   Python: a small launcher carries every file, writes them to a temporary
//           folder and runs the entry file as __main__, so imports and
//           relative file reads work. If the sandbox cannot write files, the
//           modules are imported from memory instead.
//   C/C++:  one translation unit: the entry file plus the other source files,
//           with project headers ("..." includes) inlined once. #line markers
//           keep compiler errors pointing at the right file and line.

const PYTHON_FILE = /\.py$/i;
const C_SOURCE = /\.c$/i;
const CPP_SOURCE = /\.(cpp|cc|cxx|c\+\+)$/i;
const HEADER = /\.(h|hh|hpp|hxx|h\+\+|inl|ipp|tpp)$/i;
const DEFINES_MAIN = /\b(int|void)\s+main\s*\(/;

const DEFAULT_ENTRY = { python: 'main.py', c: 'main.c', cpp: 'main.cpp' };

const isFolderKey = (key) => key.endsWith('/');
const isText = (value) => typeof value === 'string' && !value.startsWith('data:');

const textFiles = (files = {}) => Object.fromEntries(
  Object.entries(files).filter(([path, value]) => !isFolderKey(path) && isText(value))
);

const isRunnable = (language, path) => {
  if (language === 'python') return PYTHON_FILE.test(path);
  if (language === 'c') return C_SOURCE.test(path);
  if (language === 'cpp') return CPP_SOURCE.test(path) || C_SOURCE.test(path);
  return false;
};

// The entry the user picked, else main.<ext>, else the only file with main().
const resolveEntry = (language, files, requested) => {
  if (requested && typeof files[requested] === 'string' && isRunnable(language, requested)) return requested;
  const fallback = DEFAULT_ENTRY[language];
  if (typeof files[fallback] === 'string') return fallback;
  const nested = Object.keys(files).find((path) => path.endsWith(`/${fallback}`));
  if (nested) return nested;
  const runnable = Object.keys(files).filter((path) => isRunnable(language, path));
  if (language === 'python') return runnable[0] || null;
  return runnable.find((path) => DEFINES_MAIN.test(files[path])) || runnable[0] || null;
};

// ---------- Python ----------

const PYTHON_LAUNCHER = `
import base64 as _kb, json as _kj, os as _ko, sys as _ks, traceback as _kt

_KODIKOS_FILES = _kj.loads(_kb.b64decode("__FILES__").decode("utf-8"))
_KODIKOS_ENTRY = __ENTRY__


def _kodikos_report(error, root):
    lines = []
    for frame in _kt.extract_tb(error.__traceback__):
        name = frame.filename
        if root and _ko.path.isabs(name):
            real = _ko.path.realpath(name)
            base = _ko.path.realpath(root)
            if real.startswith(base + _ko.sep):
                name = _ko.path.relpath(real, base).replace(_ko.sep, "/")
        if name.startswith("./"):
            name = name[2:]
        if name in _KODIKOS_FILES:
            lines.append('  File "%s", line %s, in %s\\n' % (name, frame.lineno, frame.name))
            if frame.line:
                lines.append("    %s\\n" % frame.line.strip())
    _ks.stderr.write("Traceback (most recent call last):\\n" + "".join(lines))
    _ks.stderr.write("".join(_kt.format_exception_only(type(error), error)))
    _ks.exit(1)


def _kodikos_from_disk():
    import runpy, tempfile
    root = tempfile.mkdtemp(prefix="kodikos-")
    for path, content in _KODIKOS_FILES.items():
        full = _ko.path.join(root, *path.split("/"))
        _ko.makedirs(_ko.path.dirname(full), exist_ok=True)
        with open(full, "w", encoding="utf-8") as handle:
            handle.write(content)
    _ko.chdir(root)
    # Like "python <entry>" run from the project folder: the entry's folder
    # comes first on the import path, then the project root.
    entry_dir = _ko.path.dirname(_KODIKOS_ENTRY)
    _ks.path[:] = [p for p in _ks.path if p not in ("", ".")]
    _ks.path.insert(0, ".")
    if entry_dir:
        _ks.path.insert(0, entry_dir)
    _ks.argv = [_KODIKOS_ENTRY]
    return root, lambda: runpy.run_path(_KODIKOS_ENTRY, run_name="__main__")


def _kodikos_from_memory():
    import importlib.abc, importlib.util
    entry_dir = _ko.path.dirname(_KODIKOS_ENTRY)
    bases = [entry_dir, ""] if entry_dir else [""]

    class Finder(importlib.abc.MetaPathFinder, importlib.abc.Loader):
        def find_spec(self, name, path=None, target=None):
            rel = name.replace(".", "/")
            for base in bases:
                prefix = base + "/" if base else ""
                for candidate, package in ((prefix + rel + ".py", False), (prefix + rel + "/__init__.py", True)):
                    if candidate in _KODIKOS_FILES:
                        spec = importlib.util.spec_from_loader(name, self, origin=candidate, is_package=package)
                        spec.has_location = True
                        return spec
            return None

        def create_module(self, spec):
            return None

        def exec_module(self, module):
            path = module.__spec__.origin
            module.__file__ = path
            exec(compile(_KODIKOS_FILES[path], path, "exec"), module.__dict__)

    _ks.meta_path.insert(0, Finder())
    _ks.argv = [_KODIKOS_ENTRY]

    def run():
        scope = {"__name__": "__main__", "__file__": _KODIKOS_ENTRY, "__builtins__": __builtins__}
        exec(compile(_KODIKOS_FILES[_KODIKOS_ENTRY], _KODIKOS_ENTRY, "exec"), scope)

    return None, run


try:
    _kodikos_root, _kodikos_main = _kodikos_from_disk()
except OSError:
    _kodikos_root, _kodikos_main = _kodikos_from_memory()

try:
    _kodikos_main()
except SystemExit:
    raise
except BaseException as _kodikos_error:
    _ks.stdout.flush()
    _kodikos_report(_kodikos_error, _kodikos_root)
`;

const bundlePython = (files, entry) => {
  const payload = Buffer.from(JSON.stringify(files), 'utf8').toString('base64');
  return PYTHON_LAUNCHER
    .replace('__FILES__', payload)
    .replace('__ENTRY__', JSON.stringify(entry))
    .trimStart();
};

// ---------- C / C++ ----------

const normalize = (path) => {
  const out = [];
  path.split('/').forEach((part) => {
    if (!part || part === '.') return;
    if (part === '..') out.pop();
    else out.push(part);
  });
  return out.join('/');
};

const dirOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

const resolveInclude = (files, name, fromPath) => {
  const candidates = [
    normalize(`${dirOf(fromPath)}/${name}`),
    normalize(name),
    normalize(`include/${name}`),
    normalize(`src/${name}`),
  ];
  return candidates.find((candidate) => typeof files[candidate] === 'string') || null;
};

const bundleC = (language, files, entry) => {
  const isSource = (path) => (language === 'c' ? C_SOURCE.test(path) : CPP_SOURCE.test(path) || C_SOURCE.test(path));
  // Other source files are compiled in, except ones with their own main()
  // (another program in the same project, tests, examples).
  const sources = [
    entry,
    ...Object.keys(files)
      .filter((path) => path !== entry && isSource(path) && !DEFINES_MAIN.test(files[path]))
      .sort(),
  ];

  const included = new Set();
  const out = [];

  const expand = (path) => {
    out.push(`#line 1 "${path}"`);
    files[path].split('\n').forEach((line, index) => {
      if (/^\s*#\s*pragma\s+once\b/.test(line)) {
        out.push('');
        return;
      }
      const match = line.match(/^\s*#\s*include\s*"([^"]+)"/);
      const target = match ? resolveInclude(files, match[1], path) : null;
      if (!target) {
        out.push(line);
        return;
      }
      // Every unit is in one file: a header seen once is already declared.
      if (!included.has(target)) {
        included.add(target);
        expand(target);
      }
      out.push(`#line ${index + 2} "${path}"`);
    });
  };

  sources.forEach((path) => {
    included.add(path);
    expand(path);
  });
  return `${out.join('\n')}\n`;
};

// ---------- entry point ----------

// Returns { code, entry } for the execution service, or { error }.
const bundleProject = ({ language, files, entry }) => {
  const project = textFiles(files);
  const chosen = resolveEntry(language, project, entry);
  if (!chosen) {
    const kind = language === 'python' ? 'a .py file' : `a ${language === 'c' ? '.c' : '.cpp'} file with main()`;
    return { error: `This project has no file to run. Add ${kind}.` };
  }
  if (!project[chosen].trim()) {
    return { error: `${chosen} is empty.` };
  }
  if (language === 'python') {
    return { code: bundlePython(project, chosen), entry: chosen };
  }
  if (language === 'c' || language === 'cpp') {
    return { code: bundleC(language, project, chosen), entry: chosen };
  }
  return { error: `Multi-file projects are not supported for ${language}.` };
};

module.exports = {
  DEFAULT_ENTRY,
  HEADER,
  bundleProject,
  isRunnable,
  resolveEntry,
};
