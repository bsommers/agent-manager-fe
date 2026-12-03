import { test, expect } from '@playwright/test';
import { addAgent, expectLine, openApp, paneOf, typeInPane } from './support';

// Global search against mock output (Phase 7, D-15; mirrors manual QA steps 6 to 10).

const A = 'mock-a';
const B = 'mock-b';

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test('global search: plain, regex, invalid regex, and jump to the hit pane', async ({ page }) => {
  await addAgent(page, A);
  await addAgent(page, B);
  // Type in mock-b first so mock-a is the active pane; the jump must move focus to mock-b.
  await typeInPane(page, B, 'echo mock-search-beta');
  await expectLine(page, B, 'mock-search-beta');
  await typeInPane(page, A, 'echo mock-search-alpha');
  await expectLine(page, A, 'mock-search-alpha');
  await expect(paneOf(page, A).locator('div.ring-1').first()).toBeVisible();
  await expect(paneOf(page, B).locator('div.ring-1')).toHaveCount(0);

  await page.locator('body').click({ position: { x: 5, y: 450 } });
  await page.keyboard.press('Control+Shift+F');
  const dialog = page.getByRole('dialog', { name: /search/i });
  await expect(dialog).toBeVisible();

  const searchBox = page.getByLabel('Search terminal logs');
  const items = page.getByTestId('search-result-item');
  const groups = page.getByTestId('agent-group-name');
  const regex = page.getByRole('button', { name: 'Regex' });

  // Plain: only the agent whose output contains the text.
  await searchBox.fill('mock-search-alpha');
  await expect(items.first()).toBeVisible();
  await expect(groups.filter({ hasText: A })).toHaveCount(1);
  await expect(groups.filter({ hasText: B })).toHaveCount(0);

  // Regex: both agents.
  await regex.click();
  await expect(regex).toHaveAttribute('aria-pressed', 'true');
  await searchBox.fill('mock-search-(alpha|beta)');
  await expect(items.first()).toBeVisible();
  await expect(groups.filter({ hasText: A })).toHaveCount(1);
  await expect(groups.filter({ hasText: B })).toHaveCount(1);

  // Invalid regex: an alert and no results.
  await searchBox.fill('mock-(');
  await expect(page.getByRole('alert').filter({ hasText: /Invalid regular expression/ })).toBeVisible();
  await expect(items).toHaveCount(0);

  // Regex off, choose a mock-b hit: the dialog closes and mock-b is the focused pane.
  await regex.click();
  await expect(regex).toHaveAttribute('aria-pressed', 'false');
  await searchBox.fill('mock-search-beta');
  const groupB = groups.filter({ hasText: B });
  await expect(groupB).toHaveCount(1);
  await expect(groups.filter({ hasText: A })).toHaveCount(0);
  await page.locator('[data-testid^="agent-group-"]').filter({ has: groupB }).getByTestId('search-result-item').first().click();
  await expect(dialog).toHaveCount(0);
  await expect(paneOf(page, B).locator('div.ring-1').first()).toBeVisible();
  await expect(paneOf(page, A).locator('div.ring-1')).toHaveCount(0);
});
