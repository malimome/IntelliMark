import { describe, it, expect, vi, beforeEach } from 'vitest';
import { meta, META_KEYS } from '../../../src/storage/meta.js';
import { jobs } from '../../../src/storage/jobs.js';
import { _resetHistoryProducerForTests } from '../../../src/indexer/producers/history.js';

vi.mock('../../../src/platform/index.js', () => ({ browser: {} }));

import { installBookmarksListeners } from '../../../src/indexer/producers/bookmarks.js';
import { installHistoryListeners } from '../../../src/indexer/producers/history.js';
import { installTabsListeners } from '../../../src/indexer/producers/tabs.js';

type BookmarkNode = { id: string; url?: string; title: string; parentId?: string };

function makeBookmarkBrowser() {
  const created: Array<(id: string, node: BookmarkNode) => Promise<void> | void> = [];
  const removed: Array<(id: string) => Promise<void> | void> = [];
  return {
    _fire: {
      created: (id: string, node: BookmarkNode) => Promise.all(created.map((f) => f(id, node))),
      removed: (id: string) => Promise.all(removed.map((f) => f(id))),
    },
    bookmarks: {
      onCreated: { addListener: (f: (id: string, node: BookmarkNode) => void) => created.push(f) },
      onChanged: { addListener: vi.fn() },
      onRemoved: { addListener: (f: (id: string) => void) => removed.push(f) },
      onMoved: { addListener: vi.fn() },
      get: vi.fn(async () => []),
    },
  };
}

function makeHistoryBrowser() {
  const visited: Array<(item: { url?: string; title?: string }) => Promise<void> | void> = [];
  const alarmListeners: Array<(alarm: { name: string }) => void | Promise<void>> = [];
  const sessionStore: Record<string, unknown> = {};
  return {
    _fire: {
      visited: (item: { url?: string; title?: string }) => Promise.all(visited.map((f) => f(item))),
      alarm: async (name: string) => { await Promise.all(alarmListeners.map((f) => f({ name }))); },
    },
    history: {
      onVisited: { addListener: (f: (item: { url?: string; title?: string }) => void) => visited.push(f) },
    },
    alarms: {
      create: vi.fn((name: string) => { /* store last alarm name for tests */ (makeHistoryBrowser as unknown as { _lastAlarm: string })._lastAlarm = name; }),
      onAlarm: { addListener: (f: (alarm: { name: string }) => void) => alarmListeners.push(f) },
    },
    storage: {
      session: {
        get: vi.fn(async (key: string) => ({ [key]: sessionStore[key] })),
        set: vi.fn(async (obj: Record<string, unknown>) => { Object.assign(sessionStore, obj); }),
        remove: vi.fn(async (key: string) => { delete sessionStore[key]; }),
      },
    },
  };
}

function makeTabsBrowser() {
  const updated: Array<(tabId: number, changeInfo: { status?: string }, tab: { url?: string; title?: string }) => Promise<void> | void> = [];
  return {
    _fire: {
      updated: (tabId: number, changeInfo: { status?: string }, tab: { url?: string; title?: string }) =>
        Promise.all(updated.map((f) => f(tabId, changeInfo, tab))),
    },
    tabs: {
      onUpdated: {
        addListener: (f: (tabId: number, changeInfo: { status?: string }, tab: { url?: string; title?: string }) => void) =>
          updated.push(f),
      },
      onRemoved: { addListener: vi.fn() },
    },
    storage: {},
  };
}

describe('producers — bookmark source flag', () => {
  beforeEach(async () => {
    await meta.delete(META_KEYS.SOURCE_ENABLED_BOOKMARK);
  });

  it('enqueues when flag is undefined (default enabled)', async () => {
    const b = makeBookmarkBrowser();
    installBookmarksListeners(b as unknown as Parameters<typeof installBookmarksListeners>[0]);
    await b._fire.created('bm1', { id: 'bm1', url: 'https://example.com/', title: 'Ex' });
    const pending = await jobs.pending();
    expect(pending.some((j) => j.type === 'index-bookmark')).toBe(true);
  });

  it('does NOT enqueue when SOURCE_ENABLED_BOOKMARK is false', async () => {
    await meta.set(META_KEYS.SOURCE_ENABLED_BOOKMARK, false);
    const b = makeBookmarkBrowser();
    installBookmarksListeners(b as unknown as Parameters<typeof installBookmarksListeners>[0]);
    const countBefore = (await jobs.pending()).length;
    await b._fire.created('bm2', { id: 'bm2', url: 'https://flagged.com/', title: 'Flagged' });
    const countAfter = (await jobs.pending()).length;
    expect(countAfter).toBe(countBefore);
  });

  it('does NOT enqueue remove when SOURCE_ENABLED_BOOKMARK is false', async () => {
    await meta.set(META_KEYS.SOURCE_ENABLED_BOOKMARK, false);
    const b = makeBookmarkBrowser();
    installBookmarksListeners(b as unknown as Parameters<typeof installBookmarksListeners>[0]);
    const countBefore = (await jobs.pending()).length;
    await b._fire.removed('bm3');
    const countAfter = (await jobs.pending()).length;
    expect(countAfter).toBe(countBefore);
  });
});

describe('producers — history source flag', () => {
  beforeEach(async () => {
    await meta.delete(META_KEYS.SOURCE_ENABLED_HISTORY);
    _resetHistoryProducerForTests();
  });

  it('enqueues (via alarm) when flag undefined', async () => {
    const b = makeHistoryBrowser();
    installHistoryListeners(b as unknown as Parameters<typeof installHistoryListeners>[0]);
    await b._fire.visited({ url: 'https://history.com/', title: 'History' });
    const alarmName = (b.alarms.create as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
    await b._fire.alarm(alarmName);
    const pending = await jobs.pending();
    expect(pending.some((j) => j.type === 'index-history')).toBe(true);
  });

  it('does NOT enqueue when SOURCE_ENABLED_HISTORY is false', async () => {
    await meta.set(META_KEYS.SOURCE_ENABLED_HISTORY, false);
    const b = makeHistoryBrowser();
    installHistoryListeners(b as unknown as Parameters<typeof installHistoryListeners>[0]);
    const countBefore = (await jobs.pending()).length;
    await b._fire.visited({ url: 'https://blocked-history.com/', title: 'Blocked' });
    expect(b.alarms.create).not.toHaveBeenCalled();
    const countAfter = (await jobs.pending()).length;
    expect(countAfter).toBe(countBefore);
  });
});

describe('producers — tabs source flag', () => {
  beforeEach(async () => {
    await meta.delete(META_KEYS.SOURCE_ENABLED_TAB);
  });

  it('enqueues when flag undefined', async () => {
    const b = makeTabsBrowser();
    installTabsListeners(b as unknown as Parameters<typeof installTabsListeners>[0]);
    await b._fire.updated(1, { status: 'complete' }, { url: 'https://tabs.com/', title: 'Tab' });
    const pending = await jobs.pending();
    expect(pending.some((j) => j.type === 'index-tab')).toBe(true);
  });

  it('does NOT enqueue when SOURCE_ENABLED_TAB is false', async () => {
    await meta.set(META_KEYS.SOURCE_ENABLED_TAB, false);
    const b = makeTabsBrowser();
    installTabsListeners(b as unknown as Parameters<typeof installTabsListeners>[0]);
    const countBefore = (await jobs.pending()).length;
    await b._fire.updated(2, { status: 'complete' }, { url: 'https://blocked-tab.com/', title: 'Blocked' });
    const countAfter = (await jobs.pending()).length;
    expect(countAfter).toBe(countBefore);
  });
});

