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
    const sentAt = performance.now();
    for (const ch of 'echo x\r') c.send({ type: 'agent:input', agentId: id, data: ch });
    await c.barrier();
    const idx = c.frames
      .map((f, i) => (i >= from && f.type === 'agent:output' && f.agentId === id ? i : -1))
      .filter((i) => i >= 0);
    expect(idx.length).toBe(7);
    // Receive-side gaps can compress under load, so assert the lower bound on total spacing:
    // 7 frames spaced >= 20 ms apart cannot all arrive sooner than 6 * 20 ms after the input.
    expect(c.times[idx[idx.length - 1]] - sentAt).toBeGreaterThanOrEqual(6 * 20);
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

/** Sends lock-step pings until the server closes the socket (or maxPings pongs arrive). */
async function pingUntilClosed(c: Client, maxPings = 40): Promise<void> {
  for (let i = 0; i < maxPings && c.ws.readyState === WebSocket.OPEN; i++) {
    barrierSeq += 1;
    const t = 1e9 + barrierSeq;
    c.send({ type: 'ping', t });
    await Promise.race([c.waitFor((f) => f.type === 'pong' && f.t === t, 2000).catch(() => undefined), c.closed]);
  }
}

/** Sends a hello, then lock-step pings until the server drops the socket; returns the frame count and close code. */
async function pingUntilDropped(h: MockHandle, maxPings = 40): Promise<{ frames: number; code: number; client: Client }> {
  const c = await connect(h);
  c.send(hello());
  await pingUntilClosed(c, maxPings);
  const final = await Promise.race([c.closed, new Promise<null>((r) => setTimeout(() => r(null), 300))]);
  return { frames: c.frames.length, code: final?.code ?? -1, client: c };
}

async function dropPoints(seed: number, n: number): Promise<number[]> {
  const h = await mock({ scenario: 'flaky', seed, timeScale: 0 });
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((await pingUntilDropped(h)).frames);
  return out;
}

describe('flaky', () => {
  it('terminates a lock-step client (1006) after exactly N frames, N in 6..14', async () => {
    const h = await mock({ scenario: 'flaky', timeScale: 0 });
    for (let i = 0; i < 5; i++) {
      const r = await pingUntilDropped(h);
      expect(r.code).toBe(1006);
      expect(r.frames).toBeGreaterThanOrEqual(6);
      expect(r.frames).toBeLessThanOrEqual(14);
      expect(r.client.frames.at(-1)?.type).toBe('pong');
    }
  });

  it('draws the same drop points for the same seed and different ones for another seed', async () => {
    const a = await dropPoints(1, 5);
    const b = await dropPoints(1, 5);
    const c = await dropPoints(2, 5);
    expect(a).toEqual(b);
    expect(c).not.toEqual(a);
  });

  it('keeps the roster across a drop: the reconnect init_list holds the agent', async () => {
    const h = await mock({ scenario: 'flaky', timeScale: 0 });
    const c = await ready(h);
    const ack = await create(c, 'keep', 'r1');
    await pingUntilClosed(c);
    expect((await c.closed).code).toBe(1006);
    const again = await connect(h);
    const init = await again.waitFor((f) => f.type === 'agent:init_list');
    expect(init.agents.map((a: any) => a.id)).toEqual([ack.agent.id]);
  });

  it('answers a create re-sent with the same reqId after a drop from the cache', async () => {
    const h = await mock({ scenario: 'flaky', timeScale: 0 });
    const c = await ready(h);
    c.send({ type: 'agent:create', name: 'once', mode: 'tmux', targetHost: 'localhost:once', reqId: 'r1' });
    const first = await c.waitFor((f) => f.type === 'agent:ack' && f.reqId === 'r1');
    await pingUntilClosed(c);
    expect((await c.closed).code).toBe(1006);
    const d = await connect(h);
    await d.waitFor((f) => f.type === 'agent:init_list');
    d.send(hello());
    d.send({ type: 'agent:create', name: 'once', mode: 'tmux', targetHost: 'localhost:once', reqId: 'r1' });
    const second = await d.waitFor((f) => f.type === 'agent:ack' && f.reqId === 'r1');
    expect(second.agent.id).toBe(first.agent.id);
    expect(h.state().agents).toBe(1);
  });

  it('discards frames queued behind the drop and stops publishing to the dropped socket', async () => {
    const h = await mock({ scenario: 'flaky', timeScale: 0 });
    const r = await pingUntilDropped(h);
    expect(r.code).toBe(1006);
    expect(h.state().connections.open).toBe(0);
    expect(r.client.frames.length).toBe(r.frames);
  });
});

