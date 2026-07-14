import type { Browser } from '../../platform/index.js';
import { extractArticle } from '../extract.js';
import type { Extracted } from '../extract.js';

// In a content-script context `browser` is a true global (MV3 Chrome / Firefox).
// This declaration gives TypeScript the correct type without a runtime import.
declare const browser: Browser;

type SnippetPayload = { url: string; extracted: Extracted | null; error?: string };

/**
 * Self-invoking content-script entry point.
 *
 * Runs immediately when this script is injected via executeScript. The returned
 * Promise is awaited by Chrome MV3's executeScript and its resolved value is
 * returned to the caller, so the caller can read the extraction result either
 * synchronously (via executeScript return) or via the runtime message.
 *
 * `_ready` is exported solely to allow test code to await completion; it is
 * not part of the public surface and will be tree-shaken in the IIFE bundle.
 */
export const _ready = (async (): Promise<SnippetPayload> => {
  let extracted: Extracted | null = null;
  let error: string | undefined;

  try {
    extracted = extractArticle(document);
  } catch (err) {
    error = String(err);
  }

  const payload: SnippetPayload =
    error !== undefined
      ? { url: location.href, extracted: null, error }
      : { url: location.href, extracted };

  await browser.runtime.sendMessage({ type: 'snippet-extracted', payload });

  return payload;
})();
