import { test, expect } from '@playwright/test';
import { addAgent, expectLine, mockAgents, mockState, openApp, resetMock, termText } from './support';

// Broadcast with a partial failure against the mock (Phase 7, D-06, D-15). Under
// partial-broadcast-failure the mock fails a seeded, non-empty proper subset of the targets with
// INTERNAL and sends them no input. The BroadcastBar sends no reqId, so each failed target yields
// one agent:error with its agentId that no request claims; the store shows it as a roster notice.
// The per-target expectations come from the mock's own lastBroadcast, not from the UI.

const NAMES = ['mock-p1', 'mock-p2', 'mock-p3'];
const LINE = 'mock-partial-ok';

test.beforeEach(async ({ page }) => {
  await openApp(page, { scenario: 'partial-broadcast-failure', seed: 1 });
  for (const n of NAMES) await addAgent(page, n);
});

test.afterEach(async () => {
  await resetMock({ scenario: 'normal', seed: 1 });
});

test('a partial broadcast failure prints the line only where the mock sent it', async ({ page }) => {
  await page.getByRole('button', { name: 'Broadcast', exact: true }).first().click();
  await expect(page.getByText('3 agents targeted')).toBeVisible();
  const input = page.getByPlaceholder(/Broadcast command/);
  await input.fill(`echo ${LINE}`);
  await input.press('Enter');

  await expect.poll(async () => (await mockState()).broadcasts, { message: 'the mock recorded the broadcast' }).toBe(1);
  const state = await mockState();
  expect(state.scenario).toBe('partial-broadcast-failure');
  const results = state.lastBroadcast?.results ?? [];
  expect(results).toHaveLength(3);

  const nameOf = new Map((await mockAgents()).map((a) => [a.id, a.name]));
  const sent = results.filter((r) => r.status === 'sent').map((r) => nameOf.get(r.agentId));
  const failed = results.filter((r) => r.status === 'failed');
  expect(sent.length, `results ${JSON.stringify(results)}`).toBeGreaterThanOrEqual(1);
  expect(failed.length, `results ${JSON.stringify(results)}`).toBeGreaterThanOrEqual(1);
  for (const r of failed) {
    expect(r.code).toBe('INTERNAL');
    expect(r.message).toContain('injected broadcast failure');
  }
  const failedNames = failed.map((r) => nameOf.get(r.agentId));
  expect([...sent, ...failedNames].sort()).toEqual([...NAMES].sort());

  for (const n of sent) await expectLine(page, n as string, LINE);
  await page.waitForTimeout(1500); // settle: input to a failed target would have echoed by now
  for (const n of failedNames) expect(await termText(page, n as string), `pane ${n}`).not.toContain(LINE);

  const notice = page.locator('[data-testid^="roster-notice-"]').filter({ hasText: 'injected broadcast failure' });
  await expect(notice.first()).toBeVisible();
  expect((await mockState()).broadcasts).toBe(1);
});
