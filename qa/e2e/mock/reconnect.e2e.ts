import { test, expect, type Page } from '@playwright/test';
import {
  addAgent,
  chip,
  chipStatesSeen,
  dropAll,
  expectLine,
  mockState,
  openApp,
  paneOf,
  recordChipStates,
  termText,
  typeInPane,
} from './support';

// Reconnect after a control-endpoint drop (Phase 7, D-15). A server-side terminate is an unexpected
// close for the FE transport, which reconnects with full-jitter backoff (0 to 500 ms on the first
// attempt). Every wait below is on observable state (mock counters, chip history, pane text), never
// on a fixed delay racing the backoff. StrictMode can open two sockets on load, so connection
// counts are only ever compared for an increase.

const R = 'mock-r';

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await addAgent(page, R);
  await typeInPane(page, R, 'echo before-drop');
  await expectLine(page, R, 'before-drop');
});

/** Wait until the mock has accepted a connection beyond `before`; returns the new total. */
async function waitForNewConnection(before: number): Promise<number> {
  let total = before;
  await expect
    .poll(async () => (total = (await mockState()).connections.total), {
      timeout: 15_000,
      intervals: [25, 50, 100],
      message: 'the FE opened a new socket to the mock',
    })
    .toBeGreaterThan(before);
  return total;
}

/** The app converged: chip open, one pane, no duplicate after a settle, roster intact, earlier output kept. */
async function expectConverged(page: Page): Promise<void> {
  await expect(chip(page)).toHaveAttribute('data-state', 'open', { timeout: 15_000 });
  await expect(paneOf(page, R)).toHaveCount(1);
  await page.waitForTimeout(1500); // settle: a late agent:init_list must not add a second pane
  await expect(paneOf(page, R)).toHaveCount(1);
  await expect(page.getByTestId('pane-state-starting')).toHaveCount(0);
  const state = await mockState();
  expect(state.agents).toBe(1);
  expect(state.connections.open).toBeGreaterThanOrEqual(1);
  expect(await termText(page, R)).toMatch(/^before-drop\s*$/m);
}

test('a control-endpoint drop reconnects visibly and keeps the pane and its output', async ({ page }) => {
  await recordChipStates(page);
  const before = (await mockState()).connections.total;

  const { dropped } = await dropAll();
  expect(dropped).toBeGreaterThanOrEqual(1);

  await waitForNewConnection(before);
  await expectConverged(page);
  const seen = await chipStatesSeen(page);
  expect(seen.some((s) => s !== 'open'), `chip history ${JSON.stringify(seen)}`).toBe(true);
  expect(seen[seen.length - 1]).toBe('open');

  await typeInPane(page, R, 'echo after-reconnect');
  await expectLine(page, R, 'after-reconnect');
});

test('a second drop that hits the reconnecting socket still converges', async ({ page }) => {
  await recordChipStates(page);
  const before = (await mockState()).connections.total;

  const first = await dropAll();
  expect(first.dropped).toBeGreaterThanOrEqual(1);
  // Drop again as soon as the mock sees the FE's replacement socket, i.e. during the FE's own
  // reconnect handshake. Waiting on the mock's counter (not a fixed delay) guarantees the second
  // drop has a socket to hit whatever backoff jitter the FE drew.
  const afterFirst = await waitForNewConnection(before);
  const second = await dropAll();
  expect(second.dropped).toBeGreaterThanOrEqual(1);

  await waitForNewConnection(afterFirst);
  await expectConverged(page);
  const seen = await chipStatesSeen(page);
  expect(seen.some((s) => s !== 'open'), `chip history ${JSON.stringify(seen)}`).toBe(true);

  await typeInPane(page, R, 'echo after-double-drop');
  await expectLine(page, R, 'after-double-drop');
});
