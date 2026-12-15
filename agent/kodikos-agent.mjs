#!/usr/bin/env node
// Kódikos agent helper.
//
// Lets people in your Kódikos rooms hand tasks to Claude Code or Codex on this
// computer, running on your own Claude / ChatGPT sign-in. The helper starts the
// official CLIs (claude, codex) with the Kódikos MCP connector, so they read and
// edit the room live, and streams their progress back to the room.
//
//   node kodikos-agent.mjs                 connect (first run pairs this computer)
//   node kodikos-agent.mjs --server URL    use another Kódikos server
//   node kodikos-agent.mjs --logout        forget this computer's connection
//   node kodikos-agent.mjs --no-open       print the pairing link without opening a browser
//
// Needs Node 18+. No other dependencies.

import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir, hostname, platform } from 'node:os';
import { join } from 'node:path';

const DEFAULT_SERVER = '__KODIKOS_SERVER__';
const VERSION = '1.0.0';
const HOME = process.env.KODIKOS_HOME || join(homedir(), '.kodikos');
const WORKDIR = join(HOME, 'work');
const CONFIG = join(HOME, 'agent.json');
const LABEL = { claude: 'Claude Code', codex: 'Codex' };
const IS_WIN = platform() === 'win32';

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? null : args[index + 1] || '';
};
const server = (flag('--server') || process.env.KODIKOS_SERVER || (DEFAULT_SERVER.startsWith('http') ? DEFAULT_SERVER : 'http://localhost:5001')).replace(/\/+$/, '');

const dim = (text) => `\x1b[2m${text}\x1b[0m`;
const bold = (text) => `\x1b[1m${text}\x1b[0m`;
const say = (...parts) => console.log(dim(new Date().toLocaleTimeString()), ...parts);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

mkdirSync(WORKDIR, { recursive: true });

const readConfig = () => {
  try { return JSON.parse(readFileSync(CONFIG, 'utf8')); } catch { return {}; }
};
const writeConfig = (config) => {
  writeFileSync(CONFIG, JSON.stringify(config, null, 2));
  try { chmodSync(CONFIG, 0o600); } catch { /* Windows */ }
};

if (args.includes('--logout')) {
  const config = readConfig();
  delete config[server];
  writeConfig(config);
  console.log(`Forgot the connection to ${server}.`);
  process.exit(0);
}

// ---------- HTTP ----------
let token = readConfig()[server]?.token || null;
let agentId = readConfig()[server]?.agentId || null;

