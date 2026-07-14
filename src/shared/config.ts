import type { BrowserId } from './types.js';

// Populated at build time via esbuild `define`.
// At test time these are undefined; fall back to sensible defaults.
declare const __BROWSER__: BrowserId | undefined;
declare const __BUILD_ID__: string | undefined;
declare const __MODEL_ID__: string | undefined;

export const CONFIG = Object.freeze({
  BROWSER: (typeof __BROWSER__ !== 'undefined' ? __BROWSER__ : 'unknown') as BrowserId | 'unknown',
  BUILD_ID: typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev',
  MODEL_ID: typeof __MODEL_ID__ !== 'undefined' ? __MODEL_ID__ : 'unset'
});

export const STORAGE_BUDGET_BYTES = 50 * 1024 * 1024;
export const EVICT_WEIGHTS = Object.freeze({
  recency: 1.0,
  source: { bookmark: 2.0, history: 1.0, tab: 0.5 },
  size: 0.0001,
});

export const MAX_EMBED_BATCH = 8;

export const HISTORY_DEBOUNCE_MS = 5 * 60 * 1000;
