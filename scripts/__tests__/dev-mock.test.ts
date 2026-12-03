// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:net';
import { fileURLToPath } from 'node:url';
import { parseLauncherArgs } from '../dev-mock.mjs';
import { SCENARIO_NAMES } from '../../server/src/mock/options';

/**
 * The `npm run dev:mock` launcher (D-08, D-09). Fast cases cover argument parsing and the port guards
 * (the launcher refuses before it spawns anything). The real-launch cases spawn the mock and vite on
 * free ephemeral ports and only run with DEV_MOCK_LAUNCH_TEST=1, so the default suite stays fast.
 * Every spawned launcher gets a controlled env (never a developer's MOCK_* values) and only the
 * launcher this file started is ever signalled.
 */

const SCRIPT = fileURLToPath(new URL('../dev-mock.mjs', import.meta.url));
const RESERVED = [8088, 8089, 3000, 18090, 13000];

type Run = { code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; ms: number };

const started: ChildProcess[] = [];

afterEach(() => {
  // Safety net: a failed assertion must not leave a launcher (and its two groups) running.
  for (const child of started.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  }
});

function controlledEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '' };
  if (process.env.HOME) env.HOME = process.env.HOME;
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  return { ...env, ...extra };
}

function launch(args: string[], env: Record<string, string>): { child: ChildProcess; out: { stdout: string; stderr: string } } {
  const child = spawn(process.execPath, [SCRIPT, ...args], { env: controlledEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
  started.push(child);
  const out = { stdout: '', stderr: '' };
  child.stdout!.on('data', (b: Buffer) => (out.stdout += b.toString()));
  child.stderr!.on('data', (b: Buffer) => (out.stderr += b.toString()));
  return { child, out };
}

function waitExit(child: ChildProcess, out: { stdout: string; stderr: string }, t0: number): Promise<Run> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode, ...out, ms: Date.now() - t0 });
      return;
    }
    child.once('exit', (code, signal) => resolve({ code, signal, ...out, ms: Date.now() - t0 }));
  });
}

async function runToExit(args: string[], env: Record<string, string>): Promise<Run> {
  const t0 = Date.now();
  const { child, out } = launch(args, env);
  return waitExit(child, out, t0);
}

function listen(port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen({ port, host: '127.0.0.1', exclusive: true }, () => resolve(srv));
  });
}

function close(srv: Server): Promise<void> {
  return new Promise((resolve) => srv.close(() => resolve()));
}

async function freePort(avoid: number[] = []): Promise<number> {
  for (;;) {
    const srv = await listen(0);
    const port = (srv.address() as { port: number }).port;
    await close(srv);
    if (port >= 1024 && !RESERVED.includes(port) && !avoid.includes(port)) return port;
  }
}

async function isFree(port: number): Promise<boolean> {
  try {
    await close(await listen(port));
    return true;
  } catch {
    return false;
  }
}

describe('parseLauncherArgs', () => {
  it('defaults to mock 18190 and vite 13100 with nothing forwarded', () => {
    expect(parseLauncherArgs([], {})).toEqual({ kind: 'run', mockPort: 18190, vitePort: 13100, forward: [] });
  });

  it('takes MOCK_PORT and MOCK_VITE_PORT from env', () => {
    expect(parseLauncherArgs([], { MOCK_PORT: '18195', MOCK_VITE_PORT: '13105' })).toEqual({
      kind: 'run',
      mockPort: 18195,
      vitePort: 13105,
      forward: [],
    });
  });

  it('forwards --scenario and --seed given as separate values', () => {
    const r = parseLauncherArgs(['--scenario', 'flaky', '--seed', '7'], {});
    expect(r).toEqual({ kind: 'run', mockPort: 18190, vitePort: 13100, forward: ['--scenario', 'flaky', '--seed', '7'] });
  });

  it('forwards --scenario=x and --seed=n unchanged', () => {
    const r = parseLauncherArgs(['--scenario=flaky', '--seed=7'], {});
    expect(r).toEqual({ kind: 'run', mockPort: 18190, vitePort: 13100, forward: ['--scenario=flaky', '--seed=7'] });
  });

  it('returns a help result for --help', () => {
    const r = parseLauncherArgs(['--help'], {});
    expect(r.kind).toBe('help');
    expect((r as { text: string }).text).toContain('dev:mock');
  });

  it.each(RESERVED.flatMap((p) => [['MOCK_PORT', p] as const, ['MOCK_VITE_PORT', p] as const]))(
    'refuses reserved %s=%i, naming the port',
    (name, port) => {
      expect(() => parseLauncherArgs([], { [name]: String(port) })).toThrow(String(port));
    }
  );

  it('refuses equal ports', () => {
    expect(() => parseLauncherArgs([], { MOCK_PORT: '18195', MOCK_VITE_PORT: '18195' })).toThrow(/differ/);
  });

  it.each(['abc', '18190.5', '80', '1023', '65536', '-1', ' 18190'])('refuses the bad port %j', (bad) => {
    expect(() => parseLauncherArgs([], { MOCK_PORT: bad })).toThrow(/1024\.\.65535/);
    expect(() => parseLauncherArgs([], { MOCK_VITE_PORT: bad })).toThrow(/1024\.\.65535/);
  });

  it.each([['--port', '18195'], ['--bogus'], ['-s', 'x'], ['flaky']])('refuses any other argument %j', (...args) => {
    expect(() => parseLauncherArgs(args, {})).toThrow(/unknown option/);
  });

  it('refuses a flag without a value', () => {
    expect(() => parseLauncherArgs(['--scenario'], {})).toThrow(/needs a value/);
    expect(() => parseLauncherArgs(['--seed', '--scenario', 'x'], {})).toThrow(/needs a value/);
  });
});

