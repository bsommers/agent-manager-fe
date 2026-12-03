// @vitest-environment node
// Offline mock gateway (plan 07-01): real sockets and real HTTP against startMock on port 0.
import { describe, it, expect, afterEach } from 'vitest';
import { WebSocket } from 'ws';
import {
  CONTRACT_VERSION,
  LIMITS,
  parseAgent,
  parseHttpBody,
  parseServerMessage,
} from '@agent-manager/protocol';
import { startMock } from '../src/mock/server.js';
import type { MockHandle } from '../src/mock/server.js';
import { createPrng } from '../src/mock/prng.js';

type Frame = { type: string; [key: string]: any };

interface Client {
  ws: WebSocket;
  frames: Frame[];
  invalid: unknown[];
  send(frame: unknown): void;
  sendRaw(text: string): void;
  waitFor(pred: (f: Frame) => boolean, timeoutMs?: number): Promise<Frame>;
  /** Resolves once every frame the mock sent before this call has arrived (a ping/pong round trip). */
  barrier(): Promise<void>;
  closed: Promise<{ code: number; reason: string }>;
}

const handles: MockHandle[] = [];
const clients: Client[] = [];
let barrierSeq = 0;

afterEach(async () => {
  for (const c of clients.splice(0)) c.ws.terminate();
  for (const h of handles.splice(0)) await h.close();
});

async function mock(options: { seed?: number } = {}): Promise<MockHandle> {
  const h = await startMock({ port: 0, seed: options.seed ?? 1 });
  handles.push(h);
  return h;
}

function wsUrl(h: MockHandle): string {
  return `ws://127.0.0.1:${h.port}/ws`;
}

function connect(h: MockHandle, headers: Record<string, string> = {}): Promise<Client> {
  const ws = new WebSocket(wsUrl(h), { headers });
  const frames: Frame[] = [];
  const invalid: unknown[] = [];
  const waiters: Array<{ pred: (f: Frame) => boolean; resolve: (f: Frame) => void }> = [];
  ws.on('message', (data) => {
    const raw = JSON.parse(data.toString());
    if (!parseServerMessage(raw).ok) invalid.push(raw);
    frames.push(raw);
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
    invalid,
    send: (frame) => ws.send(JSON.stringify(frame)),
    sendRaw: (text) => ws.send(text),
    waitFor: (pred, timeoutMs = 2000) => {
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
    barrier: async () => {
      barrierSeq += 1;
      const t = 1e9 + barrierSeq;
      ws.send(JSON.stringify({ type: 'ping', t }));
      await client.waitFor((f) => f.type === 'pong' && f.t === t);
    },
    closed,
  };
  clients.push(client);
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve(client));
    ws.once('error', reject);
  });
}

/** Connects and waits for the init_list. */
async function ready(h: MockHandle): Promise<Client> {
  const c = await connect(h);
  await c.waitFor((f) => f.type === 'agent:init_list');
  return c;
}

async function create(c: Client, name: string, reqId: string): Promise<Frame> {
  c.send({ type: 'agent:create', name, mode: 'tmux', targetHost: `localhost:${name}`, reqId });
  const ack = await c.waitFor((f) => f.type === 'agent:ack' && f.reqId === reqId);
  await c.barrier();
  return ack;
}

const outputOf = (c: Client, agentId: string) =>
  c.frames
    .filter((f) => f.type === 'agent:output' && f.agentId === agentId)
    .map((f) => f.data as string)
    .join('');

const lineList = (text: string) => text.split('\r\n');

