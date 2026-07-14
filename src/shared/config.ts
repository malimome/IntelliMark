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

export const QUERY_DEBOUNCE_MS = 80;
export const SCORE_FLOOR = 0.25;
export const TIME_DECAY_HALFLIFE_DAYS = 30;

export const SEARCH_SETTINGS_DEFAULT = Object.freeze({
  scoreFloor: SCORE_FLOOR,
  halflifeDays: TIME_DECAY_HALFLIFE_DAYS,
  historyInZeroState: false,
});
export const DEDUP_KEY = 'canonicalUrl' as const;
export const SCORE_WEIGHTS = Object.freeze({
  semantic: 1.00,
  lex: 0.60,
  title_prefix: 0.20,
  source: { bookmark: 0.15, tab: 0.10, history: 0.05 },
  recency: 0.20,
  domain_boost: 0.05,
});
export const TOP_DOMAINS_N = 8;
export const TOP_FOLDERS_N = 6;
export const GOLDEN_RECALL_TOLERANCE = 0.05;

export const FEATURES = {
  REMOTE_MODEL: false,
  RERANK: false,
  AUTOTAG: false,
  TAB_DEDUP: false,
} as const;

export type FeatureName = keyof typeof FEATURES;
