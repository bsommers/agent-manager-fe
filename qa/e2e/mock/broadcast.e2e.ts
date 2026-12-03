import { test, expect } from '@playwright/test';
import { addAgent, expectLine, mockAgents, mockState, openApp, openBroadcastSelected, termText } from './support';

// Broadcast to selected agents against the mock (Phase 7, D-15). The UI and the mock's own record
// must agree: a pane that shows the line while the wire carried something else still fails.

const A = 'mock-a';
const B = 'mock-b';

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await addAgent(page, A);
  await addAgent(page, B);
});

test('broadcast to two selected agents prints the line in both panes', async ({ page }) => {
  await openBroadcastSelected(page, [A, B]);
  const input = page.getByPlaceholder(/Broadcast command/);
  await input.fill('echo mock-broadcast-ok');
  await input.press('Enter');

  for (const n of [A, B]) await expectLine(page, n, 'mock-broadcast-ok');

  const ids = (await mockAgents()).filter((a) => a.name === A || a.name === B).map((a) => a.id);
  expect(ids).toHaveLength(2);
  const state = await mockState();
  expect(state.broadcasts).toBe(1);
  expect(state.lastBroadcast).not.toBeNull();
  const results = state.lastBroadcast?.results ?? [];
  expect(results.map((r) => r.agentId).sort()).toEqual([...ids].sort());
  for (const r of results) expect(r.status).toBe('sent');
});

test('a destructive broadcast opens the safety dialog and Cancel sends nothing', async ({ page }) => {
  await openBroadcastSelected(page, [A, B]);
  const input = page.getByPlaceholder(/Broadcast command/);
  await input.fill('echo mock-broadcast-ok');
  await input.press('Enter');
  for (const n of [A, B]) await expectLine(page, n, 'mock-broadcast-ok');
  await expect.poll(async () => (await mockState()).broadcasts).toBe(1);

  await input.fill('sudo mock-never-run');
  await input.press('Enter');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('sudo mock-never-run');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);

  await page.waitForTimeout(1500); // settle: a send would have reached the mock and the panes by now
  for (const n of [A, B]) expect(await termText(page, n)).not.toContain('mock-never-run');
  expect((await mockState()).broadcasts).toBe(1);
});
