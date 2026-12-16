'use strict';

// `kodikos add <code>`: downloads a Kodikos Community component and writes its
// files into the current project. No dependencies; Node 18+ (global fetch).
const fs = require('fs');
const path = require('path');
const pkg = require('../package.json');

const DEFAULT_API = 'https://kodikos.onrender.com';
const SEGMENT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const HELP = `kodikos ${pkg.version}: add Kodikos Community components to your project

Usage
  npx kodikos add <code> [more codes] [options]
  npx kodikos info <code>

A code is the component's name and author, as shown on its Kodikos page,
e.g. dashboard/siddhu. A component page link or room id works too.

Options
  -d, --dir <path>   Folder to write into (default: kodikos/<name>)
  -o, --overwrite    Replace files that already exist
      --dry-run      List the files without writing them
      --api <url>    Kodikos server (default: ${DEFAULT_API}, or KODIKOS_API_URL)
  -h, --help         Show this help
  -v, --version      Show the version
`;

class CliError extends Error {}

// "dashboard/siddhu" | "https://…/community/components/<roomId>" | "<roomId>" -> API path
const resolveCode = (input) => {
  const raw = `${input || ''}`.trim();
  if (!raw) throw new CliError('Give a component code, e.g. npx kodikos add dashboard/siddhu');

  const fromUrl = raw.match(/\/community\/components\/([A-Za-z0-9-]+)\/?(?:[?#].*)?$/);
  if (fromUrl) return `components/${encodeURIComponent(fromUrl[1])}`;

  const value = raw.toLowerCase().replace(/^@?kodikos\//, '').replace(/^\/+|\/+$/g, '');
  const parts = value.split('/');
  if (parts.length === 2 && parts.every((part) => SEGMENT.test(part))) {
    return `components/${parts.map(encodeURIComponent).join('/')}`;
  }
  if (parts.length === 1 && /^[A-Za-z0-9-]{6,64}$/.test(raw)) {
    return `components/${encodeURIComponent(raw)}`;
  }
  throw new CliError(`"${raw}" is not a component code. Codes look like name/author, e.g. dashboard/siddhu.`);
};

const parseArgs = (argv) => {
  const options = { codes: [], dir: null, overwrite: false, dryRun: false, api: null, help: false, version: false };
  let command = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const takeValue = () => {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('-')) throw new CliError(`${arg} needs a value.`);
      i += 1;
      return value;
    };
    if (arg === '-h' || arg === '--help') options.help = true;
    else if (arg === '-v' || arg === '--version') options.version = true;
    else if (arg === '-o' || arg === '--overwrite') options.overwrite = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '-d' || arg === '--dir') options.dir = takeValue();
    else if (arg.startsWith('--dir=')) options.dir = arg.slice(6);
    else if (arg === '--api') options.api = takeValue();
    else if (arg.startsWith('--api=')) options.api = arg.slice(6);
    else if (arg.startsWith('-')) throw new CliError(`Unknown option ${arg}. Run npx kodikos --help.`);
    else if (!command) command = arg;
    else options.codes.push(arg);
  }
  return { command, options };
};

const fetchComponent = async (apiBase, input, fetchImpl) => {
  const url = `${apiBase.replace(/\/+$/, '')}/api/registry/${resolveCode(input)}`;
  let response;
  try {
    response = await fetchImpl(url, { headers: { accept: 'application/json', 'user-agent': `kodikos-cli/${pkg.version}` } });
  } catch (error) {
    throw new CliError(`Could not reach ${apiBase}: ${error.message}`);
  }
  let body = null;
  try {
    body = await response.json();
  } catch (error) {
    body = null;
  }
  if (response.status === 404) throw new CliError(`No published component "${input}" on Kodikos.`);
  if (!response.ok || !body?.component) {
    throw new CliError(body?.message || `Kodikos answered ${response.status} for "${input}".`);
  }
  return body.component;
};

// Resolves a file path inside `root`, refusing anything that would leave it.
const safeTarget = (root, filePath) => {
  const clean = `${filePath || ''}`.replace(/\\/g, '/');
  if (!clean || clean.startsWith('/') || /^[A-Za-z]:/.test(clean) || clean.split('/').includes('..')) return null;
  const target = path.resolve(root, clean);
  return target.startsWith(root + path.sep) ? target : null;
};

const writeComponent = (component, { cwd, dir, overwrite, dryRun, log }) => {
  const name = `${component.name || 'component'}`.replace(/[^a-z0-9-]/gi, '') || 'component';
  const root = path.resolve(cwd, dir || path.join('kodikos', name));
  const written = [];
  const skipped = [];
  (component.files || []).forEach((file) => {
    const target = safeTarget(root, file.path);
    if (!target || typeof file.content !== 'string') {
      skipped.push({ path: file.path, reason: 'unsafe path' });
      return;
    }
    const shown = path.relative(cwd, target) || target;
    if (fs.existsSync(target) && !overwrite) {
      skipped.push({ path: shown, reason: 'exists (use --overwrite)' });
      return;
    }
    if (!dryRun) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.content);
    }
    written.push(shown);
  });

  log(`\n${dryRun ? 'Would add' : 'Added'} ${component.title || name} (${component.code || name}) by ${component.author || 'a Kodikos creator'}`);
  written.forEach((file) => log(`  + ${file}`));
  skipped.forEach((file) => log(`  - ${file.path}: skipped, ${file.reason}`));
  if (!written.length && !skipped.length) log('  (this component has no files)');
  const deps = (component.dependencies || []).filter((dep) => /^(@[\w.-]+\/)?[\w.-]+(@[\w.^~<>=*-]+)?$/.test(dep));
  if (deps.length) log(`  Uses: ${deps.join(', ')}. Install them with: npm install ${deps.join(' ')}`);
  if (component.url) log(`  ${component.url}`);
  return { root, written, skipped };
};

