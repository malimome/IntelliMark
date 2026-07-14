/**
 * Playwright fixture: launches a persistent Chromium profile with the built
 * IntelliMark extension loaded.
 *
 * Usage:
 *   import { launchWithExtension } from './fixtures';
 *   const { context, extensionId } = await launchWithExtension();
 *   // ... test ...
 *   await context.close();
 */

import { chromium, type BrowserContext } from '@playwright/test';
import { resolve, dirname } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { getExtensionId } from './helpers.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const EXTENSION_DIR = resolve(ROOT, 'dist/chromium');

export type ExtensionContext = {
  context: BrowserContext;
  extensionId: string;
  userDataDir: string;
};

/**
 * Launches a persistent Chromium context with the built extension loaded.
 * The caller is responsible for calling `context.close()` to clean up.
 * A temporary user-data directory is created and removed on close.
 */
export async function launchWithExtension(): Promise<ExtensionContext> {
  // Playwright requires a real user-data dir for persistent contexts.
  // Note: we use os.tmpdir() here only for the browser profile — source files
  // remain in the project directory.
  const userDataDir = mkdtempSync(`${tmpdir()}/intellimark-e2e-`);

  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false, // Extensions require non-headless in older Playwright; use new headless=false workaround
    args: [
      `--disable-extensions-except=${EXTENSION_DIR}`,
      `--load-extension=${EXTENSION_DIR}`,
      '--no-sandbox',
      '--disable-setuid-sandbox',
      // Force new headless mode that supports extensions
      '--headless=new',
    ],
  });

  // Ensure cleanup of tmp dir when context closes
  context.once('close', () => {
    try { rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  const extensionId = await getExtensionId(context);

  return { context, extensionId, userDataDir };
}