const PRINTABLE = /^[\x20-\x7e\r\n]*$/;
const sizeOf = (f: Frame) => Buffer.byteLength(JSON.stringify(f), 'utf8');
const isBurst = (f: Frame) => f.type === 'agent:output' && sizeOf(f) >= LIMITS.MAX_FRAME_BYTES - 2048;

describe('large-output', () => {
  it('bursts 2..4 near-limit output frames after the create banner', async () => {
    const h = await mock({ scenario: 'large-output', timeScale: 0 });
    const c = await ready(h);
    await create(c, 'big', 'r1');
    const bursts = c.frames.filter(isBurst);
    expect(bursts.length).toBeGreaterThanOrEqual(2);
    expect(bursts.length).toBeLessThanOrEqual(4);
    for (const f of bursts) {
      expect(sizeOf(f)).toBeLessThanOrEqual(LIMITS.MAX_FRAME_BYTES);
      expect(PRINTABLE.test(f.data)).toBe(true);
      expect(f.data.endsWith('\r\n')).toBe(true);
      expect(parseServerMessage(f).ok).toBe(true);
    }
  });

  it('bursts again after a committed line and still answers echo', async () => {
    const h = await mock({ scenario: 'large-output', timeScale: 0 });
    const c = await ready(h);
    const ack = await create(c, 'big', 'r1');
    const before = c.frames.filter(isBurst).length;
    c.send({ type: 'agent:input', agentId: ack.agent.id, data: 'echo big-ok\r' });
    await c.barrier();
    const after = c.frames.filter(isBurst).length;
    expect(after - before).toBeGreaterThanOrEqual(2);
    expect(after - before).toBeLessThanOrEqual(4);
    const text = c.frames
      .filter((f) => f.type === 'agent:output' && !isBurst(f))
      .map((f) => f.data)
      .join('');
    expect(text.split('\r\n')).toContain('big-ok');
  });

  it('never sends a frame over LIMITS.MAX_FRAME_BYTES', async () => {
    const h = await mock({ scenario: 'large-output', timeScale: 0, seed: 7 });
    const c = await ready(h);
    const ack = await create(c, 'big', 'r1');
    for (let i = 0; i < 3; i++) c.send({ type: 'agent:input', agentId: ack.agent.id, data: `line ${i}\r` });
    await c.barrier();
    expect(c.frames.length).toBeGreaterThan(10);
    for (const f of c.frames) expect(sizeOf(f)).toBeLessThanOrEqual(LIMITS.MAX_FRAME_BYTES);
    expect(c.frames.filter(isBurst).length).toBeGreaterThanOrEqual(8);
  });
});

async function threeAgents(h: MockHandle): Promise<{ c: Client; ids: string[] }> {
  const c = await ready(h);
  const ids: string[] = [];
  for (const n of ['a', 'b', 'c']) ids.push((await create(c, n, `c-${n}`)).agent.id);
  return { c, ids };
}

const INJECTED = { status: 'failed', code: 'INTERNAL', message: 'injected broadcast failure (mock)' };

