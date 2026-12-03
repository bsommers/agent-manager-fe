// @vitest-environment node
// D-05 / D-10 determinism (plan 07-02): the same lock-step script against two fresh mocks with the
// same scenario and seed yields byte-identical logs, drop points, injected failures and burst sizes
// included; seed 2 yields a different log (auth-fail never sends a frame, so it is the exception).
import { describe, it, expect, afterEach } from 'vitest';
import { LIMITS } from '@agent-manager/protocol';
import { startMock } from '../src/mock/server.js';
import type { MockHandle } from '../src/mock/server.js';
import { SCENARIO_NAMES } from '../src/mock/scenarios.js';
import type { ScenarioName } from '../src/mock/scenarios.js';
import { SHARED_SCRIPT, runScript, wsUrlOf } from './helpers/mockClient.js';
import type { LogEntry } from './helpers/mockClient.js';

const handles: MockHandle[] = [];

afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
});

async function logFor(scenario: ScenarioName, seed: number): Promise<{ text: string; log: LogEntry[] }> {
  const h = await startMock({ port: 0, scenario, seed, timeScale: 0.01, helloTimeoutMs: 200 });
  handles.push(h);
  const opts = scenario === 'auth-fail' ? { maxAttempts: 3 } : {};
  const r = await runScript(wsUrlOf(h.url), SHARED_SCRIPT, opts);
  return { text: JSON.stringify(r.log), log: r.log };
}

const frames = (log: LogEntry[]) => log.flatMap((e) => ('frame' in e ? [e.frame] : []));

describe.each(SCENARIO_NAMES.map((s) => [s] as const))('scenario %s', (scenario) => {
  it('the same seed twice gives identical logs; seed 2 differs', async () => {
    const a = await logFor(scenario, 1);
    const b = await logFor(scenario, 1);
    const c = await logFor(scenario, 2);
    expect(a.log.length).toBeGreaterThan(0);
    expect(a.text === b.text, `${scenario}: same-seed logs differ`).toBe(true);
    if (scenario === 'auth-fail') {
      expect(frames(a.log)).toEqual([]);
      expect(c.text).toBe(a.text);
    } else {
      expect(c.text === a.text, `${scenario}: seed 2 gives the same log as seed 1`).toBe(false);
    }

    if (scenario === 'flaky') expect(a.log.some((e) => 'close' in e)).toBe(true);
    if (scenario === 'partial-broadcast-failure') {
      const injected = frames(a.log).some(
        (f) => f.type === 'agent:ack' && (f.results ?? []).some((r: any) => r.status === 'failed' && r.code === 'INTERNAL')
      );
      expect(injected).toBe(true);
    }
    if (scenario === 'large-output') {
      const near = frames(a.log).some(
        (f) => Buffer.byteLength(JSON.stringify(f), 'utf8') >= LIMITS.MAX_FRAME_BYTES - 2048
      );
      expect(near).toBe(true);
    }
    if (scenario !== 'flaky' && scenario !== 'auth-fail') expect(a.log.some((e) => 'close' in e)).toBe(false);
  }, 60000);
});
