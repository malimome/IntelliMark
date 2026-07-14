import { describe, it, expect, vi, beforeEach } from 'vitest';

// vi.mock is hoisted — factory must not reference variables declared below it.
vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    tabs: { query: vi.fn() },
    runtime: { sendMessage: vi.fn() },
  },
}));

vi.mock('../../../src/storage/meta.js', () => ({
  meta: { get: vi.fn(), set: vi.fn(async () => {}) },
  META_KEYS: { SIDEBAR_CONTEXT_URL: 'sidebar_context_url' },
}));

import { browser } from '../../../src/platform/index.js';
import { meta } from '../../../src/storage/meta.js';
import { getSidebar } from '../../../src/platform/sidebar.js';

const mockBrowser = browser as unknown as Record<string, unknown> & {
  tabs: { query: ReturnType<typeof vi.fn> };
  runtime: { sendMessage: ReturnType<typeof vi.fn> };
};

describe('getSidebar — isSupported', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('returns true when sidePanel exists (chromium)', () => {
    mockBrowser['sidePanel'] = { open: vi.fn() };
    delete mockBrowser['sidebarAction'];
    expect(getSidebar().isSupported()).toBe(true);
  });

  it('returns true when sidebarAction exists (firefox)', () => {
    delete mockBrowser['sidePanel'];
    mockBrowser['sidebarAction'] = { open: vi.fn() };
    expect(getSidebar().isSupported()).toBe(true);
  });

  it('returns false when neither API is available', () => {
    delete mockBrowser['sidePanel'];
    delete mockBrowser['sidebarAction'];
    expect(getSidebar().isSupported()).toBe(false);
  });
});

describe('getSidebar — open()', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('calls sidePanel.open with active tabId on chromium', async () => {
    const openFn = vi.fn(async () => {});
    mockBrowser['sidePanel'] = { open: openFn };
    delete mockBrowser['sidebarAction'];
    mockBrowser.tabs.query.mockResolvedValue([{ id: 42 }]);
    await getSidebar().open();
    expect(openFn).toHaveBeenCalledWith({ tabId: 42 });
  });

  it('throws when no active tab is found (chromium)', async () => {
    mockBrowser['sidePanel'] = { open: vi.fn() };
    delete mockBrowser['sidebarAction'];
    mockBrowser.tabs.query.mockResolvedValue([]);
    await expect(getSidebar().open()).rejects.toThrow('no active tab found');
  });

  it('calls sidebarAction.open on firefox', async () => {
    delete mockBrowser['sidePanel'];
    const openFn = vi.fn(async () => {});
    mockBrowser['sidebarAction'] = { open: openFn };
    await getSidebar().open();
    expect(openFn).toHaveBeenCalled();
  });
});

describe('getSidebar — setContext()', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('writes URL to meta and broadcasts message', async () => {
    vi.mocked(meta.set).mockResolvedValue(undefined);
    mockBrowser.runtime.sendMessage.mockResolvedValue(undefined);
    await getSidebar().setContext('https://example.com/page');
    expect(vi.mocked(meta.set)).toHaveBeenCalledWith('sidebar_context_url', 'https://example.com/page');
    expect(mockBrowser.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'sidebar-context-changed',
      url: 'https://example.com/page',
    });
  });

  it('writes null and does not throw when sendMessage fails', async () => {
    vi.mocked(meta.set).mockResolvedValue(undefined);
    mockBrowser.runtime.sendMessage.mockRejectedValue(new Error('no listener'));
    await expect(getSidebar().setContext(null)).resolves.toBeUndefined();
    expect(vi.mocked(meta.set)).toHaveBeenCalledWith('sidebar_context_url', null);
  });
});

