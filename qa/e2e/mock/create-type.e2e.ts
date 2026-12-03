import { test, expect, type Page, type Locator } from '@playwright/test';

// Create and type against the offline mock gateway (Phase 7, D-15). The FE runs unchanged in live
// mode through WsAdapter; the mock echoes typed input and answers `echo <text>` with `<text>`.

const paneOf = (page: Page, name: string): Locator =>
  page.locator('div[style*="position: absolute"]').filter({ hasText: `PANE [${name}]` });

async function addAgent(page: Page, name: string, host: string) {
  await page.getByRole('button', { name: 'New Agent' }).click();
  const dlg = page.getByRole('dialog', { name: /Register New AI Agent/ });
  await dlg.getByLabel('Agent Name').fill(name);
  await dlg.getByLabel('Tmux Session Name').fill(host);
  await dlg.getByRole('button', { name: 'Start Agent' }).click();
}

test('create an agent on the mock and see a typed echo command answered', async ({ page }) => {
  await page.goto('/');
  const chip = page.getByTestId('connection-chip');
  await expect(chip).toHaveAttribute('data-mode', 'live');
  await expect(chip).toHaveAttribute('data-state', 'open');

  await addAgent(page, 'mock-a', 'localhost:mock-a');
  const pane = paneOf(page, 'mock-a');
  await expect(pane).toHaveCount(1);
  await expect(pane.getByTestId('pane-state-starting')).toHaveCount(0, { timeout: 10_000 });

  await pane.locator('.xterm').first().click();
  await page.keyboard.type('echo mock-tracer-ok');
  await page.keyboard.press('Enter');

  const rows = pane.locator('.xterm-rows').first();
  await expect.poll(async () => rows.innerText()).toMatch(/^mock-tracer-ok\s*$/m);
  // The prompt follows the echoed line.
  await expect.poll(async () => rows.innerText()).toMatch(/^mock-tracer-ok\s*\n.*\$\s*$/m);
});
