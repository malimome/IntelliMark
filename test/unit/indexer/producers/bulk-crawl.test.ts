import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Item } from '../../../../src/storage/items.js';
import type { SnippetRow } from '../../../../src/storage/snippets.js';

// ---------------------------------------------------------------------------
// Module mocks — declared before any dynamic imports.
// ---------------------------------------------------------------------------

vi.mock('../../../../src/platform/index.js', () => ({ browser: {} }));

vi.mock('../../../../src/platform/permissions.js', () => ({
  hasAllUrls: vi.fn(),
}));

vi.mock('../../../../src/storage/meta.js', () => ({
  META_KEYS: {
    CRAWL_CURSOR: 'crawl_cursor',
    CRAWL_PROGRESS: 'crawl_progress',
  },
  meta: { get: vi.fn(), set: vi.fn(), delete: vi.fn() },
}));

vi.mock('../../../../src/storage/items.js', () => ({
  items: { query: vi.fn(), getById: vi.fn() },
}));

vi.mock('../../../../src/storage/snippets.js', () => ({
  snippets: { getByItemId: vi.fn(), upsert: vi.fn() },
  computeHash: vi.fn().mockResolvedValue('fakehash12345678901234567890123'),
}));

vi.mock('../../../../src/indexer/snippet-handler.js', () => ({
  handleSnippet: vi.fn().mockResolvedValue(null),
}));

vi.mock('../../../../src/background/rpc.js', () => ({
  registerHandler: vi.fn(),
}));

vi.mock('../../../../src/background/offscreen.js', () => ({
  parseHtmlAndExtract: vi.fn().mockResolvedValue({
    text: 'Article text', title: 'Test', byline: null, siteName: null, lang: null, excerpt: null,
  }),
  _resetOffscreenForTest: vi.fn(),
}));

vi.mock('../../../../src/indexer/producers/url-filter.js', () => ({
  isCrawlableUrl: vi.fn().mockReturnValue(true),
}));

vi.mock('../../../../src/shared/log.js', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../../../../src/models/router.js', () => ({
  getModelId: vi.fn().mockReturnValue('local:MiniLM-L6-v2'),
}));

// ---------------------------------------------------------------------------
// Lazy imports after vi.mock declarations.
// ---------------------------------------------------------------------------

const {
  crawlStart, crawlPause, crawlCancel, crawlProgress,
  installBulkCrawl, _resetCrawlForTest, _getLoopPromiseForTest, PermissionRequiredError,
} = await import('../../../../src/indexer/producers/bulk-crawl.js');

const { hasAllUrls } = await import('../../../../src/platform/permissions.js');
const { meta } = await import('../../../../src/storage/meta.js');
const { items } = await import('../../../../src/storage/items.js');
const { snippets, computeHash } = await import('../../../../src/storage/snippets.js');
const { handleSnippet } = await import('../../../../src/indexer/snippet-handler.js');
const { parseHtmlAndExtract } = await import('../../../../src/background/offscreen.js');
const { isCrawlableUrl } = await import('../../../../src/indexer/producers/url-filter.js');
const { getModelId } = await import('../../../../src/models/router.js');
const platformMod = await import('../../../../src/platform/index.js');

const mockHasAllUrls = vi.mocked(hasAllUrls);
const mockMetaGet = vi.mocked(meta.get);
const mockMetaSet = vi.mocked(meta.set);
const mockMetaDelete = vi.mocked(meta.delete);
const mockItemsQuery = vi.mocked(items.query);
const mockItemsGetById = vi.mocked(items.getById);
const mockSnippetsGetByItemId = vi.mocked(snippets.getByItemId);
const mockSnippetsUpsert = vi.mocked(snippets.upsert);
const mockHandleSnippet = vi.mocked(handleSnippet);
const mockComputeHash = vi.mocked(computeHash);
const mockParseHtmlAndExtract = vi.mocked(parseHtmlAndExtract);
const mockIsCrawlableUrl = vi.mocked(isCrawlableUrl);
const mockGetModelId = vi.mocked(getModelId);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fakeItem(id: string, url = `https://example.com/${id}`): Item {
  return {
    id, url, canonicalUrl: url, title: id,
    domain: 'example.com', source: 'bookmark', createdAt: 1000,
  } as unknown as Item;
}

function fakeSnippet(status: SnippetRow['status']): SnippetRow {
  return { status } as unknown as SnippetRow;
}

function okResponse(): Response {
  return new Response('<!DOCTYPE html><html><body><p>Hello</p></body></html>', { status: 200 });
}

let mockSendMessage: ReturnType<typeof vi.fn>;

/**
 * Drive fake timers until the crawl loop completes (state !== 'running').
 * Each advance is 2000ms; max 50 iterations covers 3 items × (1.5s + backoff).
 */
async function drainLoop(maxAdvances = 50): Promise<void> {
  const loopPromise = _getLoopPromiseForTest();
  if (!loopPromise) return;
  // Race: either the loop finishes or we advance timers enough times
  let done = false;
  loopPromise.finally(() => { done = true; }).catch(() => {});
  for (let i = 0; i < maxAdvances && !done; i++) {
    await vi.advanceTimersByTimeAsync(2000);
    // Flush any resulting microtasks
    await Promise.resolve();
    await Promise.resolve();
    if (done) break;
  }
}

