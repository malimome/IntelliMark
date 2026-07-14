import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---------------------------------------------------------------------------
// Module mocks — declared before any dynamic imports.
// ---------------------------------------------------------------------------
vi.mock('../../../src/platform/index.js', () => ({ browser: {} }));

vi.mock('../../../src/storage/meta.js', () => ({
  META_KEYS: {
    SIDEBAR_ENABLED: 'sidebar_enabled',
  },
  meta: { get: vi.fn(), set: vi.fn() },
}));

vi.mock('../../../src/platform/sidebar.js', () => ({
  getSidebar: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Lazy imports after vi.mock declarations.
// ---------------------------------------------------------------------------
const { installSidebarContext, _resetSidebarContextForTest } = await import(
  '../../../src/background/sidebar-context.js'
);
const { meta } = await import('../../../src/storage/meta.js');
const { getSidebar } = await import('../../../src/platform/sidebar.js');

const mockMetaGet = vi.mocked(meta.get);
const mockGetSidebar = vi.mocked(getSidebar);

// ---------------------------------------------------------------------------
// Fake browser factory
// ---------------------------------------------------------------------------
type ActivatedCb = (activeInfo: { tabId: number; windowId: number }) => Promise<void> | void;
type UpdatedCb = (
  tabId: number,
  changeInfo: { status?: string; url?: string },
  tab: { url?: string; active?: boolean },
) => Promise<void> | void;

function makeFakeBrowser(tabUrlMap: Map<number, string> = new Map()) {
  const activatedListeners: ActivatedCb[] = [];
  const updatedListeners: UpdatedCb[] = [];

  return {
    _fireActivated: async (tabId: number, windowId = 1) => {
      await Promise.all(activatedListeners.map((f) => f({ tabId, windowId })));
    },
    _fireUpdated: async (
      tabId: number,
      changeInfo: { status?: string; url?: string },
      tab: { url?: string; active?: boolean },
    ) => {
      await Promise.all(updatedListeners.map((f) => f(tabId, changeInfo, tab)));
    },
    tabs: {
      onActivated: {
        addListener: (f: ActivatedCb) => activatedListeners.push(f),
        removeListener: (f: ActivatedCb) => {
          const i = activatedListeners.indexOf(f);
          if (i >= 0) activatedListeners.splice(i, 1);
        },
      },
      onUpdated: {
        addListener: (f: UpdatedCb) => updatedListeners.push(f),
        removeListener: (f: UpdatedCb) => {
          const i = updatedListeners.indexOf(f);
          if (i >= 0) updatedListeners.splice(i, 1);
        },
      },
      get: vi.fn(async (tabId: number) => ({ url: tabUrlMap.get(tabId) })),
    },
  };
}

type FakeBrowser = ReturnType<typeof makeFakeBrowser>;

function makeSidebarMock() {
  const setContext = vi.fn().mockResolvedValue(undefined);
  mockGetSidebar.mockReturnValue({ setContext, open: vi.fn(), isSupported: vi.fn() });
  return { setContext };
}

function setup(tabUrlMap?: Map<number, string>): FakeBrowser {
  const b = makeFakeBrowser(tabUrlMap);
  installSidebarContext(b as unknown as Parameters<typeof installSidebarContext>[0]);
  return b;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('sidebar-context', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    _resetSidebarContextForTest();
    vi.useRealTimers();
  });

  // Test 1: Skip when disabled
  it('skips setContext when SIDEBAR_ENABLED is false', async () => {
    mockMetaGet.mockResolvedValue(false);
    const { setContext } = makeSidebarMock();
    const b = setup();

    await b._fireUpdated(1, { status: 'complete' }, { url: 'https://example.com/', active: true });
    await vi.advanceTimersByTimeAsync(6000);

    expect(setContext).not.toHaveBeenCalled();
  });

  // Test 2: 5s dwell → setContext called with URL
  it('calls setContext with URL after 5s dwell on onUpdated', async () => {
    mockMetaGet.mockResolvedValue(true);
    const { setContext } = makeSidebarMock();
    const b = setup();

    await b._fireUpdated(1, { status: 'complete' }, { url: 'https://example.com/page', active: true });
    expect(setContext).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5000);

    expect(setContext).toHaveBeenCalledWith('https://example.com/page');
  });

  // Test 3: Tab switch before 5s → timer cancelled, setContext NOT called
  it('cancels pending dwell when tab is switched away', async () => {
    mockMetaGet.mockResolvedValue(true);
    const { setContext } = makeSidebarMock();
    const tabUrlMap = new Map([[1, 'https://tab1.example.com/'], [2, 'https://tab2.example.com/']]);
    const b = setup(tabUrlMap);

    // Tab 1 loads a URL
    await b._fireUpdated(1, { status: 'complete' }, { url: 'https://tab1.example.com/', active: true });

    // 4 seconds pass — not yet fired
    await vi.advanceTimersByTimeAsync(4000);
    expect(setContext).not.toHaveBeenCalled();

    // User switches to tab 2 — tab 1's dwell should be cancelled
    await b._fireActivated(2);

    // Advance remaining 1s + 5s more
    await vi.advanceTimersByTimeAsync(6000);

    // Tab 1's setContext must NOT have been called
    expect(setContext).not.toHaveBeenCalledWith('https://tab1.example.com/');
    // Tab 2's setContext fired after its own 5s dwell
    expect(setContext).toHaveBeenCalledWith('https://tab2.example.com/');
  });

  // Test 4: URL change during dwell → restart timer
  it('resets the dwell timer on URL change before 5s', async () => {
    mockMetaGet.mockResolvedValue(true);
    const { setContext } = makeSidebarMock();
    const b = setup();

    await b._fireUpdated(1, { status: 'complete' }, { url: 'https://first.example.com/', active: true });

    // 4s pass, then a new URL loads on same tab
    await vi.advanceTimersByTimeAsync(4000);
    await b._fireUpdated(1, { status: 'complete' }, { url: 'https://second.example.com/', active: true });

    // Another 4s — still not fired (timer reset to 5s from last event)
    await vi.advanceTimersByTimeAsync(4000);
    expect(setContext).not.toHaveBeenCalled();

    // Full 5s from last event
    await vi.advanceTimersByTimeAsync(1000);
    expect(setContext).toHaveBeenCalledWith('https://second.example.com/');
    expect(setContext).not.toHaveBeenCalledWith('https://first.example.com/');
  });

  // Test 5: Non-http URL → skip
  it('skips non-http(s) URLs', async () => {
    mockMetaGet.mockResolvedValue(true);
    const { setContext } = makeSidebarMock();
    const b = setup();

    await b._fireUpdated(1, { status: 'complete' }, { url: 'chrome://newtab/', active: true });
    await vi.advanceTimersByTimeAsync(6000);
    expect(setContext).not.toHaveBeenCalled();

    await b._fireUpdated(1, { status: 'complete' }, { url: 'about:blank', active: true });
    await vi.advanceTimersByTimeAsync(6000);
    expect(setContext).not.toHaveBeenCalled();
  });

  // Test 6: Multiple tabs debounce independently
  it('debounces multiple tabs independently via onUpdated', async () => {
    mockMetaGet.mockResolvedValue(true);
    const { setContext } = makeSidebarMock();
    const b = setup();

    // Two separate tabs load URLs
    await b._fireUpdated(1, { status: 'complete' }, { url: 'https://tab1.example.com/', active: true });
    await b._fireUpdated(2, { status: 'complete' }, { url: 'https://tab2.example.com/', active: true });

    // Reset timer for tab 1 only
    await vi.advanceTimersByTimeAsync(3000);
    await b._fireUpdated(1, { status: 'complete' }, { url: 'https://tab1-v2.example.com/', active: true });

    // 5s from tab 2's initial event: tab 2 fires
    await vi.advanceTimersByTimeAsync(2000);
    expect(setContext).toHaveBeenCalledWith('https://tab2.example.com/');
    expect(setContext).not.toHaveBeenCalledWith('https://tab1-v2.example.com/');

    // 5s from tab 1's reset event: tab 1 fires
    await vi.advanceTimersByTimeAsync(3000);
    expect(setContext).toHaveBeenCalledWith('https://tab1-v2.example.com/');
  });

  // Extra: onUpdated with non-complete status → skip
  it('ignores onUpdated events with status other than complete', async () => {
    mockMetaGet.mockResolvedValue(true);
    const { setContext } = makeSidebarMock();
    const b = setup();

    await b._fireUpdated(1, { status: 'loading' }, { url: 'https://example.com/', active: true });
    await vi.advanceTimersByTimeAsync(6000);
    expect(setContext).not.toHaveBeenCalled();
  });

  // Extra: onActivated with http(s) URL → dwell fires
  it('schedules dwell via onActivated', async () => {
    mockMetaGet.mockResolvedValue(true);
    const { setContext } = makeSidebarMock();
    const tabUrlMap = new Map([[3, 'https://activated.example.com/']]);
    const b = setup(tabUrlMap);

    await b._fireActivated(3);
    await vi.advanceTimersByTimeAsync(5000);

    expect(setContext).toHaveBeenCalledWith('https://activated.example.com/');
  });
});