const run = async (argv, {
  cwd = process.cwd(),
  env = process.env,
  fetchImpl = globalThis.fetch,
  log = (line) => console.log(line),
  error = (line) => console.error(line),
} = {}) => {
  try {
    const { command, options } = parseArgs(argv);
    if (options.version) { log(pkg.version); return 0; }
    if (options.help || !command || command === 'help') { log(HELP); return command || options.help ? 0 : 1; }
    if (typeof fetchImpl !== 'function') throw new CliError('kodikos needs Node 18 or newer.');
    const api = options.api || env.KODIKOS_API_URL || DEFAULT_API;

    if (command === 'info' || command === 'view') {
      if (options.codes.length !== 1) throw new CliError('Usage: npx kodikos info <code>');
      const component = await fetchComponent(api, options.codes[0], fetchImpl);
      log(`${component.title} (${component.code})`);
      if (component.summary) log(component.summary);
      log(`by ${component.author} · ${component.framework} · ${component.files.length} file(s)`);
      component.files.forEach((file) => log(`  ${file.path}`));
      if (component.dependencies?.length) log(`Uses: ${component.dependencies.join(', ')}`);
      if (component.url) log(component.url);
      return 0;
    }

    if (command === 'add' || command === 'install' || command === 'i') {
      if (!options.codes.length) throw new CliError('Usage: npx kodikos add <code>, e.g. npx kodikos add dashboard/siddhu');
      if (options.dir && options.codes.length > 1) throw new CliError('--dir works with one code at a time.');
      for (const code of options.codes) {
        // eslint-disable-next-line no-await-in-loop
        const component = await fetchComponent(api, code, fetchImpl);
        writeComponent(component, { cwd, dir: options.dir, overwrite: options.overwrite, dryRun: options.dryRun, log });
      }
      return 0;
    }

    throw new CliError(`Unknown command "${command}". Run npx kodikos --help.`);
  } catch (err) {
    if (err instanceof CliError) { error(`kodikos: ${err.message}`); return 1; }
    error(`kodikos: ${err.stack || err.message}`);
    return 1;
  }
};

module.exports = { run, resolveCode, parseArgs, safeTarget, writeComponent, DEFAULT_API };