// ---------------------------------------------------------------------------
// Setup / teardown
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.useFakeTimers();
  // resetAllMocks clears call history AND implementations (incl. Once queues)
  vi.resetAllMocks();
  _resetCrawlForTest();

  // Re-establish permanent mock defaults after reset
  mockHasAllUrls.mockResolvedValue(true);
  mockMetaGet.mockResolvedValue(undefined);
  mockMetaSet.mockResolvedValue(undefined);
  mockMetaDelete.mockResolvedValue(undefined);
  mockSnippetsGetByItemId.mockResolvedValue(undefined);
  mockSnippetsUpsert.mockResolvedValue(undefined);
  mockHandleSnippet.mockResolvedValue(null);
  mockComputeHash.mockResolvedValue('fakehash12345678901234567890123');
  mockParseHtmlAndExtract.mockResolvedValue({
    text: 'Article text', title: 'Test', byline: null, siteName: null, lang: null, excerpt: null,
  });
  mockIsCrawlableUrl.mockReturnValue(true);
  mockGetModelId.mockReturnValue('local:MiniLM-L6-v2');

  // Wire fresh sendMessage spy
  mockSendMessage = vi.fn().mockResolvedValue(undefined);
  (platformMod.browser as Record<string, unknown>).runtime = { sendMessage: mockSendMessage };

  global.fetch = vi.fn().mockImplementation(() => Promise.resolve(okResponse()));
});

