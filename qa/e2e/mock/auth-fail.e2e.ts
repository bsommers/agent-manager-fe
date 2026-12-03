import { test, expect, type Page } from '@playwright/test';
import { chip, mockState, openApp, resetMock } from './support';

// Auth failure against the mock (Phase 7, D-06, D-15). Under auth-fail the mock sends no frame and
// closes every socket 4401 on its first frame (or after 5 s). The FE transport latches auth_failed
// and must not reconnect by itself; the token dialog opens on its own; a submitted token makes
// exactly one more attempt. The "no reconnect storm" checks read the mock's own connection counter,
// not UI timing. React StrictMode may open two sockets on load, so the first count is 1 or 2.

const WRONG_TOKEN = 'mock-wrong-token-0123456789abcdef';
const QUIET_MS = 5_000;

test.afterEach(async () => {
  await resetMock({ scenario: 'normal', seed: 1 });
});

/** Wait until the mock holds no open socket (every refused attempt is closed), then return the total. */
async function settledTotal(): Promise<number> {
  await expect
    .poll(async () => (await mockState()).connections.open, { message: 'every refused socket closed' })
    .toBe(0);
  return (await mockState()).connections.total;
}

const tokenDialog = (page: Page) => page.getByRole('dialog', { name: 'Authentication required' });

test('auth failure opens the token dialog and never reconnects by itself', async ({ page }) => {
  await openApp(page, { scenario: 'auth-fail', seed: 1, expectState: 'auth_failed' });
  expect((await mockState()).scenario).toBe('auth-fail');

  await expect(chip(page)).toHaveAttribute('data-state', 'auth_failed');
  await expect(tokenDialog(page)).toBeVisible();
  const banner = page.locator('[role="alert"]').filter({ hasText: 'Authentication failed' }).filter({ hasText: 'Enter token' });
  await expect(banner).toBeVisible();

  const t1 = await settledTotal();
  expect([1, 2]).toContain(t1);
  await page.waitForTimeout(QUIET_MS); // idle: a reconnect loop would add sockets here
  expect((await mockState()).connections.total, 'no reconnect while idle in auth_failed').toBe(t1);

  const dialog = tokenDialog(page);
  await dialog.getByLabel('Access token').fill(WRONG_TOKEN);
  await dialog.getByRole('button', { name: 'Connect' }).click();

  // The submit closes the dialog and makes one attempt; the refusal re-opens it with the failure.
  await expect(tokenDialog(page).getByRole('status')).toHaveText('Authentication failed', { timeout: 10_000 });
  await expect
    .poll(async () => (await mockState()).connections.total, { message: 'exactly one attempt for the token' })
    .toBe(t1 + 1);
  await expect(chip(page)).toHaveAttribute('data-state', 'auth_failed');
  await page.waitForTimeout(QUIET_MS); // idle again: still no retry of the refused token
  expect((await mockState()).connections.total, 'one attempt per submitted token').toBe(t1 + 1);
  await expect(chip(page)).toHaveAttribute('data-state', 'auth_failed');

  expect(page.url()).not.toContain(WRONG_TOKEN);
  expect(page.url()).not.toContain('mock-wrong-token');
});
