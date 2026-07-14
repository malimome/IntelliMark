import { build } from 'esbuild';
import { cp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Enable E2E build when E2E=1 env var is set OR --e2e CLI flag is passed.
const isE2E = process.env.E2E === '1' || process.argv.includes('--e2e');

const ENTRY_POINTS = {
  'background/index': 'src/background/index.ts',
  'ui/popup/main': 'src/ui/popup/main.ts',
  'ui/onboarding/main': 'src/ui/onboarding/main.ts',
  'ui/options/main': 'src/ui/options/main.ts',
  'models/worker': 'src/models/worker.ts',
  'sidepanel/main': 'src/ui/sidepanel/main.ts',
  'offscreen/main': 'src/ui/offscreen/main.ts',
};

const STATIC_COPIES = [
  { src: 'src/ui/popup/index.html', dst: 'ui/popup/index.html' },
  { src: 'src/ui/popup/styles.css', dst: 'ui/popup/styles.css' },
  { src: 'src/ui/onboarding/index.html', dst: 'ui/onboarding/index.html' },
  { src: 'src/ui/onboarding/styles.css', dst: 'ui/onboarding/styles.css' },
  { src: 'src/ui/options/index.html', dst: 'ui/options/index.html' },
  { src: 'src/ui/options/styles.css', dst: 'ui/options/styles.css' },
  { src: 'src/ui/sidepanel/index.html', dst: 'sidepanel/index.html' },
  { src: 'src/ui/sidepanel/styles.css', dst: 'sidepanel/styles.css' },
  { src: 'src/ui/offscreen/index.html', dst: 'offscreen/index.html' },
  { src: 'assets', dst: 'assets' },
  // WASM kernel for dot-wasm.ts — loader: {'.wasm': 'file'} rewrites the URL
  // when the module is bundled; this static copy ensures the binary is present
  // in dist/ unconditionally so web_accessible_resources can reference it.
  { src: 'src/query/assets', dst: 'query/assets' }
];

export async function buildFor(browserId) {
  if (!['chromium', 'firefox'].includes(browserId)) {
    throw new Error(`Unknown browser: ${browserId}`);
  }
  const outdir = resolve(ROOT, 'dist', browserId);
  await rm(outdir, { recursive: true, force: true });
  await mkdir(outdir, { recursive: true });

  const buildId = new Date().toISOString();

  await build({
    entryPoints: Object.entries(ENTRY_POINTS).map(([out, file]) => ({ in: file, out })),
    outdir,
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'browser',
    sourcemap: true,
    // Copy .wasm assets to a stable location and rewrite new URL(..., import.meta.url)
    loader: { '.wasm': 'file' },
    assetNames: 'query/assets/[name]',
    define: {
      __BROWSER__: JSON.stringify(browserId),
      __BUILD_ID__: JSON.stringify(buildId),
      __MODEL_ID__: JSON.stringify('Xenova/all-MiniLM-L6-v2'),
      __E2E__: JSON.stringify(isE2E),
    },
    minifySyntax: true,
    logLevel: 'info',
    // node:fs/promises is used only in the file:// test-fallback path in dot-wasm.ts;
    // mark it external so the browser bundle builds cleanly (the branch never runs in an extension).
    external: ['node:fs/promises']
  });

  // Content-script bundle — separate IIFE so it can be injected via executeScript.
  // @mozilla/readability is intentionally bundled here (not external); it must NOT
  // be added to the main ENTRY_POINTS above to avoid inflating those budgets.
  const isProduction = process.env.NODE_ENV === 'production' || !process.env.NODE_ENV;
  await build({
    entryPoints: [{ in: 'src/indexer/content-script/snippet.ts', out: 'content-script/snippet' }],
    outdir,
    bundle: true,
    format: 'iife',
    target: 'es2022',
    platform: 'browser',
    sourcemap: true,
    define: {
      __BROWSER__: JSON.stringify(browserId),
      __BUILD_ID__: JSON.stringify(buildId),
      __MODEL_ID__: JSON.stringify('Xenova/all-MiniLM-L6-v2'),
      __E2E__: JSON.stringify(isE2E),
    },
    minify: isProduction,
    minifySyntax: true,
    logLevel: 'info',
  });

  // Copy static assets
  for (const { src, dst } of STATIC_COPIES) {
    const from = resolve(ROOT, src);
    const to = resolve(outdir, dst);
    if (!existsSync(from)) continue;
    await mkdir(dirname(to), { recursive: true });
    await cp(from, to, { recursive: true });
  }

  // Copy manifest verbatim
  const manifestSrc = resolve(ROOT, 'manifests', `${browserId}.json`);
  const manifest = await readFile(manifestSrc, 'utf8');
  await writeFile(resolve(outdir, 'manifest.json'), manifest);
}

// CLI entry — pathToFileURL handles spaces and platform differences
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const browserArg = process.argv[2];
  await buildFor(browserArg);
}
