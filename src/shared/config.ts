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
