import AdmZip from 'adm-zip';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFor } from './esbuild.config.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function packageFor(browserId) {
  await buildFor(browserId);
  const zip = new AdmZip();
  zip.addLocalFolder(resolve(ROOT, 'dist', browserId));
  const out = resolve(ROOT, 'dist', `${browserId}.zip`);
  zip.writeZip(out);
  console.log(`wrote ${out}`);
}

const target = process.argv[2] ?? 'all';
if (target === 'all') {
  await packageFor('chromium');
  await packageFor('firefox');
} else {
  await packageFor(target);
}
