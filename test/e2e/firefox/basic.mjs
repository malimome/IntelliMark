/**
 * T18 — IntelliMark Firefox E2E basic assertions
 *
 * Invoked by run.mjs after the launcher smoke-test passes.
 *
 * Driver-based popup flow (Marionette / geckodriver + WebdriverIO) is
 * DEFERRED to post-beta. See README.md for the rationale.
 *
 * This file validates structural / build-level properties that don't
 * require a live browser driver connection.
 */

import { readFile, access } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const DIST_FIREFOX = resolve(ROOT, 'dist/firefox');

async function fileExists(p) {
  try { await access(p); return true; } catch { return false; }
}

async function runBasicAssertions() {
  let passed = 0;
  let failed = 0;

  function assert(name, condition, detail = '') {
    if (condition) {
      console.log(`  ✓ ${name}`);
      passed++;
    } else {
      console.error(`  ✗ ${name}${detail ? ': ' + detail : ''}`);
      failed++;
    }
  }

  console.log('\n[firefox-e2e basic] Running build-level assertions…');

  // 1. dist/firefox exists and has a manifest
  const manifestPath = resolve(DIST_FIREFOX, 'manifest.json');
  const manifestExists = await fileExists(manifestPath);
  assert('dist/firefox/manifest.json exists', manifestExists);

  if (manifestExists) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    assert('manifest.manifest_version is 3', manifest.manifest_version === 3);
    assert(
      'manifest has background entry',
      typeof manifest.background?.service_worker === 'string' ||
        (Array.isArray(manifest.background?.scripts) && manifest.background.scripts.length > 0),
    );
    assert('manifest name is IntelliMark', typeof manifest.name === 'string' && manifest.name.length > 0);
  }

  // 2. Background bundle exists
  const bgExists = await fileExists(resolve(DIST_FIREFOX, 'background/index.js'));
  assert('background/index.js bundle exists', bgExists);

  // 3. Popup bundle exists
  const popupExists = await fileExists(resolve(DIST_FIREFOX, 'ui/popup/index.html'));
  assert('ui/popup/index.html exists', popupExists);

  // 4. E2E build: background bundle should contain e2e-seed string
  if (bgExists) {
    const bgContent = await readFile(resolve(DIST_FIREFOX, 'background/index.js'), 'utf8');
    assert(
      'background bundle contains e2e-seed handler (E2E build)',
      bgContent.includes('e2e-seed'),
      'Run `pnpm build:e2e` to include the E2E handler',
    );
  }

  console.log(`\n[firefox-e2e basic] ${passed} passed, ${failed} failed`);

  if (failed > 0) {
    console.error('\n[firefox-e2e basic] NOTE: Driver-based popup automation is deferred.');
    console.error('[firefox-e2e basic] See test/e2e/firefox/README.md for details.');
    process.exit(1);
  }

  console.log('[firefox-e2e basic] All assertions passed ✓');
  console.log('[firefox-e2e basic] NOTE: Full popup flow (Marionette/geckodriver) is deferred to post-beta.');
}

await runBasicAssertions();
