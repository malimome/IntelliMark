import { browser } from '../../platform/index.js';
import { meta, META_KEYS } from '../../storage/meta.js';
import { items } from '../../storage/items.js';
import { snippets, computeHash, type SnippetRow } from '../../storage/snippets.js';
import { hasAllUrls } from '../../platform/permissions.js';
import { handleSnippet } from '../snippet-handler.js';
import { registerHandler } from '../../background/rpc.js';
import { log } from '../../shared/log.js';
import { isCrawlableUrl } from './url-filter.js';
import type { Item } from '../../storage/items.js';
import { getModelId } from '../../models/router.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CrawlState = 'idle' | 'running' | 'paused' | 'cancelled';

export interface CrawlProgress {
  state: CrawlState;
  total: number;
  done: number;
  failed: number;
  cursor: string | null;
  startedAt: number | null;
}

export class PermissionRequiredError extends Error {
  code: string;
  constructor(code: string) {
    super(`Permission required: ${code}`);
    this.name = 'PermissionRequiredError';
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const THROTTLE_MS = 1500;
const FETCH_TIMEOUT_MS = 15000;
const MAX_RETRIES = 3;
const BACKOFF_MS = [2000, 5000, 12000] as const;
const JITTER = 0.2;
const PERSIST_EVERY = 10;

// ---------------------------------------------------------------------------
// Module-level state (reset via _resetCrawlForTest in tests)
// ---------------------------------------------------------------------------

function defaultProgress(): CrawlProgress {
  return { state: 'idle', total: 0, done: 0, failed: 0, cursor: null, startedAt: null };
}

let _state: CrawlProgress = defaultProgress();
let _queue: string[] = [];      // ordered list of itemIds to process
let _loopRunning = false;
let _loopPromise: Promise<void> | null = null;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function withJitter(ms: number): number {
  const factor = 1 + (Math.random() * 2 - 1) * JITTER;
  return Math.round(ms * factor);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function persistProgress(): Promise<void> {
  await meta.set(META_KEYS.CRAWL_PROGRESS, _state);
  await meta.set(META_KEYS.CRAWL_CURSOR, _state.cursor);
}

async function broadcast(): Promise<void> {
  try {
    await browser.runtime.sendMessage({ type: 'crawl-progress', progress: { ..._state } });
  } catch {
    // No receiver open — ignore
  }
}

async function buildQueue(): Promise<string[]> {
  const allItems = await items.query({});
  const ids: string[] = [];
  for (const item of allItems) {
    if (!isCrawlableUrl(item.url)) continue;
    const snippet = await snippets.getByItemId(item.id);
    if (!snippet || snippet.status === 'stale') {
      ids.push(item.id);
    }
  }
  return ids;
}

/** Attempt to fetch one URL; returns the response or throws on network error/abort. */
async function fetchWithTimeout(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { credentials: 'omit', redirect: 'follow', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Mark an item permanently unfetchable via a direct snippets.upsert. */
async function markUnfetchable(item: Item): Promise<void> {
  const canonicalUrl = item.canonicalUrl;
  const hash = await computeHash(canonicalUrl, 'EMPTY');
  const ts = Date.now();
  const stub: SnippetRow = {
    hash,
    itemId: item.id,
    canonicalUrl,
    text: '',
    chunks: [],
    status: 'unfetchable',
    modelId: getModelId(),
    createdAt: ts,
    updatedAt: ts,
    bytes: 0,
  };
  await snippets.upsert(stub);
}

// ---------------------------------------------------------------------------
// Main crawl loop
// ---------------------------------------------------------------------------

async function runLoop(): Promise<void> {
  let batchCount = 0;

  // Find the starting index from cursor
  let startIdx = 0;
  if (_state.cursor !== null) {
    const idx = _queue.indexOf(_state.cursor);
    if (idx >= 0) startIdx = idx;
  }

  for (let i = startIdx; i < _queue.length; i++) {
    if (_state.state !== 'running') break;

    const itemId = _queue[i];
    const item = await items.getById(itemId);
    if (!item) {
      _state.cursor = _queue[i + 1] ?? null;
      continue;
    }

    // Defensive: skip intranet/private URLs that may have slipped into the queue.
    if (!isCrawlableUrl(item.url)) {
      _state.cursor = _queue[i + 1] ?? null;
      continue;
    }

    // Attempt the fetch with retries and backoff
    let succeeded = false;
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      if (_state.state !== 'running') break;

      try {
        const response = await fetchWithTimeout(item.url);

        if (response.status === 429 || response.status >= 500) {
          if (attempt < MAX_RETRIES - 1) {
            await sleep(withJitter(BACKOFF_MS[attempt]));
            continue;
          }
          // Third failure — mark unfetchable
          await markUnfetchable(item);
          _state.failed++;
          break;
        }

        // Success path — delegate HTML parsing to offscreen doc on Chromium
        // (DOMParser unavailable in MV3 service worker); Firefox parses locally.
        const html = await response.text();
        const { parseHtmlAndExtract } = await import('../../background/offscreen.js');
        const extracted = await parseHtmlAndExtract(html, item.url);
        await handleSnippet({ url: item.url, extracted });
        _state.done++;
        succeeded = true;
        break;

      } catch {
        // Network error, timeout, or abort
        if (attempt < MAX_RETRIES - 1) {
          await sleep(withJitter(BACKOFF_MS[attempt]));
        } else {
          await markUnfetchable(item);
          _state.failed++;
        }
      }
    }

    _state.cursor = _queue[i + 1] ?? null;
    batchCount++;
    if (batchCount % PERSIST_EVERY === 0) {
      await persistProgress();
    }

    await broadcast();

    if (_state.state === 'running' && succeeded) {
      await sleep(THROTTLE_MS);
    }
  }

  // Loop completed naturally
  if (_state.state === 'running') {
    _state.state = 'idle';
    _state.cursor = null;
    await persistProgress();
    await broadcast();
    log.info('[bulk-crawl] crawl complete', { done: _state.done, failed: _state.failed });
  }

  _loopRunning = false;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function crawlStart(): Promise<void> {
  if (_state.state === 'running') return;

  const allowed = await hasAllUrls();
  if (!allowed) throw new PermissionRequiredError('no-all-urls');

  const savedProgress = await meta.get<CrawlProgress>(META_KEYS.CRAWL_PROGRESS);
  const savedCursor = await meta.get<string | null>(META_KEYS.CRAWL_CURSOR);

  const prevState = savedProgress?.state ?? null;

  if (prevState === 'paused' && _queue.length > 0) {
    // Resume: keep the existing in-memory queue, restore cursor
    _state.state = 'running';
    _state.cursor = savedCursor ?? _state.cursor;
  } else {
    // Fresh start (cancelled, idle, or no prior state)
    _queue = await buildQueue();
    _state = {
      state: 'running',
      total: _queue.length,
      done: 0,
      failed: 0,
      cursor: _queue[0] ?? null,
      startedAt: Date.now(),
    };
  }

  await persistProgress();

  if (!_loopRunning) {
    _loopRunning = true;
    _loopPromise = runLoop();
  }
}

export async function crawlPause(): Promise<void> {
  if (_state.state !== 'running') return;
  _state.state = 'paused';
  await persistProgress();
  log.info('[bulk-crawl] paused', { done: _state.done, total: _state.total });
}

export async function crawlCancel(): Promise<void> {
  _state.state = 'cancelled';
  _state.cursor = null;
  await meta.delete(META_KEYS.CRAWL_CURSOR);
  await persistProgress();
  _queue = [];
  log.info('[bulk-crawl] cancelled');
}

export async function crawlProgress(): Promise<CrawlProgress> {
  return { ..._state };
}

export function installBulkCrawl(): void {
  registerHandler('crawl-start', async () => {
    await crawlStart();
    return { total: _state.total };
  });
  registerHandler('crawl-pause', async () => { await crawlPause(); });
  registerHandler('crawl-cancel', async () => { await crawlCancel(); });
  registerHandler('crawl-progress', async () => crawlProgress());
  log.info('[bulk-crawl] RPC handlers installed');
}

/** Resets all module-level state — use in test beforeEach/afterEach only. */
export function _resetCrawlForTest(): void {
  _state = defaultProgress();
  _queue = [];
  _loopRunning = false;
  _loopPromise = null;
}

/** Exposes the running loop Promise — use in tests to await completion. */
export function _getLoopPromiseForTest(): Promise<void> | null {
  return _loopPromise;
}

/** Returns the running loop promise, or a resolved promise if no loop is active. */
export function getLoopPromise(): Promise<void> {
  return _loopPromise ?? Promise.resolve();
}