const api = async (path, { method = 'GET', body, timeoutMs = 40000 } = {}) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${server}/api/agents${path}`, {
      method,
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.message || `HTTP ${response.status}`);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
};

// ---------- Local CLIs ----------
const run = (command, commandArgs) => {
  const result = spawnSync(command, commandArgs, { encoding: 'utf8', timeout: 20000, shell: IS_WIN });
  return { ok: result.status === 0, out: `${result.stdout || ''}${result.stderr || ''}`.trim() };
};

const detect = () => {
  const tools = {};

  const claudeVersion = run('claude', ['--version']);
  if (claudeVersion.ok) {
    const status = run('claude', ['auth', 'status']);
    let info = {};
    try { info = JSON.parse(status.out.slice(status.out.indexOf('{'))); } catch { /* older CLI */ }
    tools.claude = {
      installed: true,
      version: claudeVersion.out.split(/\s/)[0],
      loggedIn: info.loggedIn === true,
      account: info.email || info.account?.email || null,
      plan: info.subscriptionType || info.authMethod || null,
    };
  } else {
    tools.claude = { installed: false };
  }

  const codexVersion = run('codex', ['--version']);
  if (codexVersion.ok) {
    const status = run('codex', ['login', 'status']);
    tools.codex = {
      installed: true,
      version: codexVersion.out.split(/\s/).pop(),
      loggedIn: status.ok && /logged in/i.test(status.out),
      plan: status.ok ? status.out.replace(/^logged in using\s*/i, '').split('\n')[0] : null,
    };
  } else {
    tools.codex = { installed: false };
  }

  Object.entries(tools).forEach(([tool, info]) => { if (signingIn.has(tool)) info.signingIn = true; });
  return tools;
};

const describeTools = (tools) => Object.entries(tools).map(([tool, info]) => {
  if (!info.installed) return `${LABEL[tool]}: not installed`;
  if (!info.loggedIn) return `${LABEL[tool]}: not signed in`;
  return `${LABEL[tool]}: ready${info.account ? ` (${info.account})` : ''}`;
}).join(' · ');

// ---------- Pairing ----------
const openInBrowser = (url) => {
  const command = platform() === 'darwin' ? 'open' : IS_WIN ? 'start' : 'xdg-open';
  try { spawn(command, [url], { stdio: 'ignore', detached: true, shell: IS_WIN }).unref(); } catch { /* print only */ }
};

const pair = async () => {
  const link = await api('/link/start', { method: 'POST', body: { hostname: hostname(), platform: platform() } });
  console.log(`\n  Connect this computer to Kódikos\n\n  1. Open ${bold(link.verifyUrl)}\n  2. Check the code is ${bold(link.userCode)} and click Connect.\n`);
  if (!args.includes('--no-open')) openInBrowser(link.verifyUrl);
  const deadline = Date.now() + link.expiresIn * 1000;
  while (Date.now() < deadline) {
    await sleep(link.interval * 1000);
    const result = await api('/link/poll', { method: 'POST', body: { deviceCode: link.deviceCode } }).catch((error) => error.data || {});
    if (result.status === 'approved') {
      token = result.token;
      writeConfig({ ...readConfig(), [server]: { token, agentId: null } });
      say(`Connected as ${bold(result.userName)}.`);
      return;
    }
    if (result.status === 'denied') throw new Error('The connection was declined in the browser.');
    if (result.status === 'expired') break;
  }
  throw new Error('The code expired. Run the helper again.');
};

// ---------- Talking to the server ----------
const signingIn = new Set();
let currentTaskId = null; // the task running now, so a restarted server keeps it

const hello = async () => {
  const tools = detect();
  const result = await api('/agent/hello', { method: 'POST', body: { agentId, hostname: hostname(), platform: platform(), version: VERSION, tools, runningTaskId: currentTaskId } });
  agentId = result.agentId;
  writeConfig({ ...readConfig(), [server]: { token, agentId } });
  say(`Online as ${bold(hostname())} for ${result.ownerName}. ${describeTools(tools)}`);
  say(dim(`Leave this running. Tasks from your Kódikos rooms will appear here. Agents page: ${result.appUrl}/connect`));
  return result;
};

const pushStatus = async () => {
  const tools = detect();
  await api('/agent/status', { method: 'POST', body: { agentId, tools } }).catch(() => {});
  return tools;
};

// The server restarted and forgot this computer: say hello again (once at a time).
let helloAgain = null;
const rehello = () => {
  if (!helloAgain) helloAgain = hello().catch(() => {}).finally(() => { helloAgain = null; });
  return helloAgain;
};

// ---------- Running a task ----------
const instructions = (task) => [
  `You are an AI coding agent working inside the Kódikos room "${task.roomTitle}" (roomId: ${task.roomId}, type: ${task.roomLanguage}).`,
  `${task.requestedBy} asked you for this, in the room's agent panel. Other people may be editing the same room live while you work.`,
  'Use only the kodikos MCP tools, always on this roomId. You have no local files: everything lives in the room.',
  'Work like this: read the files you need; save_checkpoint before large changes; make focused edits with edit_file, re-reading a file right before you change it; then verify with get_preview_logs (waitMs 4000) in React and web rooms, or run_code in Python/C/C++ rooms, and fix any errors.',
  'Finish with a short plain-text summary of what you changed, for the people in the room.',
].join('\n');

