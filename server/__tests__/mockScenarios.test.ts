// @vitest-environment node
// Offline mock gateway scenarios (plan 07-02, D-04, D-06): real sockets against startMock on port 0.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { WebSocket } from 'ws';
import { CONTRACT_VERSION, LIMITS, parseHttpBody, parseServerMessage } from '@agent-manager/protocol';
import { startMock } from '../src/mock/server.js';
import type { MockHandle, MockOptions } from '../src/mock/server.js';
import { SCENARIOS, SCENARIO_NAMES } from '../src/mock/scenarios.js';
import { HELP_TEXT, parseMockOptions, parseScenario } from '../src/mock/options.js';

type Frame = { type: string; [key: string]: any };

interface Client {
  ws: WebSocket;
  frames: Frame[];
  /** Arrival time (performance.now) of each frame, index-aligned with frames. */
  times: number[];
  send(frame: unknown): void;
  waitFor(pred: (f: Frame) => boolean, timeoutMs?: number): Promise<Frame>;
  barrier(timeoutMs?: number): Promise<void>;
  closed: Promise<{ code: number; reason: string }>;
}

const handles: MockHandle[] = [];
const clients: Client[] = [];
let barrierSeq = 0;

afterEach(async () => {
  for (const c of clients.splice(0)) c.ws.terminate();
  for (const h of handles.splice(0)) await h.close();
});

async function mock(options: Partial<MockOptions> = {}): Promise<MockHandle> {
  const h = await startMock({ port: 0, seed: 1, ...options });
  handles.push(h);
  return h;
}