describe('partial-broadcast-failure', () => {
  it('fails a non-empty proper subset with an INTERNAL result and sends input only to the rest', async () => {
    const h = await mock({ scenario: 'partial-broadcast-failure' });
    const { c, ids } = await threeAgents(h);
    c.send({ type: 'agent:broadcast', targetAgentIds: ids, data: 'echo pbf\r', reqId: 'b1' });
    const ack = await c.waitFor((f) => f.type === 'agent:ack' && f.reqId === 'b1');
    await c.barrier();
    expect(ack.results.map((r: any) => r.agentId)).toEqual(ids);
    const failed = ack.results.filter((r: any) => r.status === 'failed');
    const sent = ack.results.filter((r: any) => r.status === 'sent');
    expect(failed.length).toBeGreaterThanOrEqual(1);
    expect(sent.length).toBeGreaterThanOrEqual(1);
    for (const r of failed) expect(r).toMatchObject(INJECTED);
    for (const r of sent) expect(outputOf(c, r.agentId).split('\r\n')).toContain('pbf');
    for (const r of failed) expect(outputOf(c, r.agentId)).not.toContain('pbf');
    expect(h.state().lastBroadcast).toEqual({ reqId: 'b1', results: ack.results });
  });

  it('without a reqId sends one agent:error per failed target and no ack', async () => {
    const h = await mock({ scenario: 'partial-broadcast-failure' });
    const { c, ids } = await threeAgents(h);
    const from = c.frames.length;
    c.send({ type: 'agent:broadcast', targetAgentIds: ids, data: 'x' });
    await c.barrier();
    const tail = c.frames.slice(from);
    expect(tail.some((f) => f.type === 'agent:ack')).toBe(false);
    const errors = tail.filter((f) => f.type === 'agent:error');
    const failed = h.state().lastBroadcast!.results.filter((r) => r.status === 'failed');
    expect(errors.length).toBe(failed.length);
    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(errors.length).toBeLessThanOrEqual(2);
    for (const e of errors) {
      expect(e).not.toHaveProperty('reqId');
      expect(e.code).toBe('INTERNAL');
      expect(failed.map((r) => r.agentId)).toContain(e.agentId);
    }
  });

  it('fails the only target of a one-target broadcast', async () => {
    const h = await mock({ scenario: 'partial-broadcast-failure' });
    const c = await ready(h);
    const id = (await create(c, 'solo', 'c1')).agent.id;
    c.send({ type: 'agent:broadcast', targetAgentIds: [id], data: 'echo solo\r', reqId: 'b1' });
    const ack = await c.waitFor((f) => f.type === 'agent:ack' && f.reqId === 'b1');
    expect(ack.results).toEqual([{ agentId: id, ...INJECTED }]);
  });

  it('every one of 20 three-target broadcasts has at least one sent and one failed', async () => {
    const h = await mock({ scenario: 'partial-broadcast-failure' });
    const { c, ids } = await threeAgents(h);
    const failedSets = new Set<string>();
    for (let i = 0; i < 20; i++) {
      c.send({ type: 'agent:broadcast', targetAgentIds: ids, data: 'y', reqId: `b${i}` });
      const ack = await c.waitFor((f) => f.type === 'agent:ack' && f.reqId === `b${i}`);
      const failed = ack.results.filter((r: any) => r.status === 'failed').map((r: any) => r.agentId as string);
      expect(failed.length).toBeGreaterThanOrEqual(1);
      expect(failed.length).toBeLessThanOrEqual(2);
      failedSets.add(failed.sort().join(','));
    }
    expect(failedSets.size).toBeGreaterThan(1);
  });

  it('two fresh mocks with the same seed fail the same targets', async () => {
    const run = async () => {
      const h = await mock({ scenario: 'partial-broadcast-failure', seed: 1 });
      const { c, ids } = await threeAgents(h);
      const out: string[] = [];
      for (let i = 0; i < 5; i++) {
        c.send({ type: 'agent:broadcast', targetAgentIds: ids, data: 'z', reqId: `b${i}` });
        const ack = await c.waitFor((f) => f.type === 'agent:ack' && f.reqId === `b${i}`);
        out.push(JSON.stringify(ack.results));
      }
      return out;
    };
    expect(await run()).toEqual(await run());
  });

  it('still reports unknown targets NOT_FOUND', async () => {
    const h = await mock({ scenario: 'partial-broadcast-failure' });
    const { c, ids } = await threeAgents(h);
    c.send({ type: 'agent:broadcast', targetAgentIds: [...ids, 'm-unknown'], data: 'q', reqId: 'b1' });
    const ack = await c.waitFor((f) => f.type === 'agent:ack' && f.reqId === 'b1');
    expect(ack.results.at(-1)).toEqual({ agentId: 'm-unknown', status: 'failed', code: 'NOT_FOUND', message: 'agent not found' });
  });
});

describe('normal is unaffected by the seeded scenarios', () => {
  it('shows no drop, no burst and no injected failure for the same script', async () => {
    const h = await mock({ scenario: 'normal' });
    const r = await pingUntilDropped(h, 20);
    expect(r.code).toBe(-1);
    expect(r.frames).toBe(22);
    const { c, ids } = await threeAgents(h);
    c.send({ type: 'agent:input', agentId: ids[0], data: 'echo n\r' });
    c.send({ type: 'agent:broadcast', targetAgentIds: ids, data: 'echo all\r', reqId: 'b1' });
    const ack = await c.waitFor((f) => f.type === 'agent:ack' && f.reqId === 'b1');
    await c.barrier();
    expect(ack.results.every((r: any) => r.status === 'sent')).toBe(true);
    for (const f of c.frames) expect(sizeOf(f)).toBeLessThan(4096);
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
  });
});