async function getJson(h: MockHandle, path: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${h.url}${path}`);
  return { status: res.status, body: await res.json() };
}

describe('mock gateway: handshake', () => {
  it('sends an empty agent:init_list first on connect', async () => {
    const h = await mock();
    const c = await connect(h);
    const first = await c.waitFor(() => true);
    expect(first).toEqual({ type: 'agent:init_list', agents: [] });
  });

  it('answers a hello with a no-token hello_ack and no second init_list', async () => {
    const h = await mock();
    const c = await ready(h);
    c.send({ type: 'hello', contract: 1 });
    const ack = await c.waitFor((f) => f.type === 'hello_ack');
    const parsed = parseServerMessage(ack);
    expect(parsed.ok).toBe(true);
    expect(ack.contract).toBe(CONTRACT_VERSION);
    expect(ack.auth.required).toBe(false);
    expect(ack.server.name).toBe('agent-manager-mock');
    await c.barrier();
    expect(c.frames.filter((f) => f.type === 'agent:init_list')).toHaveLength(1);
    expect(c.invalid).toEqual([]);
  });

  it('answers a ping with a pong carrying the same t', async () => {
    const h = await mock();
    const c = await ready(h);
    c.send({ type: 'ping', t: 42 });
    expect(await c.waitFor((f) => f.type === 'pong')).toEqual({ type: 'pong', t: 42 });
  });
});

describe('mock gateway: create', () => {
  it('acks the requester, publishes agent:added to others, then sends a banner ending in the prompt', async () => {
    const h = await mock();
    const a = await ready(h);
    const b = await ready(h);
    const ack = await create(a, 'alpha', 'r1');
    expect(ack.op).toBe('create');
    const agent = parseAgent(ack.agent);
    expect(agent.ok).toBe(true);
    expect(ack.agent).toMatchObject({ name: 'alpha', status: 'running', mode: 'tmux', targetHost: 'localhost:alpha' });
    const added = await b.waitFor((f) => f.type === 'agent:added');
    expect(added.agent).toEqual(ack.agent);
    const ackAt = a.frames.indexOf(ack);
    const outAt = a.frames.findIndex((f) => f.type === 'agent:output' && f.agentId === ack.agent.id);
    expect(outAt).toBeGreaterThan(ackAt);
    expect(a.frames[outAt].data).toMatch(/\$ $/);
    expect(a.invalid).toEqual([]);
    expect(b.invalid).toEqual([]);
  });

  it('a repeated reqId returns the cached agent and creates nothing', async () => {
    const h = await mock();
    const a = await ready(h);
    const b = await ready(h);
    const first = await create(a, 'alpha', 'r1');
    a.send({ type: 'agent:create', name: 'alpha', mode: 'tmux', targetHost: 'localhost:alpha', reqId: 'r1' });
    await a.barrier();
    await b.barrier();
    const acks = a.frames.filter((f) => f.type === 'agent:ack' && f.reqId === 'r1');
    expect(acks).toHaveLength(2);
    expect(acks[1].agent.id).toBe(first.agent.id);
    expect(h.state().agents).toBe(1);
    expect(b.frames.filter((f) => f.type === 'agent:added')).toHaveLength(1);
  });

  it('a reused reqId with a different request is CONFLICT', async () => {
    const h = await mock();
    const a = await ready(h);
    await create(a, 'alpha', 'r1');
    a.send({ type: 'agent:create', name: 'other', mode: 'tmux', targetHost: 'localhost:alpha', reqId: 'r1' });
    const err = await a.waitFor((f) => f.type === 'agent:error');
    expect(err).toMatchObject({ code: 'CONFLICT', reqId: 'r1' });
    expect(h.state().agents).toBe(1);
  });

  it('an empty name is USAGE naming the field', async () => {
    const h = await mock();
    const a = await ready(h);
    a.send({ type: 'agent:create', name: '', mode: 'tmux', targetHost: 'x', reqId: 'r9' });
    const err = await a.waitFor((f) => f.type === 'agent:error');
    expect(err.code).toBe('USAGE');
    expect(err.message).toContain('name');
    expect(err.reqId).toBe('r9');
  });
});

describe('mock gateway: echo shell', () => {
  it('`echo <text>` responds with exactly the text, then the prompt', async () => {
    const h = await mock();
    const a = await ready(h);
    const { agent } = await create(a, 'alpha', 'r1');
    a.send({ type: 'agent:input', agentId: agent.id, data: 'echo hello-mock' });
    a.send({ type: 'agent:input', agentId: agent.id, data: '\r' });
    await a.barrier();
    const lines = lineList(outputOf(a, agent.id));
    const at = lines.indexOf('hello-mock');
    expect(at).toBeGreaterThan(0);
    expect(lines[at + 1]).toMatch(/^alpha@mock-[0-9a-f]{4}\$ $/);
  });

  it('any other line responds with a [mock] line', async () => {
    const h = await mock();
    const a = await ready(h);
    const { agent } = await create(a, 'alpha', 'r1');
    a.send({ type: 'agent:input', agentId: agent.id, data: 'ls -la\r' });
    await a.barrier();
    expect(lineList(outputOf(a, agent.id)).some((l) => /^\[mock\] \S+ ls -la$/.test(l))).toBe(true);
  });

  it('Ctrl+C prints ^C and a fresh prompt; backspace erases one character', async () => {
    const h = await mock();
    const a = await ready(h);
    const { agent } = await create(a, 'alpha', 'r1');
    a.send({ type: 'agent:input', agentId: agent.id, data: 'abc\x03' });
    a.send({ type: 'agent:input', agentId: agent.id, data: 'echo xyz\x7f\r' });
    await a.barrier();
    const lines = lineList(outputOf(a, agent.id));
    expect(lines.some((l) => l.endsWith('^C'))).toBe(true);
    expect(lines).toContain('xy');
  });

  it('input and resize never reply, for known or unknown agents', async () => {
    const h = await mock();
    const a = await ready(h);
    const { agent } = await create(a, 'alpha', 'r1');
    const before = a.frames.length;
    a.send({ type: 'agent:input', agentId: 'nope', data: 'x' });
    a.send({ type: 'agent:resize', agentId: agent.id, cols: 80, rows: 24 });
    a.send({ type: 'agent:resize', agentId: 'nope', cols: 80, rows: 24 });
    await a.barrier();
    const after = a.frames.slice(before).filter((f) => f.type !== 'pong');
    expect(after).toEqual([]);
  });
});

describe('mock gateway: update and kill', () => {
  it('update acks with the renamed agent and publishes agent:updated', async () => {
    const h = await mock();
    const a = await ready(h);
    const b = await ready(h);
    const { agent } = await create(a, 'alpha', 'r1');
    a.send({ type: 'agent:update', agentId: agent.id, name: 'renamed', reqId: 'u1' });
    const ack = await a.waitFor((f) => f.type === 'agent:ack' && f.reqId === 'u1');
    expect(ack.op).toBe('update');
    expect(ack.agent.name).toBe('renamed');
    const upd = await b.waitFor((f) => f.type === 'agent:updated');
    expect(upd).toEqual({ type: 'agent:updated', agentId: agent.id, patch: { name: 'renamed' } });
  });

  it('update with no field is USAGE', async () => {
    const h = await mock();
    const a = await ready(h);
    const { agent } = await create(a, 'alpha', 'r1');
    a.send({ type: 'agent:update', agentId: agent.id, reqId: 'u2' });
    const err = await a.waitFor((f) => f.type === 'agent:error');
    expect(err).toMatchObject({ code: 'USAGE', reqId: 'u2' });
  });

  it('kill with killSession and no confirm is USAGE and the agent remains', async () => {
    const h = await mock();
    const a = await ready(h);
    const { agent } = await create(a, 'alpha', 'r1');
    a.send({ type: 'agent:kill', agentId: agent.id, killSession: true, reqId: 'k1' });
    const err = await a.waitFor((f) => f.type === 'agent:error');
    expect(err).toMatchObject({ code: 'USAGE', reqId: 'k1' });
    expect(h.state().agents).toBe(1);
  });

  it('kill acks and publishes agent:removed with reason killed', async () => {
    const h = await mock();
    const a = await ready(h);
    const b = await ready(h);
    const { agent } = await create(a, 'alpha', 'r1');
    a.send({ type: 'agent:kill', agentId: agent.id, reqId: 'k2' });
    const ack = await a.waitFor((f) => f.type === 'agent:ack' && f.reqId === 'k2');
    expect(ack.op).toBe('kill');
    expect(await b.waitFor((f) => f.type === 'agent:removed')).toEqual({
      type: 'agent:removed',
      agentId: agent.id,
      reason: 'killed',
    });
    expect(h.state().agents).toBe(0);
  });

  it('kill of an unknown id is NOT_FOUND carrying the reqId', async () => {
    const h = await mock();
    const a = await ready(h);
    a.send({ type: 'agent:kill', agentId: 'nope', reqId: 'k3' });
    expect(await a.waitFor((f) => f.type === 'agent:error')).toMatchObject({
      code: 'NOT_FOUND',
      reqId: 'k3',
      agentId: 'nope',
    });
  });
});

describe('mock gateway: broadcast', () => {
  it('with a reqId: one ack with results in request order, and the sent targets echo', async () => {
    const h = await mock();
    const c = await ready(h);
    const a = (await create(c, 'alpha', 'r1')).agent;
    const b = (await create(c, 'beta', 'r2')).agent;
    c.send({ type: 'agent:broadcast', targetAgentIds: [a.id, b.id, 'nope'], data: 'echo bc\r', reqId: 'b1' });
    const ack = await c.waitFor((f) => f.type === 'agent:ack' && f.reqId === 'b1');
    await c.barrier();
    expect(ack.op).toBe('broadcast');
    expect(ack.results).toEqual([
      { agentId: a.id, status: 'sent' },
      { agentId: b.id, status: 'sent' },
      { agentId: 'nope', status: 'failed', code: 'NOT_FOUND', message: 'agent not found' },
    ]);
    expect(lineList(outputOf(c, a.id))).toContain('bc');
    expect(lineList(outputOf(c, b.id))).toContain('bc');
    expect(c.frames.filter((f) => f.type === 'agent:error')).toEqual([]);
  });

  it('without a reqId: one agent:error per failed target and no ack', async () => {
    const h = await mock();
    const c = await ready(h);
    const a = (await create(c, 'alpha', 'r1')).agent;
    const b = (await create(c, 'beta', 'r2')).agent;
    c.send({ type: 'agent:broadcast', targetAgentIds: [a.id, b.id, 'nope'], data: 'echo bc\r', reqId: 'b1' });
    await c.barrier();
    const acksBefore = c.frames.filter((f) => f.type === 'agent:ack').length;
    c.send({ type: 'agent:broadcast', targetAgentIds: [a.id, b.id, 'nope'], data: 'echo bc2\r' });
    await c.barrier();
    const errors = c.frames.filter((f) => f.type === 'agent:error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ agentId: 'nope', code: 'NOT_FOUND' });
    expect(errors[0].reqId).toBeUndefined();
    expect(c.frames.filter((f) => f.type === 'agent:ack')).toHaveLength(acksBefore);
    const s = h.state();
    expect(s.broadcasts).toBe(2);
    expect(s.lastBroadcast).toEqual({
      results: [
        { agentId: a.id, status: 'sent' },
        { agentId: b.id, status: 'sent' },
        { agentId: 'nope', status: 'failed', code: 'NOT_FOUND', message: 'agent not found' },
      ],
    });
  });
});

describe('mock gateway: rejected and unsupported frames', () => {
  it('history and approve are UNSUPPORTED', async () => {
    const h = await mock();
    const a = await ready(h);
    a.send({ type: 'agent:history', agentId: 'x', beforeSeq: 10, reqId: 'h1' });
    a.send({ type: 'agent:approve', agentId: 'x', gateId: 'g', decision: 'approve', reqId: 'h2' });
    await a.barrier();
    const errs = a.frames.filter((f) => f.type === 'agent:error');
    expect(errs.map((e) => [e.code, e.reqId, e.agentId])).toEqual([
      ['UNSUPPORTED', 'h1', 'x'],
      ['UNSUPPORTED', 'h2', 'x'],
    ]);
  });

  it('input over MAX_INPUT_BYTES is PAYLOAD_TOO_LARGE', async () => {
    const h = await mock();
    const a = await ready(h);
    a.send({ type: 'agent:input', agentId: 'x', data: 'a'.repeat(LIMITS.MAX_INPUT_BYTES + 1) });
    expect((await a.waitFor((f) => f.type === 'agent:error')).code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('a non-JSON frame and an unknown type get no reply and the socket stays open', async () => {
    const h = await mock();
    const a = await ready(h);
    const before = a.frames.length;
    a.sendRaw('not json');
    a.send({ type: 'agent:teleport' });
    await a.barrier();
    expect(a.frames.slice(before).map((f) => f.type)).toEqual(['pong']);
    expect(a.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('every frame a full session receives passes parseServerMessage', async () => {
    const h = await mock();
    const a = await ready(h);
    a.send({ type: 'hello', contract: 1 });
    const { agent } = await create(a, 'alpha', 'r1');
    a.send({ type: 'agent:input', agentId: agent.id, data: 'echo ok\r' });
    a.send({ type: 'agent:update', agentId: agent.id, tags: ['t'], group: 'g', reqId: 'u1' });
    a.send({ type: 'agent:broadcast', targetAgentIds: [agent.id, 'nope'], data: 'x\r', reqId: 'b1' });
    a.send({ type: 'agent:kill', agentId: agent.id, reqId: 'k1' });
    await a.barrier();
    expect(a.frames.length).toBeGreaterThan(8);
    expect(a.invalid).toEqual([]);
  });
});

describe('mock gateway: determinism', () => {
  it('createPrng is reproducible and bounded', () => {
    const p1 = createPrng(1);
    const p2 = createPrng(1);
    const xs = Array.from({ length: 8 }, () => p1.next());
    expect(Array.from({ length: 8 }, () => p2.next())).toEqual(xs);
    for (const x of xs) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
    const p3 = createPrng(3);
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i++) {
      const v = p3.int(3, 5);
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(5);
      seen.add(v);
    }
    expect([...seen].sort()).toEqual([3, 4, 5]);
    expect(createPrng(9).hex(8)).toMatch(/^[0-9a-f]{8}$/);
  });

  it('two fresh mocks with the same seed answer identically; another seed changes the id', async () => {
    const run = async (seed: number) => {
      const h = await mock({ seed });
      const c = await ready(h);
      const { agent } = await create(c, 'alpha', 'r1');
      c.send({ type: 'agent:input', agentId: agent.id, data: 'ls\r' });
      await c.barrier();
      return { agent, out: outputOf(c, agent.id) };
    };
    const one = await run(1);
    const two = await run(1);
    const other = await run(2);
    expect(two.agent).toEqual(one.agent);
    expect(two.out).toBe(one.out);
    expect(other.agent.id).not.toBe(one.agent.id);
  });
});

describe('mock gateway: HTTP and Origin', () => {
  it('GET /api/health and /api/agents pass the HTTP validators', async () => {
    const h = await mock();
    const a = await ready(h);
    await create(a, 'alpha', 'r1');
    const health = await getJson(h, '/api/health');
    expect(health.status).toBe(200);
    const hp = parseHttpBody('health', health.body);
    expect(hp.ok).toBe(true);
    expect((health.body as { agents: number }).agents).toBe(1);
    const agents = await getJson(h, '/api/agents');
    expect(parseHttpBody('agents', agents.body).ok).toBe(true);
    expect((agents.body as { agents: unknown[] }).agents).toHaveLength(1);
  });

  it('an unknown /api path is a 404 ErrorBody NOT_FOUND', async () => {
    const h = await mock();
    const r = await getJson(h, '/api/nope');
    expect(r.status).toBe(404);
    const p = parseHttpBody('error', r.body);
    expect(p.ok).toBe(true);
    expect((r.body as { error: { code: string } }).error.code).toBe('NOT_FOUND');
  });

  it('refuses a foreign Origin at upgrade and accepts loopback Origins', async () => {
    const h = await mock();
    const refused = await new Promise<number>((resolve) => {
      const ws = new WebSocket(wsUrl(h), { headers: { Origin: 'http://evil.example' } });
      ws.on('unexpected-response', (_req, res) => {
        resolve(res.statusCode ?? 0);
        ws.terminate();
      });
      ws.on('open', () => resolve(101));
      ws.on('error', () => {});
    });
    expect(refused).toBe(403);
    for (const origin of ['http://127.0.0.1:13100', 'http://localhost:5173']) {
      const c = await connect(h, { Origin: origin });
      await c.waitFor((f) => f.type === 'agent:init_list');
    }
  });
});
