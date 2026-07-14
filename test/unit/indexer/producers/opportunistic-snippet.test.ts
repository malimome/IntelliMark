import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---------------------------------------------------------------------------
// Module mocks — declared before any dynamic imports.
// ---------------------------------------------------------------------------
vi.mock('../../../../src/platform/index.js', () => ({ browser: {} }));

vi.mock('../../../../src/platform/permissions.js', () => ({
  hasAllUrls: vi.fn(),
  removeAllUrls: vi.fn(),
}));

vi.mock('../../../../src/storage/meta.js', () => ({
  META_KEYS: {
    SNIPPET_ENABLED: 'snippet_enabled',
    SNIPPET_OPPORTUNISTIC_ENABLED: 'snippet_opportunistic_enabled',
  },
  meta: { get: vi.fn(), set: vi.fn() },
}));

vi.mock('../../../../src/storage/items.js', () => ({
  items: { getByCanonicalUrl: vi.fn() },
}));

vi.mock('../../../../src/storage/snippets.js', () => ({
  snippets: { getByItemId: vi.fn(), getAll: vi.fn() },
}));

vi.mock('../../../../src/indexer/producers/url-filter.js', () => ({
  isCrawlableUrl: vi.fn().mockReturnValue(true),
}));

vi.mock('../../../../src/indexer/snippet-handler.js', () => ({
  handleSnippet: vi.fn().mockResolvedValue(null),
}));