const runTask = async (task) => {
  const label = LABEL[task.tool];
  say(`${bold(label)} ← "${task.prompt.slice(0, 80)}" from ${task.requestedBy} in ${task.roomTitle}`);

  currentTaskId = task.taskId;
  let buffer = [];
  let cancelled = false;
  let child = null;
  let sessionId = null;
  let sentSessionId = null;
  let lastPost = 0;
  let inFlight = false;
  const queue = (event) => { buffer.push(event); };
  // Sends new steps every 800 ms, and a heartbeat every 15 s so the room
  // knows this computer is still working. Steps that fail to send (the server
  // is restarting, the network dropped) stay queued for the next try.
  const flush = async (extra = {}) => {
    if (inFlight) return;
    const due = buffer.length || extra.done || (sessionId && sessionId !== sentSessionId) || Date.now() - lastPost > 15000;
    if (!due) return;
    inFlight = true;
    const events = buffer;
    buffer = [];
    try {
      const reply = await api(`/agent/tasks/${task.taskId}/events`, { method: 'POST', body: { events, sessionId, ...extra } });
      lastPost = Date.now();
      sentSessionId = sessionId;
      if (reply.rehello) rehello();
      if (reply.cancel && !cancelled && child) {
        cancelled = true;
        say(`Stopping ${label} (cancelled in the room).`);
        child.kill('SIGINT');
        setTimeout(() => child && child.kill('SIGTERM'), 3000);
      }
    } catch (error) {
      buffer = events.concat(buffer); // keep them for the next flush
      if (extra.done) throw error;
    } finally {
      inFlight = false;
    }
  };
  // The result must reach the room: keep trying while the server is down.
  const report = async (extra) => {
    const deadline = Date.now() + 15 * 60 * 1000;
    for (let attempt = 0; ; attempt += 1) {
      while (inFlight) await sleep(200);
      try {
        await flush(extra);
        return;
      } catch (error) {
        if (error.status === 401 || error.status === 404 || Date.now() > deadline) throw error;
        if (attempt === 0) say(dim(`Can't reach ${server} to report the result. Retrying until it is back…`));
        await sleep(Math.min(30000, 2000 * 2 ** Math.min(attempt, 4)));
      }
    }
  };
  const flusher = setInterval(() => { flush(); }, 800);

  const mcpUrl = `${server}/mcp`;
  let command;
  let commandArgs;
  const env = { ...process.env, KODIKOS_TOKEN: token };
  const prompt = `${instructions(task)}\n\nTask:\n${task.prompt}`;

  if (task.tool === 'claude') {
    const mcpConfig = join(HOME, 'claude-mcp.json');
    writeFileSync(mcpConfig, JSON.stringify({
      mcpServers: { kodikos: { type: 'http', url: mcpUrl, headers: { Authorization: `Bearer ${token}`, 'X-Kodikos-Agent': label } } },
    }));
    try { chmodSync(mcpConfig, 0o600); } catch { /* Windows */ }
    command = 'claude';
    commandArgs = ['-p', task.sessionId ? task.prompt : prompt, '--mcp-config', mcpConfig, '--strict-mcp-config',
      '--allowedTools', 'mcp__kodikos', '--disallowedTools', 'Bash,Edit,Write,NotebookEdit',
      '--output-format', 'stream-json', '--verbose'];
    if (task.sessionId) commandArgs.push('--resume', task.sessionId, '--append-system-prompt', instructions(task));
  } else {
    command = 'codex';
    commandArgs = ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--json',
      '-c', `mcp_servers.kodikos.url="${mcpUrl}"`,
      '-c', 'mcp_servers.kodikos.bearer_token_env_var="KODIKOS_TOKEN"',
      '-c', `mcp_servers.kodikos.http_headers={"X-Kodikos-Agent"="${label}"}`,
      '-c', 'mcp_servers.kodikos.default_tools_approval_mode="approve"',
      prompt];
  }

  queue({ type: 'status', text: `${label} started on ${hostname()}` });
  let summary = '';
  let failure = '';
  let stderr = '';

  const exitCode = await new Promise((resolve) => {
    child = spawn(command, commandArgs, { cwd: WORKDIR, env, stdio: ['ignore', 'pipe', 'pipe'], shell: IS_WIN });
    let pending = '';
    child.stdout.on('data', (chunk) => {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop();
      lines.forEach((line) => {
        let event;
        try { event = JSON.parse(line); } catch { return; }
        if (task.tool === 'claude') {
          if (event.type === 'system' && event.session_id) sessionId = event.session_id;
          if (event.type === 'assistant') {
            (event.message?.content || []).forEach((part) => {
              if (part.type === 'text' && part.text.trim()) queue({ type: 'text', text: part.text });
              if (part.type === 'tool_use') queue({ type: 'tool', tool: part.name.replace(/^mcp__kodikos__/, ''), text: part.input?.path || part.input?.message || part.input?.query || '' });
            });
          }
          if (event.type === 'result') {
            summary = event.result || summary;
            if (event.is_error) failure = event.result || 'Claude Code stopped with an error.';
          }
        } else {
          const item = event.item || {};
          if (event.type === 'item.completed' && item.type === 'agent_message' && item.text) {
            summary = item.text;
            queue({ type: 'text', text: item.text });
          }
          if (event.type === 'item.started' && item.type === 'mcp_tool_call') {
            queue({ type: 'tool', tool: item.tool, text: item.arguments?.path || item.arguments?.message || item.arguments?.query || '' });
          }
          if (event.type === 'turn.failed' || event.type === 'error') failure = event.error?.message || event.message || 'Codex stopped with an error.';
        }
      });
    });
    child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-4000); });
    child.on('error', (error) => { failure = error.message; resolve(1); });
    child.on('close', (code) => resolve(code));
  });
  child = null;
  clearInterval(flusher);

  // A resumed Claude Code conversation that no longer exists: start fresh once.
  if (task.tool === 'claude' && task.sessionId && exitCode !== 0 && !cancelled && /session|resume|conversation/i.test(`${failure} ${stderr}`)) {
    say(dim('Previous conversation not found; starting a new one.'));
    return runTask({ ...task, sessionId: null });
  }

  if (!failure && exitCode !== 0 && !cancelled) {
    failure = stderr.trim().split('\n').filter((line) => !/rmcp|AuthRequired|^\s*$/.test(line)).slice(-3).join('\n') || `${label} exited with code ${exitCode}.`;
  }
  const done = cancelled ? 'cancelled' : failure ? 'failed' : 'done';
  await report({ done, summary, error: failure || undefined })
    .catch((error) => say(`Could not report the result to the room: ${error.message}`));
  currentTaskId = null;
  say(`${bold(label)} ${done === 'done' ? 'finished' : done}${failure ? `: ${failure.split('\n')[0]}` : ''}`);
  return done;
};

