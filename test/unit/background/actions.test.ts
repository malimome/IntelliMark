import { describe, it, expect, vi, beforeEach } from 'vitest';
import { items } from '../../../src/storage/items.js';

vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    runtime: { onMessage: { addListener: vi.fn() } },
    tabs: {
      query: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
    },
    windows: {
      update: vi.fn(),
    },
  },
}));

import { browser } from '../../../src/platform/index.js';
import { smartOpen, openInBackground, topDomains, topFolders, forceNavigate } from '../../../src/background/actions.js';

describe('actions', () => {
  beforeEach(() => {
    vi.mocked(browser.tabs.query).mockReset();
    vi.mocked(browser.tabs.update).mockReset();
    vi.mocked(browser.tabs.create).mockReset();
    vi.mocked(browser.windows.update).mockReset();
  });

  describe('smartOpen', () => {
    it('throws when item not found', async () => {
      await expect(smartOpen('missing-id')).rejects.toThrow('item not found: missing-id');
    });

    it('switches to existing tab when canonicalUrl matches', async () => {
      await items.upsert({ id: 'item1', source: 'bookmark', url: 'https://example.com/', title: 'Example', createdAt: 1, visitCount: 0 });
      vi.mocked(browser.tabs.query).mockResolvedValue([{ id: 42, windowId: 99, url: 'https://example.com/' }] as browser.Tabs.Tab[]);
      vi.mocked(browser.tabs.update).mockResolvedValue({} as browser.Tabs.Tab);
      vi.mocked(browser.windows.update).mockResolvedValue({} as browser.Windows.Window);

      const result = await smartOpen('item1');

      expect(result).toEqual({ action: 'switched', tabId: 42 });
      expect(browser.tabs.update).toHaveBeenCalledWith(42, { active: true });
      expect(browser.windows.update).toHaveBeenCalledWith(99, { focused: true });
    });

    it('navigates the active tab when no open tab matches', async () => {
      await items.upsert({ id: 'item2', source: 'history', url: 'https://other.com/', title: 'Other', createdAt: 1, visitCount: 0 });
      vi.mocked(browser.tabs.query)
        .mockResolvedValueOnce([{ id: 10, windowId: 1, url: 'https://unrelated.com/' }] as browser.Tabs.Tab[])
        .mockResolvedValueOnce([{ id: 10, windowId: 1, url: 'https://unrelated.com/' }] as browser.Tabs.Tab[]);
      vi.mocked(browser.tabs.update).mockResolvedValue({} as browser.Tabs.Tab);

      const result = await smartOpen('item2');

      expect(result).toEqual({ action: 'navigated', tabId: 10 });
      expect(browser.tabs.update).toHaveBeenCalledWith(10, { url: 'https://other.com/' });
    });
  });

  describe('openInBackground', () => {
    it('creates a tab for each known id and skips unknown ids', async () => {
      await items.upsert({ id: 'bg1', source: 'bookmark', url: 'https://a.com/', title: 'A', createdAt: 1, visitCount: 0 });
      await items.upsert({ id: 'bg2', source: 'bookmark', url: 'https://b.com/', title: 'B', createdAt: 1, visitCount: 0 });
      vi.mocked(browser.tabs.create).mockResolvedValue({} as browser.Tabs.Tab);

      const result = await openInBackground(['bg1', 'missing', 'bg2']);

      expect(result).toEqual({ opened: 2 });
      expect(browser.tabs.create).toHaveBeenCalledTimes(2);
      expect(browser.tabs.create).toHaveBeenCalledWith({ url: 'https://a.com/', active: false });
      expect(browser.tabs.create).toHaveBeenCalledWith({ url: 'https://b.com/', active: false });
    });

    it('returns opened: 0 when all ids are missing', async () => {
      const result = await openInBackground(['x', 'y']);
      expect(result).toEqual({ opened: 0 });
    });
  });

  describe('topDomains', () => {
    it('returns top-N domains by item count', async () => {
      await items.upsert({ id: 'd1', source: 'bookmark', url: 'https://github.com/a', title: 'A', createdAt: 1, visitCount: 0 });
      await items.upsert({ id: 'd2', source: 'bookmark', url: 'https://github.com/b', title: 'B', createdAt: 1, visitCount: 0 });
      await items.upsert({ id: 'd3', source: 'bookmark', url: 'https://npm.com/x', title: 'X', createdAt: 1, visitCount: 0 });

      const result = await topDomains(2);

      expect(result[0]).toBe('github.com');
      expect(result.length).toBeLessThanOrEqual(2);
    });

    it('returns empty array when there are no items', async () => {
      expect(await topDomains(5)).toEqual([]);
    });
  });

  describe('topFolders', () => {
    it('returns top-N folders by item count', async () => {
      await items.upsert({ id: 'f1', source: 'bookmark', url: 'https://a.com/', title: 'A', folderPath: ['Work'], createdAt: 1, visitCount: 0 });
      await items.upsert({ id: 'f2', source: 'bookmark', url: 'https://b.com/', title: 'B', folderPath: ['Work'], createdAt: 1, visitCount: 0 });
      await items.upsert({ id: 'f3', source: 'bookmark', url: 'https://c.com/', title: 'C', folderPath: ['Personal'], createdAt: 1, visitCount: 0 });

      const result = await topFolders(2);

      expect(result[0]).toBe('Work');
      expect(result.length).toBeLessThanOrEqual(2);
    });

    it('skips items with no folderPath', async () => {
      await items.upsert({ id: 'nf1', source: 'history', url: 'https://x.com/', title: 'X', createdAt: 1, visitCount: 0 });
      expect(await topFolders(5)).toEqual([]);
    });
  });
});

describe('forceNavigate', () => {
  beforeEach(() => {
    vi.mocked(browser.tabs.query).mockReset();
    vi.mocked(browser.tabs.update).mockReset();
  });

  it('navigates the active tab to the item url', async () => {
    await items.upsert({ id: 'fn1', source: 'bookmark', url: 'https://force.com/', title: 'Force', createdAt: 1, visitCount: 0 });
    vi.mocked(browser.tabs.query).mockResolvedValue([{ id: 7, windowId: 1, url: 'https://current.com/' }] as browser.Tabs.Tab[]);
    vi.mocked(browser.tabs.update).mockResolvedValue({} as browser.Tabs.Tab);

    const result = await forceNavigate('fn1');

    expect(result).toEqual({ tabId: 7 });
    expect(browser.tabs.update).toHaveBeenCalledWith(7, { url: 'https://force.com/' });
  });

  it('throws when item is not found', async () => {
    await expect(forceNavigate('missing')).rejects.toThrow('item not found: missing');
  });
});
