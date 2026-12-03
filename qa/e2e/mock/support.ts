import { expect, type Locator, type Page } from '@playwright/test';

// Shared helpers for the mock-mode specs (Phase 7, D-11, D-15). Not a spec: the mock config only
// collects *.e2e.ts. The control client talks only to the loopback mock on MOCK_PORT, derived and
// guarded exactly as in qa/playwright.mock.config.ts. Node's global fetch sends no Origin header,
// and every POST carries Content-Type application/json (the mock refuses anything else).

const FORBIDDEN_PORTS = [8088, 8089, 3000, 18090, 13000];

function mockPortFromEnv(): number {
  const raw = process.env.MOCK_PORT;
  const port = raw === undefined || raw === '' ? 18190 : Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('MOCK_PORT must be an integer port in 1024..65535');
  }
  if (FORBIDDEN_PORTS.includes(port)) {
    throw new Error(`MOCK_PORT ${port} is reserved for the running stack; pick another port`);
  }
  return port;
}

export const MOCK_PORT = mockPortFromEnv();
const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;

export type BroadcastResult = { agentId: string; status: string; code?: string; message?: string };
export type MockState = {
  scenario: string;
  seed: number;
  generation: number;
  epoch: string;
  connections: { total: number; open: number };
  agents: number;
  broadcasts: number;
  lastBroadcast: null | { reqId?: string; results: BroadcastResult[] };
};
export type MockAgent = { id: string; name: string; [key: string]: unknown };

async function control<T>(method: 'GET' | 'POST', route: string, body?: unknown): Promise<T> {
  const res = await fetch(`${MOCK_URL}${route}`, {
    method,
    headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });
  if (!res.ok) throw new Error(`mock ${method} ${route} failed: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const mockState = (): Promise<MockState> => control<MockState>('GET', '/__mock/state');

export const resetMock = (opts: { scenario?: string; seed?: number } = {}): Promise<MockState> =>
  control<MockState>('POST', '/__mock/reset', opts);

export const dropAll = (): Promise<{ dropped: number }> => control<{ dropped: number }>('POST', '/__mock/drop');

/** The mock's roster (name to id lookups for wire-level assertions). */
export async function mockAgents(): Promise<MockAgent[]> {
  const body = await control<{ ok: boolean; agents: MockAgent[] }>('GET', '/api/agents');
  return body.agents;
}

export const chip = (page: Page): Locator => page.getByTestId('connection-chip');

/** Reset the mock to a known state, load the app, and wait for the chip to settle. */
export async function openApp(
  page: Page,
  { scenario = 'normal', seed = 1, expectState = 'open' }: { scenario?: string; seed?: number; expectState?: string } = {}
): Promise<void> {
  await resetMock({ scenario, seed });
  await page.goto('/');
  await expect(chip(page)).toHaveAttribute('data-mode', 'live');
  await expect(chip(page)).toHaveAttribute('data-state', expectState);
}

export const paneOf = (page: Page, name: string): Locator =>
  page.locator('div[style*="position: absolute"]').filter({ hasText: `PANE [${name}]` });

export const termText = async (page: Page, name: string): Promise<string> =>
  (await paneOf(page, name).locator('.xterm-rows').first().innerText().catch(() => '')) ?? '';

/** Add Agent through the dialog and wait for exactly one confirmed pane. */
export async function addAgent(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'New Agent' }).click();
  const dlg = page.getByRole('dialog', { name: /Register New AI Agent/ });
  await dlg.getByLabel('Agent Name').fill(name);
  await dlg.getByLabel('Tmux Session Name').fill(`localhost:${name}`);
  await dlg.getByRole('button', { name: 'Start Agent' }).click();
  const pane = paneOf(page, name);
  await expect(pane).toHaveCount(1);
  await expect(pane.getByTestId('pane-state-starting')).toHaveCount(0, { timeout: 10_000 });
  await expect(pane.locator('.xterm-rows').first()).toBeVisible();
}

export async function typeInPane(page: Page, name: string, text: string): Promise<void> {
  await paneOf(page, name).locator('.xterm').first().click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The pane shows `text` alone on a line (the echo output, not the typed command line). */
export async function expectLine(page: Page, name: string, text: string, timeout = 15_000): Promise<void> {
  const re = new RegExp(`^${escapeRe(text)}\\s*$`, 'm');
  await expect.poll(() => termText(page, name), { timeout, message: `line "${text}" in ${name}` }).toMatch(re);
}

/** Open the broadcast bar in Selected mode with exactly the given agents checked. */
export async function openBroadcastSelected(page: Page, names: string[]): Promise<void> {
  await page.getByRole('button', { name: 'Broadcast', exact: true }).first().click();
  await page.getByRole('button', { name: 'Selected', exact: true }).click();
  const boxes = page.getByRole('checkbox');
  await expect(boxes.first()).toBeAttached();
  const all = await boxes.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
  // Check the wanted ones first so the selection never empties, then uncheck the rest.
  for (const want of [true, false]) {
    for (const label of all.filter((n) => names.includes(n) === want)) {
      const box = page.getByRole('checkbox', { name: label, exact: true });
      if ((await box.isChecked()) !== want) await box.locator('xpath=ancestor::label').click();
      await expect(box).toBeChecked({ checked: want });
    }
  }
  await expect(page.getByText(new RegExp(`${names.length} agents? targeted`))).toBeVisible();
}

/**
 * Record every value the chip's data-state takes from now on, in the page itself. A reconnect can
 * finish faster than Playwright polls, so the history is the only reliable witness of a transient
 * state. The observer watches the whole document so a re-rendered chip element is still seen.
 */
export async function recordChipStates(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __chipStates?: string[]; __chipObserver?: MutationObserver };
    w.__chipObserver?.disconnect();
    const seen: string[] = [];
    w.__chipStates = seen;
    const read = () => {
      const v = document.querySelector('[data-testid="connection-chip"]')?.getAttribute('data-state') ?? '<none>';
      if (seen[seen.length - 1] !== v) seen.push(v);
    };
    read();
    w.__chipObserver = new MutationObserver(read);
    w.__chipObserver.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-state'],
    });
  });
}

export const chipStatesSeen = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...((window as unknown as { __chipStates?: string[] }).__chipStates ?? [])]);
