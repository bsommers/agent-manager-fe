import { test, expect } from '@playwright/test';
import { addAgent, chip, expectLine, mockState, openApp, paneOf, termText, typeInPane } from './support';

// Create and type against the offline mock gateway (Phase 7, D-15). The FE runs unchanged in live
// mode through WsAdapter; the mock echoes typed input and answers `echo <text>` with `<text>`.

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test('create an agent on the mock and see a typed echo command answered', async ({ page }) => {
  await addAgent(page, 'mock-a');
  await typeInPane(page, 'mock-a', 'echo mock-tracer-ok');

  await expectLine(page, 'mock-a', 'mock-tracer-ok');
  // The prompt follows the echoed line.
  await expect.poll(() => termText(page, 'mock-a')).toMatch(/^mock-tracer-ok\s*\n.*\$\s*$/m);
  expect((await mockState()).agents).toBe(1);
});

test('a reload restores the pane once from the roster, without a duplicate', async ({ page }) => {
  await addAgent(page, 'mock-a');
  await typeInPane(page, 'mock-a', 'echo mock-before-reload');
  await expectLine(page, 'mock-a', 'mock-before-reload');

  await page.reload();
  await expect(chip(page)).toHaveAttribute('data-state', 'open');
  await expect(paneOf(page, 'mock-a')).toHaveCount(1);
  await page.waitForTimeout(1500); // settle: a late agent:init_list must not add a second pane
  await expect(paneOf(page, 'mock-a')).toHaveCount(1);
  await expect(page.getByTestId('pane-state-starting')).toHaveCount(0);
  expect((await mockState()).agents).toBe(1);

  // The restored pane still takes input.
  await typeInPane(page, 'mock-a', 'echo mock-after-reload');
  await expectLine(page, 'mock-a', 'mock-after-reload');
});
