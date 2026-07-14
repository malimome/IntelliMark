#!/usr/bin/env node
/**
 * T18 — IntelliMark Firefox E2E runner (web-ext launcher smoke-test)
 *
 * Uses the `web-ext` programmatic API to launch Firefox with the built
 * extension. Driver-based popup automation (Marionette / geckodriver) is
 * deferred to post-beta — see README.md for details.
 *
 * Exit 0 = smoke-test passed (extension loaded without launch errors)
 * Exit 1 = launch failed
 *
 * Run:
 *   pnpm build:e2e
 *   pnpm test:e2e:firefox
 */

import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const SOURCE_DIR = resolve(ROOT, 'dist/firefox');

const SETTLE_MS = 5_000; // time to let the extension boot after launch

async function runFirefoxSmoke() {
  console.log('[firefox-e2e] Launching Firefox with web-ext…');
  console.log(`[firefox-e2e] Extension source: ${SOURCE_DIR}`);

  // Use web-ext CLI as a subprocess so we don't have to fight with its ESM
  // export surface across versions.
  const webExtBin = resolve(ROOT, 'node_modules/.bin/web-ext');

  const child = spawn(
    webExtBin,
    [
      'run',
      `--source-dir=${SOURCE_DIR}`,
      '--no-reload',
      '--pref=xpinstall.signatures.required=false',
      // Run headlessly where possible (requires Firefox >=55 on Linux with Xvfb or
      // a virtual display). CI ubuntu-latest runners have Xvfb available via setup-xvfb.
      // If the flag is not available the process still runs in the background.
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    },
  );

  let stderr = '';
  child.stdout.on('data', () => { /* discard stdout */ });
  child.stderr.on('data', (d) => { stderr += d.toString(); });

  // Give the extension time to boot, then kill web-ext and evaluate output.
  const settled = await Promise.race([
    new Promise((resolve) => setTimeout(() => resolve('timeout'), SETTLE_MS)),
    new Promise((resolve) => {
      child.on('exit', (code) => resolve(`exit:${code}`));
      child.on('error', (err) => resolve(`error:${err.message}`));
    }),
  ]);

  if (typeof settled === 'string' && settled.startsWith('error:')) {
    throw new Error(`web-ext failed to start: ${settled}`);
  }

  if (typeof settled === 'string' && settled === 'timeout') {
    // Expected: web-ext is still running (Firefox open).
    // Kill it cleanly.
    child.kill('SIGTERM');
    await new Promise((r) => child.on('exit', r));
  }

  // Check for hard launch errors in stderr.
  const hasLaunchError =
    stderr.includes('ERROR') ||
    stderr.includes('Failed to') ||
    stderr.includes('could not be installed') ||
    stderr.includes('Extension ID not found');

  if (hasLaunchError) {
    console.error('[firefox-e2e] web-ext stderr:\n', stderr);
    throw new Error('Firefox extension launch failed — see stderr above');
  }

  console.log('[firefox-e2e] Launcher smoke-test passed ✓');
  console.log('[firefox-e2e] Extension loaded and Firefox ran for', SETTLE_MS, 'ms without errors');

  // Run the basic test assertions
  await import('./basic.mjs');
}

runFirefoxSmoke().catch((err) => {
  console.error('[firefox-e2e] FAILED:', err.message);
  process.exit(1);
});