describe('launcher guards (nothing is spawned)', () => {
  it('exits 2 for a reserved MOCK_PORT, names it and starts nothing', async () => {
    const r = await runToExit([], { MOCK_PORT: '8088', MOCK_VITE_PORT: '13105' });
    expect(r.code).toBe(2);
    expect(r.ms).toBeLessThan(5000);
    expect(r.stderr).toContain('8088');
    expect(r.stdout).toBe('');
    expect(r.stderr).not.toMatch(/mock gateway|VITE|vite v/i);
  });

  it('exits 2 for an unknown flag', async () => {
    const r = await runToExit(['--bogus'], { MOCK_PORT: '18195', MOCK_VITE_PORT: '13105' });
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/unknown option/);
    expect(r.stdout).toBe('');
  });

  it('prints help and exits 0 for --help', async () => {
    const r = await runToExit(['--help'], { MOCK_PORT: '18195', MOCK_VITE_PORT: '13105' });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('--scenario');
  });

  it.each(['mock', 'vite'] as const)('refuses to start when the %s port is already bound', async (which) => {
    const mockPort = await freePort();
    const vitePort = await freePort([mockPort]);
    const busy = which === 'mock' ? mockPort : vitePort;
    const srv = await listen(busy);
    try {
      const r = await runToExit([], { MOCK_PORT: String(mockPort), MOCK_VITE_PORT: String(vitePort) });
      expect(r.code).not.toBe(0);
      expect(r.code).not.toBeNull();
      expect(r.stderr).toContain(String(busy));
      expect(r.stdout).toBe('');
      // The other port was only probed, never kept: it is still free.
      expect(await isFree(which === 'mock' ? vitePort : mockPort)).toBe(true);
    } finally {
      await close(srv);
    }
  });
});

// 07-02 adds the `slow` scenario; until it is merged, the launch uses `normal` so the forwarding check
// still runs against a scenario the mock accepts.
const LAUNCH_SCENARIO = (SCENARIO_NAMES as readonly string[]).includes('slow') ? 'slow' : 'normal';

async function poll<T>(fn: () => Promise<T | undefined>, ms: number): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    try {
      const v = await fn();
      if (v !== undefined) return v;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 300));
  }
}

describe.skipIf(!process.env.DEV_MOCK_LAUNCH_TEST)('real launch (DEV_MOCK_LAUNCH_TEST=1)', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)(
    'serves the UI against a seeded mock and stops both on %s',
    async (signal) => {
      const mockPort = await freePort();
      const vitePort = await freePort([mockPort]);
      const t0 = Date.now();
      const { child, out } = launch(['--scenario', LAUNCH_SCENARIO, '--seed', '3'], {
        MOCK_PORT: String(mockPort),
        MOCK_VITE_PORT: String(vitePort),
      });

      const status = await poll(async () => {
        const res = await fetch(`http://127.0.0.1:${vitePort}/`);
        return res.status === 200 ? res.status : undefined;
      }, 90_000);
      expect(status).toBe(200);
      const state = (await (await fetch(`http://127.0.0.1:${mockPort}/__mock/state`)).json()) as {
        scenario: string;
        seed: number;
      };
      expect(state.scenario).toBe(LAUNCH_SCENARIO);
      expect(state.seed).toBe(3);
      expect(out.stdout).toContain(`UI: http://127.0.0.1:${vitePort}`);

      const tSig = Date.now();
      child.kill(signal);
      const r = await waitExit(child, out, t0);
      expect(r.code).toBe(0);
      expect(Date.now() - tSig).toBeLessThan(5000);
      expect(await isFree(mockPort)).toBe(true);
      expect(await isFree(vitePort)).toBe(true);
    },
    120_000
  );
});
