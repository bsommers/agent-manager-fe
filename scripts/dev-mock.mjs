#!/usr/bin/env node
// `npm run dev:mock [-- --scenario <name> --seed <n>]` (D-08, D-09): the offline mock gateway plus a
// vite dev server pointed at it, in one command. Node built-ins and the repo's own binaries only.
//
// Safety: reserved ports and equal ports are refused before anything starts; both ports are proven
// free by a brief bind on 127.0.0.1 (nothing else is probed); each child runs in its own process
// group and only those two groups are ever signalled. No PID files, no tmux.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

export const DEFAULT_MOCK_PORT = 18190;
export const DEFAULT_VITE_PORT = 13100;
/** The user's running stack; never bound, probed or signalled. */
export const FORBIDDEN_PORTS = Object.freeze([8088, 8089, 3000, 18090, 13000]);
const HEALTH_TIMEOUT_MS = 60_000;
const STOP_GRACE_MS = 3_000;

export const HELP_TEXT = [
  'Usage: npm run dev:mock [-- --scenario <name>] [--seed <n>]',
  '',
  '  Starts the offline mock gateway, then vite with VITE_BACKEND_URL pointed at it.',
  '  --scenario <name>  forwarded to the mock (see server/src/mock/options.ts for the names)',
  '  --seed <n>         forwarded to the mock; the same seed replays the same session',
  '  --help             print this text',
  '',
  `  Ports: MOCK_PORT (default ${DEFAULT_MOCK_PORT}) and MOCK_VITE_PORT (default ${DEFAULT_VITE_PORT}).`,
  `  ${FORBIDDEN_PORTS.join(', ')} are reserved and refused; busy ports are refused.`,
  '  Ctrl-C stops both.',
].join('\n');

function parsePort(name, raw, fallback) {
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d{1,5}$/.test(raw)) throw new Error(`${name} must be an integer in 1024..65535`);
  const port = Number(raw);
  if (FORBIDDEN_PORTS.includes(port)) {
    throw new Error(`${name} ${port} is reserved for the running stack (${FORBIDDEN_PORTS.join(', ')}); pick another`);
  }
  if (port < 1024 || port > 65535) throw new Error(`${name} must be an integer in 1024..65535`);
  return port;
}

/**
 * Pure: argv and env in, a run or help result out; throws on anything else.
 * @param {readonly string[]} argv
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function parseLauncherArgs(argv, env) {
  const forward = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') return { kind: 'help', text: HELP_TEXT };
    const m = /^--(scenario|seed)(=.*)?$/s.exec(arg);
    if (!m) throw new Error('unknown option (accepted: --scenario, --seed, --help)');
    if (m[2] !== undefined) {
      forward.push(arg);
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) throw new Error(`--${m[1]} needs a value`);
    forward.push(arg, next);
    i += 1;
  }
  const mockPort = parsePort('MOCK_PORT', env.MOCK_PORT, DEFAULT_MOCK_PORT);
  const vitePort = parsePort('MOCK_VITE_PORT', env.MOCK_VITE_PORT, DEFAULT_VITE_PORT);
  if (mockPort === vitePort) throw new Error('MOCK_PORT and MOCK_VITE_PORT must differ');
  return { kind: 'run', mockPort, vitePort, forward };
}

/** Binds 127.0.0.1:port briefly; resolves true when the port is free. */
function portIsFree(port) {
  return new Promise((done) => {
    const srv = createServer();
    srv.once('error', () => done(false));
    srv.listen({ port, host: '127.0.0.1', exclusive: true }, () => srv.close(() => done(true)));
  });
}

function healthy(port) {
  return new Promise((done) => {
    const req = request({ host: '127.0.0.1', port, path: '/api/health', method: 'GET', timeout: 1000 }, (res) => {
      res.resume();
      done(res.statusCode === 200);
    });
    req.once('timeout', () => req.destroy());
    req.once('error', () => done(false));
    req.end();
  });
}

/** True while any process in the group is alive (signal 0 only checks). */
function groupAlive(pgid) {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
}

function signalGroup(pgid, signal) {
  try {
    process.kill(-pgid, signal);
  } catch {
    // already gone
  }
}

async function main() {
  let parsed;
  try {
    parsed = parseLauncherArgs(process.argv.slice(2), process.env);
  } catch (err) {
    process.stderr.write(`dev:mock: ${err.message}\n`);
    process.exit(2);
  }
  if (parsed.kind === 'help') {
    process.stdout.write(`${parsed.text}\n`);
    process.exit(0);
  }
  const { mockPort, vitePort, forward } = parsed;

  for (const [name, port] of [
    ['MOCK_PORT', mockPort],
    ['MOCK_VITE_PORT', vitePort],
  ]) {
    if (!(await portIsFree(port))) {
      process.stderr.write(`dev:mock: ${name} ${port} is already in use; stop that process or pick another port\n`);
      process.exit(1);
    }
  }

  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  /** @type {import('node:child_process').ChildProcess[]} */
  const groups = [];
  let stopping = false;

  const stopAll = async (code) => {
    if (stopping) return;
    stopping = true;
    const pgids = groups.map((c) => c.pid).filter((p) => typeof p === 'number');
    for (const pgid of pgids) signalGroup(pgid, 'SIGTERM');
    const deadline = Date.now() + STOP_GRACE_MS;
    while (Date.now() < deadline && pgids.some(groupAlive)) await sleep(50);
    for (const pgid of pgids) if (groupAlive(pgid)) signalGroup(pgid, 'SIGKILL');
    process.exit(code);
  };

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => void stopAll(0));

  const watch = (child, label) => {
    groups.push(child);
    child.once('error', (err) => {
      process.stderr.write(`dev:mock: could not start ${label} (${err.message})\n`);
      void stopAll(1);
    });
    child.once('exit', (code, signal) => {
      if (stopping) return;
      process.stderr.write(`dev:mock: ${label} exited (${signal ?? code}); stopping\n`);
      void stopAll(typeof code === 'number' && code !== 0 ? code : 1);
    });
  };

  // The mock first: its premock hook builds the protocol, then it binds 127.0.0.1:<mockPort>.
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const mock = spawn(npm, ['--prefix', join(root, 'server'), 'run', 'mock', '--', '--port', String(mockPort), ...forward], {
    cwd: root,
    env: process.env,
    stdio: 'inherit',
    detached: true,
  });
  watch(mock, 'mock gateway');

  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (!(await healthy(mockPort))) {
    if (stopping) return;
    if (Date.now() > deadline) {
      process.stderr.write(`dev:mock: mock gateway did not answer /api/health on ${mockPort} within 60 s\n`);
      await stopAll(1);
      return;
    }
    await sleep(250);
  }
  if (stopping) return;

  const vite = spawn(join(root, 'node_modules', '.bin', 'vite'), ['--port', String(vitePort), '--strictPort', '--host', '127.0.0.1'], {
    cwd: root,
    env: { ...process.env, VITE_BACKEND_URL: `http://127.0.0.1:${mockPort}`, VITE_DEMO_MODE: '0' },
    stdio: 'inherit',
    detached: true,
  });
  watch(vite, 'vite');
  process.stdout.write(`UI: http://127.0.0.1:${vitePort}  mock: http://127.0.0.1:${mockPort}  (Ctrl-C stops both)\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main();
}