function connect(h: MockHandle): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${h.port}/ws`);
  const frames: Frame[] = [];
  const times: number[] = [];
  const waiters: Array<{ pred: (f: Frame) => boolean; resolve: (f: Frame) => void }> = [];
  ws.on('message', (data) => {
    const raw = JSON.parse(data.toString());
    frames.push(raw);
    times.push(performance.now());
    for (const w of [...waiters]) {
      if (w.pred(raw)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(raw);
      }
    }
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() }));
  });
  const client: Client = {
    ws,
    frames,
    times,
    send: (frame) => ws.send(JSON.stringify(frame)),
    waitFor: (pred, timeoutMs = 3000) => {
      const seen = frames.find(pred);
      if (seen) return Promise.resolve(seen);
      return new Promise<Frame>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timed out waiting for a frame')), timeoutMs);
        waiters.push({
          pred,
          resolve: (f) => {
            clearTimeout(timer);
            resolve(f);
          },
        });
      });
    },
    barrier: async (timeoutMs = 3000) => {
      barrierSeq += 1;
      const t = 1e9 + barrierSeq;
      ws.send(JSON.stringify({ type: 'ping', t }));
      await client.waitFor((f) => f.type === 'pong' && f.t === t, timeoutMs);
    },
    closed,
  };
  clients.push(client);
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve(client));
    ws.once('error', reject);
  });
}

const hello = (token?: string) => ({ type: 'hello', contract: CONTRACT_VERSION, ...(token ? { token } : {}) });

async function ready(h: MockHandle): Promise<Client> {
  const c = await connect(h);
  await c.waitFor((f) => f.type === 'agent:init_list');
  c.send(hello());
  await c.waitFor((f) => f.type === 'hello_ack');
  return c;
}

async function create(c: Client, name: string, reqId: string): Promise<Frame> {
  c.send({ type: 'agent:create', name, mode: 'tmux', targetHost: `localhost:${name}`, reqId });
  const ack = await c.waitFor((f) => f.type === 'agent:ack' && f.reqId === reqId);
  await c.barrier();
  return ack;
}

async function control(h: MockHandle, method: string, path: string, body?: unknown) {
  const res = await fetch(`${h.url}/__mock${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

async function getJson(h: MockHandle, path: string) {
  const res = await fetch(`${h.url}${path}`);
  return { status: res.status, headers: res.headers, body: (await res.json()) as unknown };
}

const outputOf = (c: Client, agentId: string) =>
  c.frames
    .filter((f) => f.type === 'agent:output' && f.agentId === agentId)
    .map((f) => f.data as string)
    .join('');

describe('scenario table', () => {
  it('lists exactly the six D-06 scenarios in order', () => {
    expect([...SCENARIO_NAMES]).toEqual(['normal', 'flaky', 'auth-fail', 'slow', 'large-output', 'partial-broadcast-failure']);
    expect(Object.keys(SCENARIOS).sort()).toEqual([...SCENARIO_NAMES].sort());
  });

  it('normal has no delay, drop, failure or burst and accepts hellos', () => {
    expect(SCENARIOS.normal).toEqual({
      ackDelayMs: 0,
      outputDelayMs: 0,
      dropAfterFrames: null,
      rejectAllHellos: false,
      largeOutput: null,
      broadcastFailures: false,
    });
  });

  it('keeps every delay under the FE timeouts and every burst frame within the frame limit', () => {
    for (const name of SCENARIO_NAMES) {
      const spec = SCENARIOS[name];
      expect(spec.ackDelayMs, name).toBeLessThan(10000);
      expect(spec.outputDelayMs, name).toBeLessThan(1000);
      if (spec.largeOutput) expect(spec.largeOutput.minFrameBytes).toBeLessThanOrEqual(LIMITS.MAX_FRAME_BYTES);
      if (spec.dropAfterFrames) expect(spec.dropAfterFrames[0]).toBeLessThanOrEqual(spec.dropAfterFrames[1]);
    }
    expect(SCENARIOS.slow.ackDelayMs).toBeGreaterThan(0);
    expect(SCENARIOS.slow.outputDelayMs).toBeGreaterThan(0);
  });

  it('parseScenario accepts all six names and refuses others', () => {
    for (const name of SCENARIO_NAMES) expect(parseScenario(name)).toBe(name);
    for (const bad of ['chaos', 'Normal', '', 'auth_fail', null, 3]) expect(() => parseScenario(bad)).toThrow(/flaky/);
  });

  it('selects a scenario by flag or MOCK_SCENARIO, and the help text lists all six', () => {
    expect(parseMockOptions(['--scenario', 'slow'], {})).toMatchObject({ kind: 'options', scenario: 'slow' });
    expect(parseMockOptions([], { MOCK_SCENARIO: 'auth-fail' })).toMatchObject({ kind: 'options', scenario: 'auth-fail' });
    for (const name of SCENARIO_NAMES) expect(HELP_TEXT).toContain(name);
  });

  it('POST /__mock/reset switches the scenario', async () => {
    const h = await mock();
    const r = await control(h, 'POST', '/reset', { scenario: 'slow' });
    expect(r.status).toBe(200);
    expect(r.body.scenario).toBe('slow');
    expect(h.state().scenario).toBe('slow');
  });

  it('startMock refuses a negative or non-finite timeScale', async () => {
    await expect(startMock({ port: 0, timeScale: -1 })).rejects.toThrow(/timeScale/);
    await expect(startMock({ port: 0, timeScale: Number.POSITIVE_INFINITY })).rejects.toThrow(/timeScale/);
  });
});

describe('slow', () => {
  it('never delays hello_ack', async () => {
    const h = await mock({ scenario: 'slow', timeScale: 0.1 });
    const c = await connect(h);
    await c.waitFor((f) => f.type === 'agent:init_list');
    const sent = performance.now();
    c.send(hello());
    await c.waitFor((f) => f.type === 'hello_ack');
    expect(c.times[c.frames.findIndex((f) => f.type === 'hello_ack')] - sent).toBeLessThan(100);
  });

  it('delays the create ack by the scaled ack delay', async () => {
    const h = await mock({ scenario: 'slow', timeScale: 0.1 });
    const c = await ready(h);
    const sent = performance.now();
    c.send({ type: 'agent:create', name: 'a', mode: 'tmux', targetHost: 'localhost:a', reqId: 's1' });
    await c.waitFor((f) => f.type === 'agent:ack' && f.reqId === 's1');
    const at = c.times[c.frames.findIndex((f) => f.type === 'agent:ack')];
    expect(at - sent).toBeGreaterThanOrEqual(110);
  });

  it('spaces echo output frames by the scaled output delay', async () => {
    const h = await mock({ scenario: 'slow', timeScale: 0.1 });
    const c = await ready(h);
    const ack = await create(c, 'a', 's1');
    const id = ack.agent.id as string;
    const from = c.frames.length;
    for (const ch of 'echo x\r') c.send({ type: 'agent:input', agentId: id, data: ch });
    await c.barrier();
    const idx = c.frames
      .map((f, i) => (i >= from && f.type === 'agent:output' && f.agentId === id ? i : -1))
      .filter((i) => i >= 0);
    expect(idx.length).toBe(7);
    for (let k = 1; k < idx.length; k++) expect(c.times[idx[k]] - c.times[idx[k - 1]]).toBeGreaterThanOrEqual(20);
    expect(outputOf(c, id)).toContain('\r\nx\r\n');
  });

  it('sends the same frame types in the same order as normal', async () => {
    const run = async (scenario: string) => {
      const h = await mock({ scenario, timeScale: 0.05 });
      const c = await ready(h);
      const ack = await create(c, 'a', 'r1');
      c.send({ type: 'agent:input', agentId: ack.agent.id, data: 'echo hi\r' });
      c.send({ type: 'agent:update', agentId: ack.agent.id, name: 'b', reqId: 'r2' });
      c.send({ type: 'agent:kill', agentId: 'nope', reqId: 'r3' });
      await c.barrier();
      return c.frames.map((f) => f.type);
    };
    const normal = await run('normal');
    const slow = await run('slow');
    expect(slow).toEqual(normal);
    expect(normal).toContain('agent:error');
  });
});

describe('auth-fail', () => {
  const authMock = () => mock({ scenario: 'auth-fail', helloTimeoutMs: 100 });

  it('sends no frame and closes a silent client 4401 after the hello deadline', async () => {
    const h = await authMock();
    const c = await connect(h);
    const start = performance.now();
    const closed = await c.closed;
    expect(closed).toEqual({ code: 4401, reason: 'unauthenticated' });
    expect(performance.now() - start).toBeGreaterThanOrEqual(80);
    expect(c.frames).toEqual([]);
  });

  it.each([
    ['a hello with a token', hello('secret-token-value')],
    ['a hello without a token', hello()],
    ['a ping', { type: 'ping', t: 1 }],
  ])('closes 4401 unauthenticated on %s with zero frames', async (_label, first) => {
    const h = await authMock();
    const c = await connect(h);
    c.send(first);
    expect(await c.closed).toEqual({ code: 4401, reason: 'unauthenticated' });
    expect(c.frames).toEqual([]);
  });

  it('serves the minimal health without agents', async () => {
    const h = await authMock();
    const r = await getJson(h, '/api/health');
    expect(r.status).toBe(200);
    expect(parseHttpBody('health', r.body).ok).toBe(true);
    expect(r.body).not.toHaveProperty('agents');
  });

  it('answers /api/agents 401 UNAUTHENTICATED with a Bearer challenge', async () => {
    const h = await authMock();
    const r = await getJson(h, '/api/agents');
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toBe('Bearer');
    expect(parseHttpBody('error', r.body).ok).toBe(true);
    expect((r.body as any).error.code).toBe('UNAUTHENTICATED');
  });

  it('counts every connection attempt in the state', async () => {
    const h = await authMock();
    for (let i = 0; i < 3; i++) {
      const c = await connect(h);
      c.send(hello());
      await c.closed;
    }
    expect(h.state().connections.total).toBe(3);
    await vi.waitFor(() => expect(h.state().connections.open).toBe(0));
  });

  it('reset to normal restores init_list and hello_ack', async () => {
    const h = await authMock();
    await control(h, 'POST', '/reset', { scenario: 'normal' });
    const c = await ready(h);
    expect(c.frames[0].type).toBe('agent:init_list');
    expect(parseServerMessage(c.frames[1]).ok).toBe(true);
    const health = await getJson(h, '/api/health');
    expect(health.body).toHaveProperty('agents', 0);
  });

  it('the control reset into auth-fail closes the next connection 4401', async () => {
    const h = await mock({ helloTimeoutMs: 100 });
    await control(h, 'POST', '/reset', { scenario: 'auth-fail' });
    const c = await connect(h);
    c.send(hello());
    expect((await c.closed).code).toBe(4401);
    expect(c.frames).toEqual([]);
  });
});
