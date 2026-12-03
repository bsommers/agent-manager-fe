// @vitest-environment node
// D-10 conformance (plan 07-02): in every scenario, every frame the mock sends during the shared
// script and a fixture-driven exchange passes the protocol validator and the generated JSON Schema,
// fits LIMITS.MAX_FRAME_BYTES and has the shape of server.json fixtures of its type; HTTP bodies pass
// parseHttpBody and the http.* schemas. Fixtures, the schema and the evaluator are read-only here.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LIMITS, parseHttpBody, parseServerMessage } from '@agent-manager/protocol';
import { assertSupported, validates } from '../../packages/protocol/src/__tests__/helpers/miniJsonSchema.js';
import { startMock } from '../src/mock/server.js';
import type { MockHandle } from '../src/mock/server.js';
import { SCENARIO_NAMES } from '../src/mock/scenarios.js';
import type { ScenarioName } from '../src/mock/scenarios.js';
import { SHARED_SCRIPT, httpJson, runScript, wsUrlOf } from './helpers/mockClient.js';
import type { Frame, ScriptResult } from './helpers/mockClient.js';

type Named = { name: string; message: Record<string, unknown> };
type Invalid = { name: string; direction: 'client' | 'server'; input: unknown };

const protocolFile = (rel: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../packages/protocol/${rel}`, import.meta.url)), 'utf8'));

const schema = protocolFile('contract.schema.json');
const serverFixtures = protocolFile('fixtures/server.json') as Named[];
const clientFixtures = protocolFile('fixtures/client.json') as Named[];
const invalidFixtures = protocolFile('fixtures/invalid.json') as Invalid[];
const httpFixtures = protocolFile('fixtures/http.json') as { valid: unknown[]; malformed: unknown[] };

/** Per server type, the union of top-level keys its server.json fixtures use. */
const KEYS_BY_TYPE = new Map<string, Set<string>>();
for (const f of serverFixtures) {
  const t = f.message.type as string;
  const keys = KEYS_BY_TYPE.get(t) ?? new Set<string>();
  for (const k of Object.keys(f.message)) keys.add(k);
  KEYS_BY_TYPE.set(t, keys);
}

const ref = (name: string) => ({ $ref: `#/$defs/${name}` });
const byteLength = (f: unknown) => Buffer.byteLength(JSON.stringify(f), 'utf8');

/** The rule a frame breaks, or null; every message names the scenario, the frame type and the rule. */
function violation(scenario: string, frame: Frame): string | null {
  const where = `${scenario} ${String(frame?.type)}`;
  if (!parseServerMessage(frame).ok) return `${where}: parseServerMessage rejects it`;
  if (!validates(ref('ServerMessage'), frame, schema)) return `${where}: contract.schema.json ServerMessage rejects it`;
  if (byteLength(frame) > LIMITS.MAX_FRAME_BYTES) return `${where}: over LIMITS.MAX_FRAME_BYTES`;
  const keys = KEYS_BY_TYPE.get(frame.type);
  if (!keys) return `${where}: type has no fixture in server.json`;
  const extra = Object.keys(frame).filter((k) => !keys.has(k));
  if (extra.length > 0) return `${where}: keys not used by server.json fixtures: ${extra.join(', ')}`;
  return null;
}

const EXCHANGE: unknown[] = [
  ...clientFixtures.map((f) => f.message),
  ...invalidFixtures.filter((f) => f.direction === 'client').map((f) => f.input),
];

const OPTIONS = { seed: 1, timeScale: 0.01, helloTimeoutMs: 200 } as const;

interface Run {
  shared: ScriptResult;
  exchange: ScriptResult;
}

const runs = new Map<ScenarioName, Run>();
const handles = new Map<ScenarioName, MockHandle>();

beforeAll(() => {
  assertSupported(schema);
});

afterAll(async () => {
  for (const h of handles.values()) await h.close();
});

async function runFor(scenario: ScenarioName): Promise<Run> {
  const cached = runs.get(scenario);
  if (cached) return cached;
  const h = await startMock({ port: 0, scenario, ...OPTIONS });
  handles.set(scenario, h);
  const opts = scenario === 'auth-fail' ? { maxAttempts: 3 } : {};
  const shared = await runScript(wsUrlOf(h.url), SHARED_SCRIPT, opts);
  const exchange = await runScript(wsUrlOf(h.url), EXCHANGE, opts);
  const run = { shared, exchange };
  runs.set(scenario, run);
  return run;
}

describe('fixtures this suite relies on', () => {
  it('server.json covers every server type and the exchange covers client and invalid fixtures', () => {
    expect(KEYS_BY_TYPE.size).toBeGreaterThanOrEqual(10);
    expect(clientFixtures.length).toBeGreaterThanOrEqual(20);
    expect(EXCHANGE.length).toBeGreaterThan(clientFixtures.length);
    expect(httpFixtures.valid.length).toBeGreaterThan(0);
  });

  it('the rule is not vacuous: a frame with a foreign key, an unknown type or an oversize body is reported', () => {
    expect(violation('t', { type: 'pong', t: 1 })).toBeNull();
    expect(violation('t', { type: 'pong', t: 1, extra: true } as Frame)).toMatch(/parseServerMessage|keys/);
    expect(violation('t', { type: 'agent:nope' })).toMatch(/parseServerMessage/);
    expect(
      violation('t', { type: 'agent:output', agentId: 'a', data: 'x'.repeat(LIMITS.MAX_FRAME_BYTES) })
    ).toMatch(/parseServerMessage|MAX_FRAME_BYTES/);
  });
});

describe.each(SCENARIO_NAMES.map((s) => [s] as const))('scenario %s', (scenario) => {
  it('every WS frame conforms (validator, schema, size, fixture shape)', async () => {
    const { shared, exchange } = await runFor(scenario);
    const frames = [...shared.frames, ...exchange.frames];
    const problems = frames.map((f) => violation(scenario, f)).filter((p): p is string => p !== null);
    expect(problems.slice(0, 5)).toEqual([]);
    if (scenario === 'auth-fail') {
      expect(frames).toEqual([]);
      const closes = [...shared.closes, ...exchange.closes];
      expect(closes.length).toBeGreaterThanOrEqual(2);
      expect(closes.every((c) => c === 4401)).toBe(true);
      expect(shared.completed).toBe(false);
    } else {
      expect(frames.length).toBeGreaterThanOrEqual(10);
      expect(shared.completed, `${scenario} shared script completed`).toBe(true);
      expect(exchange.completed, `${scenario} exchange completed`).toBe(true);
    }
  }, 60000);

  it('HTTP bodies conform (health, agents, unknown path)', async () => {
    await runFor(scenario);
    const h = handles.get(scenario)!;
    const health = await httpJson(`${h.url}/api/health`);
    expect(health.status).toBe(200);
    expect(parseHttpBody('health', health.body).ok).toBe(true);
    expect(validates(ref('http.health'), health.body, schema)).toBe(true);

    const agents = await httpJson(`${h.url}/api/agents`);
    if (scenario === 'auth-fail') {
      expect(agents.status).toBe(401);
      expect(parseHttpBody('error', agents.body).ok).toBe(true);
      expect(validates(ref('http.error'), agents.body, schema)).toBe(true);
    } else {
      expect(agents.status).toBe(200);
      expect(parseHttpBody('agents', agents.body).ok).toBe(true);
      expect(validates(ref('http.agents'), agents.body, schema)).toBe(true);
    }

    const nope = await httpJson(`${h.url}/api/nope`);
    expect(nope.status).toBeGreaterThanOrEqual(400);
    expect(parseHttpBody('error', nope.body).ok).toBe(true);
    expect(validates(ref('http.error'), nope.body, schema)).toBe(true);
  }, 60000);
});

describe('the normal exchange is not vacuous', () => {
  it('includes hello_ack, pong, agent:ack, agent:error and agent:output', async () => {
    const { shared, exchange } = await runFor('normal');
    const types = new Set([...shared.frames, ...exchange.frames].map((f) => f.type));
    for (const t of ['hello_ack', 'pong', 'agent:ack', 'agent:error', 'agent:output', 'agent:init_list', 'agent:added']) {
      expect(types, t).toContain(t);
    }
  }, 60000);
});
