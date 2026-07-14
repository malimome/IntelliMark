import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const BUDGETS_KB = {
  'background/index.js': 100,
  'ui/popup/main.js': 50,
  'ui/options/main.js': 60,
  'content-script/snippet.js': 60,
  'sidepanel/main.js': 30,
  'offscreen/main.js': 60,
};

async function gzKB(path) {
  const bytes = await readFile(path);
  return gzipSync(bytes).byteLength / 1024;
}

let failed = false;
for (const browser of ['chromium', 'firefox']) {
  for (const [rel, budget] of Object.entries(BUDGETS_KB)) {
    const path = resolve(ROOT, 'dist', browser, rel);
    if (!existsSync(path)) { console.warn(`(skip) ${browser}/${rel} not built`); continue; }
    const size = await gzKB(path);
    const mark = size > budget ? '❌' : '✅';
    console.log(`${mark} ${browser}/${rel}: ${size.toFixed(1)} KB gz (budget ${budget})`);
    if (size > budget) failed = true;
  }
}
if (failed) process.exit(1);