vi.mock('../../../../src/indexer/producers/bulk-crawl.js', () => ({
  crawlProgress: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Lazy imports after vi.mock declarations.
// ---------------------------------------------------------------------------
const {
  installOpportunisticSnippet,
  _resetOpportunisticSnippetForTest,
  setSnippetEnabled,
  setSnippetOpportunistic,
} = await import('../../../../src/indexer/producers/opportunistic-snippet.js');
const { hasAllUrls, removeAllUrls } = await import('../../../../src/platform/permissions.js');
const { meta } = await import('../../../../src/storage/meta.js');
const { items } = await import('../../../../src/storage/items.js');
const { snippets } = await import('../../../../src/storage/snippets.js');
const { handleSnippet } = await import('../../../../src/indexer/snippet-handler.js');

const mockHasAllUrls = vi.mocked(hasAllUrls);
const mockRemoveAllUrls = vi.mocked(removeAllUrls);
const mockMetaGet = vi.mocked(meta.get);
const mockMetaSet = vi.mocked(meta.set);
const mockGetByCanonicalUrl = vi.mocked(items.getByCanonicalUrl);
const mockGetByItemId = vi.mocked(snippets.getByItemId);
const mockHandleSnippet = vi.mocked(handleSnippet);

const FAKE_ITEM = { id: 'item-1', url: 'https://example.com/page', canonicalUrl: 'https://example.com/page' };
const COMPLETE_CI = { status: 'complete' };

// ---------------------------------------------------------------------------
// Fake browser factory
// ---------------------------------------------------------------------------
type TabsCb = (tabId: number, changeInfo: { status?: string }, tab: { url?: string }) => Promise<void> | void;
type MessageCb = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => boolean | undefined | void;

function makeFakeBrowser() {
  const tabsUpdatedListeners: TabsCb[] = [];
  const messageListeners: MessageCb[] = [];
  const executeScript = vi.fn().mockResolvedValue([]);

  return {
    _fireUpdate: (tabId: number, ci: { status?: string }, tab: { url?: string }) =>
      Promise.all(tabsUpdatedListeners.map((f) => f(tabId, ci, tab))),
    _fireMessage: (msg: unknown) => {
      for (const f of messageListeners) f(msg, {}, () => {});
    },
    _executeScript: executeScript,
    tabs: {
      onUpdated: {
        addListener: (f: TabsCb) => tabsUpdatedListeners.push(f),
        removeListener: (f: TabsCb) => {
          const i = tabsUpdatedListeners.indexOf(f);
          if (i >= 0) tabsUpdatedListeners.splice(i, 1);
        },
      },
    },
    scripting: {
      executeScript,
    },
    runtime: {
      onMessage: {
        addListener: (f: MessageCb) => messageListeners.push(f),
        removeListener: (f: MessageCb) => {
          const i = messageListeners.indexOf(f);
          if (i >= 0) messageListeners.splice(i, 1);
        },
      },
    },
  };
}

type FakeBrowser = ReturnType<typeof makeFakeBrowser>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function setup(): FakeBrowser {
  const b = makeFakeBrowser();
  installOpportunisticSnippet(b as unknown as Parameters<typeof installOpportunisticSnippet>[0]);
  return b;
}

async function fireComplete(b: FakeBrowser, tabId = 1, url = 'https://example.com/page') {
  await b._fireUpdate(tabId, COMPLETE_CI, { url });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('opportunistic snippet producer', () => {
  beforeEach(() => {
    _resetOpportunisticSnippetForTest();
    vi.useFakeTimers();

    // Default: all conditions satisfied
    mockMetaGet.mockResolvedValue(true);
    mockHasAllUrls.mockResolvedValue(true);
    mockGetByCanonicalUrl.mockResolvedValue(FAKE_ITEM as unknown as Awaited<ReturnType<typeof items.getByCanonicalUrl>>);
    mockGetByItemId.mockResolvedValue(undefined);
  });

  afterEach(() => {
    _resetOpportunisticSnippetForTest();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('skips when SNIPPET_OPPORTUNISTIC_ENABLED is false', async () => {
    mockMetaGet.mockResolvedValue(false);
    const b = setup();
    await fireComplete(b);
    vi.advanceTimersByTime(3000);
    expect(b._executeScript).not.toHaveBeenCalled();
  });

  it('skips when <all_urls> permission is not granted', async () => {
    mockHasAllUrls.mockResolvedValue(false);
    const b = setup();
    await fireComplete(b);
    vi.advanceTimersByTime(3000);
    expect(b._executeScript).not.toHaveBeenCalled();
  });

  it('skips when no indexed item exists for the URL', async () => {
    mockGetByCanonicalUrl.mockResolvedValue(undefined);
    const b = setup();
    await fireComplete(b);
    vi.advanceTimersByTime(3000);
    expect(b._executeScript).not.toHaveBeenCalled();
  });

  it('skips when a fresh (< 30 days) ok snippet already exists', async () => {
    const freshUpdatedAt = Date.now() - 5 * 24 * 60 * 60 * 1000; // 5 days ago
    mockGetByItemId.mockResolvedValue({
      status: 'ok',
      updatedAt: freshUpdatedAt,
    } as unknown as Awaited<ReturnType<typeof snippets.getByItemId>>);

    const b = setup();
    await fireComplete(b);
    vi.advanceTimersByTime(3000);
    expect(b._executeScript).not.toHaveBeenCalled();
  });

  it('injects when snippet is stale (> 30 days old)', async () => {
    const staleUpdatedAt = Date.now() - 40 * 24 * 60 * 60 * 1000; // 40 days ago
    mockGetByItemId.mockResolvedValue({
      status: 'ok',
      updatedAt: staleUpdatedAt,
    } as unknown as Awaited<ReturnType<typeof snippets.getByItemId>>);

    const b = setup();
    await fireComplete(b);
    await vi.runAllTimersAsync();
    expect(b._executeScript).toHaveBeenCalledOnce();
    expect(b._executeScript).toHaveBeenCalledWith({
      target: { tabId: 1 },
      files: ['content-script/snippet.js'],
    });
  });

  it('happy path: fires executeScript; snippet-extracted message dispatches to handleSnippet', async () => {
    const b = setup();
    await fireComplete(b);
    await vi.runAllTimersAsync();

    expect(b._executeScript).toHaveBeenCalledOnce();
    expect(b._executeScript).toHaveBeenCalledWith({
      target: { tabId: 1 },
      files: ['content-script/snippet.js'],
    });

    // Simulate content-script sending the extracted message back
    const payload = { url: 'https://example.com/page', extracted: { text: 'Hello world', title: 'Test' } };
    b._fireMessage({ type: 'snippet-extracted', payload });
    await vi.runAllTimersAsync();

    expect(mockHandleSnippet).toHaveBeenCalledWith(payload);
  });

  it('debounce: two rapid onUpdated events → only one executeScript call', async () => {
    const b = setup();

    // Fire two events in quick succession (no timer advance between them)
    const p1 = fireComplete(b, 1);
    const p2 = fireComplete(b, 1);
    await Promise.all([p1, p2]);

    // Advance past the debounce window
    await vi.runAllTimersAsync();

    expect(b._executeScript).toHaveBeenCalledOnce();
  });

  it('skips non-http URLs (chrome://, about:blank)', async () => {
    const { isCrawlableUrl } = await import('../../../../src/indexer/producers/url-filter.js');
    // Use real isCrawlableUrl logic for this test
    vi.mocked(isCrawlableUrl).mockImplementation(
      (url) => /^https?:/i.test(url) && !url.startsWith('chrome://'),
    );

    const b = setup();

    await b._fireUpdate(1, COMPLETE_CI, { url: 'chrome://newtab/' });
    await b._fireUpdate(2, COMPLETE_CI, { url: 'about:blank' });
    await vi.runAllTimersAsync();

    expect(b._executeScript).not.toHaveBeenCalled();
  });

  it('skips when changeInfo.status is not "complete"', async () => {
    const b = setup();
    await b._fireUpdate(1, { status: 'loading' }, { url: 'https://example.com/page' });
    await vi.runAllTimersAsync();
    expect(b._executeScript).not.toHaveBeenCalled();
  });

  it('ignores non-snippet runtime messages', async () => {
    const b = setup();
    b._fireMessage({ type: 'some-other-event', payload: {} });
    await vi.runAllTimersAsync();
    expect(mockHandleSnippet).not.toHaveBeenCalled();
  });

  it('logs and continues when executeScript throws', async () => {
    const b = setup();
    b._executeScript.mockRejectedValueOnce(new Error('restricted URL'));
    await fireComplete(b);
    // Should not throw
    await expect(vi.runAllTimersAsync()).resolves.not.toThrow();
    expect(b._executeScript).toHaveBeenCalledOnce();
  });
});

// ---------------------------------------------------------------------------
// Decoupled toggle tests (setSnippetEnabled / setSnippetOpportunistic)
// ---------------------------------------------------------------------------

describe('setSnippetEnabled', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMetaSet.mockResolvedValue(undefined);
    mockMetaGet.mockResolvedValue(undefined);
    mockRemoveAllUrls.mockResolvedValue(true);
  });

  it('enables: verifies <all_urls> is granted then persists SNIPPET_ENABLED=true', async () => {
    mockHasAllUrls.mockResolvedValue(true);
    await setSnippetEnabled(true);
    expect(mockHasAllUrls).toHaveBeenCalledOnce();
    expect(mockMetaSet).toHaveBeenCalledWith('snippet_enabled', true);
  });

  it('enable without permission: throws permission-denied and does NOT persist', async () => {
    mockHasAllUrls.mockResolvedValue(false);
    await expect(setSnippetEnabled(true)).rejects.toThrow('permission-denied');
    expect(mockMetaSet).not.toHaveBeenCalled();
  });

  it('disable: persists SNIPPET_ENABLED=false and revokes <all_urls> when opportunistic is also off', async () => {
    mockMetaGet.mockResolvedValue(false); // SNIPPET_OPPORTUNISTIC_ENABLED = false
    await setSnippetEnabled(false);
    expect(mockMetaSet).toHaveBeenCalledWith('snippet_enabled', false);
    expect(mockRemoveAllUrls).toHaveBeenCalledOnce();
  });

  it('disable: does NOT revoke <all_urls> when opportunistic capture is still enabled', async () => {
    mockMetaGet.mockResolvedValue(true); // SNIPPET_OPPORTUNISTIC_ENABLED = true
    await setSnippetEnabled(false);
    expect(mockMetaSet).toHaveBeenCalledWith('snippet_enabled', false);
    expect(mockRemoveAllUrls).not.toHaveBeenCalled();
  });
});

describe('setSnippetOpportunistic', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMetaSet.mockResolvedValue(undefined);
    mockRemoveAllUrls.mockResolvedValue(true);
  });

  it('enables: verifies <all_urls> is granted then persists SNIPPET_OPPORTUNISTIC_ENABLED=true', async () => {
    mockHasAllUrls.mockResolvedValue(true);
    await setSnippetOpportunistic(true);
    expect(mockHasAllUrls).toHaveBeenCalledOnce();
    expect(mockMetaSet).toHaveBeenCalledWith('snippet_opportunistic_enabled', true);
  });

  it('enable without permission: throws permission-denied and does NOT persist', async () => {
    mockHasAllUrls.mockResolvedValue(false);
    await expect(setSnippetOpportunistic(true)).rejects.toThrow('permission-denied');
    expect(mockMetaSet).not.toHaveBeenCalled();
  });

  it('disable: persists SNIPPET_OPPORTUNISTIC_ENABLED=false, does NOT revoke <all_urls>', async () => {
    await setSnippetOpportunistic(false);
    expect(mockMetaSet).toHaveBeenCalledWith('snippet_opportunistic_enabled', false);
    expect(mockRemoveAllUrls).not.toHaveBeenCalled();
  });
});