// ---------- Commands from the Agents page ----------
const signIn = (tool) => {
  if (signingIn.has(tool)) return;
  signingIn.add(tool);
  say(`Signing in to ${LABEL[tool]}… finish in the browser window that opens.`);
  const child = spawn(tool, tool === 'claude' ? ['auth', 'login'] : ['login'], { stdio: 'inherit', shell: IS_WIN });
  pushStatus();
  child.on('close', () => {
    signingIn.delete(tool);
    pushStatus().then((tools) => say(describeTools(tools)));
  });
  child.on('error', () => { signingIn.delete(tool); pushStatus(); });
};

const signOut = (tool) => {
  run(tool, tool === 'claude' ? ['auth', 'logout'] : ['logout']);
  pushStatus().then((tools) => say(describeTools(tools)));
};

// ---------- Main loop ----------
const main = async () => {
  console.log(bold(`Kódikos agent ${VERSION}`), dim(server));
  if (!token) await pair();
  await hello();

  let failures = 0;
  for (;;) {
    try {
      const { command } = await api(`/agent/next?agentId=${encodeURIComponent(agentId)}`, { timeoutMs: 40000 });
      failures = 0;
      if (!command) continue;
      if (command.type === 'task') await runTask(command.task).catch((error) => say(`Task failed: ${error.message}`)).finally(() => { currentTaskId = null; });
      if (command.type === 'refresh') pushStatus().then((tools) => say(describeTools(tools)));
      if (command.type === 'signin') signIn(command.tool);
      if (command.type === 'signout') signOut(command.tool);
      if (command.type === 'disconnect') {
        const config = readConfig();
        delete config[server];
        writeConfig(config);
        say('This computer was disconnected from the Agents page. Bye.');
        process.exit(0);
      }
    } catch (error) {
      if (error.status === 401) {
        say('This computer was disconnected. Pairing again…');
        token = null;
        await pair();
        await hello();
        continue;
      }
      if (error.data?.rehello || error.status === 404) {
        await rehello();
        continue;
      }
      failures += 1;
      const wait = Math.min(30000, 1000 * 2 ** Math.min(failures, 5));
      say(dim(`Can't reach ${server} (${error.message}). Retrying in ${Math.round(wait / 1000)}s…`));
      await sleep(wait);
      if (failures > 2) await rehello();
    }
  }
};

process.on('SIGINT', () => { console.log('\nStopped. Tasks will wait until you start the helper again.'); process.exit(0); });

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exit(1);
});

