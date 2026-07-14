/**
 * Small helpers for the IntelliMark Chromium E2E tests.
 */

import { type BrowserContext, type Page } from '@playwright/test';

/**
 * Resolves the extension ID by waiting for the background service worker.
 * The extension ID is extracted from the service worker's URL:
 *   chrome-extension://<id>/background/index.js
 */
export async function getExtensionId(context: BrowserContext): Promise<string> {
  // A service worker may already be registered.
  let sw = context.serviceWorkers().find(w => w.url().startsWith('chrome-extension://'));
  if (!sw) {
    sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
  }
  const match = sw.url().match(/^chrome-extension:\/\/([^/]+)/);
  if (!match) throw new Error(`Could not extract extension ID from SW URL: ${sw.url()}`);
  return match[1];
}

/**
 * Opens the popup as a regular page (MV3 popup URL technique).
 * Returns the Page after it has fully loaded.
 */
export async function openPopup(context: BrowserContext, extensionId: string): Promise<Page> {
  const popupUrl = `chrome-extension://${extensionId}/ui/popup/index.html`;
  const page = await context.newPage();
  await page.goto(popupUrl, { waitUntil: 'domcontentloaded' });
  return page;
}

/**
 * Seeds the extension via the test-only `e2e-seed` RPC, executed inside
 * the service worker context.
 *
 * Requires an E2E build (`pnpm build:e2e`) — the handler is tree-shaken out
 * of production bundles.
 */
export async function seedProfile(
  sw: import('@playwright/test').Worker,
): Promise<{ seeded: number }> {
  const res = await sw.evaluate(async () => {
    return await (globalThis as unknown as { chrome: { runtime: { sendMessage: (m: unknown) => Promise<{ ok: boolean; value: unknown; error?: string }> } } }).chrome.runtime.sendMessage(
      { method: 'e2e-seed', args: [] },
    );
  });
  if (!res.ok) throw new Error(`e2e-seed failed: ${res.error}`);
  return res.value as { seeded: number };
}
