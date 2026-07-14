/**
 * T17 — IntelliMark Chromium E2E smoke test
 *
 * Prerequisites:
 *   pnpm build:e2e          (builds with __E2E__=true)
 *   npx playwright install chromium --with-deps
 *
 * Run:
 *   pnpm test:e2e:chromium
 *
 * What this tests (happy path):
 *   1. Extension loads and service worker boots.
 *   2. E2E seed RPC populates 23 items (20 bookmarks + 3 tabs).
 *   3. top-domains returns non-empty (proves IDB writes worked).
 *   4. Popup opens; typing "rust" shows at least one result row.
 */

import { test, expect } from '@playwright/test';
import { launchWithExtension } from './fixtures.js';
import { openPopup, seedProfile } from './helpers.js';

test('smoke: seed → search → result visible', async () => {
  const { context, extensionId } = await launchWithExtension();
  try {
    // ── 1. Wait for service worker to boot ──────────────────────────────────
    let sw = context.serviceWorkers().find(w => w.url().includes(extensionId));
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', { timeout: 20_000 });
    }

    // ── 2. Close the onboarding tab that opens on install ───────────────────
    for (const page of context.pages()) {
      if (page.url().includes('onboarding')) {
        await page.close();
      }
    }

    // ── 3. Seed via test-only RPC ────────────────────────────────────────────
    const seedRes = await seedProfile(sw);
    expect(seedRes.seeded).toBeGreaterThan(0);

    // ── 4. Wait for IDB writes to be visible (top-domains polls items table) ─
    await expect
      .poll(
        async () => {
          const r = await sw!.evaluate(async () => {
            const res = await (
              globalThis as unknown as {
                chrome: {
                  runtime: {
                    sendMessage: (m: unknown) => Promise<{ ok: boolean; value: unknown }>;
                  };
                };
              }
            ).chrome.runtime.sendMessage({ method: 'top-domains', args: [5] });
            return (res.value as string[]).length;
          });
          return r;
        },
        { timeout: 20_000, intervals: [500] },
      )
      .toBeGreaterThan(0);

    // ── 5. Open popup, type "rust", assert result row visible ────────────────
    const popup = await openPopup(context, extensionId);

    // The search input is created dynamically by SearchBox — it lives inside #search
    const searchInput = popup.locator('#search input[type=search]');
    await searchInput.waitFor({ state: 'visible', timeout: 10_000 });
    await searchInput.fill('rust');

    // Debounce — wait for the search query to fire
    await popup.waitForTimeout(300);

    // Popup renders result rows in a list; verify at least one is shown.
    // result-list.ts uses class="result" for list items, class="dominant" for the top result.
    const firstResult = popup.locator('.result, .dominant').first();
    await expect(firstResult).toBeVisible({ timeout: 10_000 });
  } finally {
    await context.close();
  }
});
