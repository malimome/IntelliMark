import type { Extracted } from '../indexer/extract.js';

// Build-time constant injected by esbuild; undefined in tests.
declare const __BROWSER__: string | undefined;

// Minimal declarations for Chrome-only offscreen APIs (not in webextension-polyfill).
declare const chrome: {
  runtime: {
    getURL(path: string): string;
    sendMessage(msg: unknown): Promise<unknown>;
    getContexts(filter: { contextTypes: string[] }): Promise<unknown[]>;
  };
  offscreen: {
    createDocument(options: {
      url: string;
      reasons: string[];
      justification: string;
    }): Promise<void>;
  };
};

let _creating: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (contexts.length > 0) return;
  if (_creating) {
    await _creating;
    return;
  }
  _creating = chrome.offscreen.createDocument({
    url: chrome.runtime.getURL('offscreen/index.html'),
    reasons: ['DOM_PARSER'],
    justification: 'Parse HTML for snippet extraction',
  });
  try {
    await _creating;
  } finally {
    _creating = null;
  }
}

/**
 * Parses HTML and extracts article text+metadata.
 *
 * On Chromium MV3: DOMParser is unavailable in the service-worker context, so
 * we delegate to an offscreen document via chrome.offscreen (which has a real DOM).
 *
 * On Firefox: the background is a persistent page with full DOM access;
 * we parse locally using DOMParser.
 */
export async function parseHtmlAndExtract(html: string, url: string): Promise<Extracted | null> {
  const browser = typeof __BROWSER__ !== 'undefined' ? __BROWSER__ : 'unknown';

  if (browser === 'chromium') {
    await ensureOffscreen();
    const result = await chrome.runtime.sendMessage({
      type: 'offscreen-extract',
      html,
      url,
    }) as { extracted: Extracted | null } | null | undefined;
    return result?.extracted ?? null;
  }

  // Firefox / test environment: DOMParser is available.
  const { extractArticle } = await import('../indexer/extract.js');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return extractArticle(doc);
}

/** Resets module state for tests. */
export function _resetOffscreenForTest(): void {
  _creating = null;
}