afterEach(() => {
  _resetCrawlForTest();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('bulk-crawl producer', () => {

  // installBulkCrawl registers handlers
  describe('installBulkCrawl', () => {
    it('registers crawl-start, crawl-pause, crawl-cancel, crawl-progress handlers', async () => {
      const { registerHandler } = await import('../../../../src/background/rpc.js');
      const mockReg = vi.mocked(registerHandler);
      mockReg.mockClear();
      installBulkCrawl();
      expect(mockReg).toHaveBeenCalledTimes(4);
      const methods = mockReg.mock.calls.map(([m]) => m);
      expect(methods).toContain('crawl-start');
      expect(methods).toContain('crawl-pause');
      expect(methods).toContain('crawl-cancel');
      expect(methods).toContain('crawl-progress');
    });
  });

  // Test 1: crawlStart throws when <all_urls> missing
  it('crawlStart throws PermissionRequiredError when <all_urls> not granted', async () => {
    mockHasAllUrls.mockResolvedValue(false);
    await expect(crawlStart()).rejects.toBeInstanceOf(PermissionRequiredError);
    await expect(crawlStart()).rejects.toMatchObject({ code: 'no-all-urls' });
  });

  // Test 2: Happy path — 3 items → handleSnippet called 3× → state:idle
  it('happy path: 3 items without snippets → handleSnippet called 3× → state idle', async () => {
    const item1 = fakeItem('a');
    const item2 = fakeItem('b');
    const item3 = fakeItem('c');
    mockItemsQuery.mockResolvedValue([item1, item2, item3]);
    mockItemsGetById
      .mockResolvedValueOnce(item1)
      .mockResolvedValueOnce(item2)
      .mockResolvedValueOnce(item3);

    await crawlStart();
    await drainLoop();

    expect(mockHandleSnippet).toHaveBeenCalledTimes(3);
    const prog = await crawlProgress();
    expect(prog.state).toBe('idle');
    expect(prog.done).toBe(3);
    expect(prog.failed).toBe(0);
  });

  // Test 3: Rate limiting — 1500ms between fetches
  it('rate limiting: second fetch fires only after ~1500ms throttle', async () => {
    const item1 = fakeItem('a');
    const item2 = fakeItem('b');
    mockItemsQuery.mockResolvedValue([item1, item2]);
    mockItemsGetById
      .mockResolvedValueOnce(item1)
      .mockResolvedValueOnce(item2);

    await crawlStart();

    // Flush microtasks for first fetch to complete
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();

    expect(global.fetch).toHaveBeenCalledTimes(1);

    // Advance by less than throttle — second fetch should NOT fire
    await vi.advanceTimersByTimeAsync(1400);
    await Promise.resolve();
    expect(global.fetch).toHaveBeenCalledTimes(1);

    // Advance past throttle window
    await vi.advanceTimersByTimeAsync(200);
    await Promise.resolve(); await Promise.resolve();

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  // Test 4: 429 → 3 retries → snippets.upsert(unfetchable)
  it('429 response → 3 retry attempts → snippets.upsert with status unfetchable', async () => {
    const item1 = fakeItem('a');
    mockItemsQuery.mockResolvedValue([item1]);
    mockItemsGetById.mockResolvedValue(item1);
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(
      () => Promise.resolve(new Response('', { status: 429 })),
    );

    await crawlStart();
    await drainLoop();

    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(mockSnippetsUpsert).toHaveBeenCalledWith(expect.objectContaining({ status: 'unfetchable' }));
    // modelId must come from router.getModelId(), not the old 'unknown' placeholder
    expect(mockSnippetsUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: 'local:MiniLM-L6-v2' }),
    );
    const prog = await crawlProgress();
    expect(prog.failed).toBe(1);
    expect(prog.state).toBe('idle');
  });

  // Test 5: Cursor resume — pause after 1 URL, resume without reseeding queue
  it('cursor resume: pause after 1st item, crawlStart reuses in-memory queue', async () => {
    const item1 = fakeItem('a');
    const item2 = fakeItem('b');
    const item3 = fakeItem('c');
    mockItemsQuery.mockResolvedValue([item1, item2, item3]);

    let fetchCalls = 0;
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      fetchCalls++;
      if (fetchCalls === 1) void crawlPause();
      return okResponse();
    });

    mockItemsGetById
      .mockResolvedValueOnce(item1)
      .mockResolvedValueOnce(item2)
      .mockResolvedValueOnce(item3);

    await crawlStart();
    await drainLoop();

    expect(fetchCalls).toBe(1);
    expect((await crawlProgress()).state).toBe('paused');
    expect(mockItemsQuery).toHaveBeenCalledTimes(1);

    // Resume — state is 'paused' and queue is still in memory → no reseed
    // Simulate meta returning paused state
    mockMetaGet.mockImplementation(async (key) => {
      if (key === 'crawl_progress') {
        return { state: 'paused', done: 1, failed: 0, total: 3, cursor: 'b', startedAt: null };
      }
      if (key === 'crawl_cursor') return 'b';
      return undefined;
    });

    await crawlStart();
    await drainLoop();

    // items.query must have been called only once (no reseed on resume)
    expect(mockItemsQuery).toHaveBeenCalledTimes(1);
    expect(fetchCalls).toBe(3);
    const finalProg = await crawlProgress();
    expect(finalProg.state).toBe('idle');
    expect(finalProg.done).toBe(3);
  });

  // Test 6: Cancel clears cursor and stops loop
  it('cancel clears cursor, stops loop', async () => {
    const items_ = [fakeItem('a'), fakeItem('b'), fakeItem('c')];
    mockItemsQuery.mockResolvedValue(items_);

    let fetchCalls = 0;
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      fetchCalls++;
      if (fetchCalls === 1) void crawlCancel();
      return okResponse();
    });

    mockItemsGetById
      .mockResolvedValueOnce(items_[0])
      .mockResolvedValueOnce(items_[1])
      .mockResolvedValueOnce(items_[2]);

    await crawlStart();
    await drainLoop();

    expect(fetchCalls).toBe(1);
    const prog = await crawlProgress();
    expect(prog.state).toBe('cancelled');
    expect(prog.cursor).toBeNull();
    expect(mockMetaDelete).toHaveBeenCalledWith('crawl_cursor');
  });

  // Test 7: Progress broadcast after each URL
  it('broadcasts crawl-progress with {type, progress} after each URL', async () => {
    const item1 = fakeItem('a');
    const item2 = fakeItem('b');
    mockItemsQuery.mockResolvedValue([item1, item2]);
    mockItemsGetById
      .mockResolvedValueOnce(item1)
      .mockResolvedValueOnce(item2);

    await crawlStart();
    await drainLoop();

    const broadcasts = mockSendMessage.mock.calls.filter(
      ([msg]) => (msg as { type: string }).type === 'crawl-progress',
    );
    expect(broadcasts.length).toBeGreaterThanOrEqual(2);
    for (const [msg] of broadcasts) {
      expect(msg).toMatchObject({ type: 'crawl-progress', progress: expect.any(Object) });
    }
  });

  // Test 8: Skips items with status:ok snippets
  it('skips items that already have status:ok snippets during queue build', async () => {
    const item1 = fakeItem('a');
    const item2 = fakeItem('b');
    mockItemsQuery.mockResolvedValue([item1, item2]);
    mockSnippetsGetByItemId
      .mockResolvedValueOnce(fakeSnippet('ok'))  // item1 has ok → skip
      .mockResolvedValueOnce(undefined);           // item2 → process
    mockItemsGetById.mockResolvedValue(item2);

    await crawlStart();
    await drainLoop();

    expect(mockHandleSnippet).toHaveBeenCalledTimes(1);
    expect(mockHandleSnippet).toHaveBeenCalledWith(
      expect.objectContaining({ url: item2.url }),
    );
    const prog = await crawlProgress();
    expect(prog.total).toBe(1);
  });

  // Extra: sendMessage errors are swallowed
  it('does not throw when runtime.sendMessage has no receiver', async () => {
    const item1 = fakeItem('a');
    mockItemsQuery.mockResolvedValue([item1]);
    mockItemsGetById.mockResolvedValue(item1);
    mockSendMessage.mockRejectedValue(new Error('Could not establish connection'));

    await crawlStart();
    await expect(drainLoop()).resolves.not.toThrow();
  });

  // crawlProgress snapshot
  it('crawlProgress returns current state snapshot without side effects', async () => {
    const prog = await crawlProgress();
    expect(prog).toMatchObject({
      state: 'idle', total: 0, done: 0, failed: 0, cursor: null, startedAt: null,
    });
  });
});
