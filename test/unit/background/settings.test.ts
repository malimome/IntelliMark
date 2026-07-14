import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock platform/permissions so clearAll's dynamic import is intercepted.
vi.mock('../../../src/platform/permissions.js', () => ({
  removeAllUrls: vi.fn().mockResolvedValue(true),
  hasAllUrls: vi.fn().mockResolvedValue(false),
  requestAllUrls: vi.fn().mockResolvedValue(false),
}));

// Mock bulk-crawl so clearAll can cancel the crawl without running actual loop logic.
vi.mock('../../../src/indexer/producers/bulk-crawl.js', () => ({
  crawlCancel: vi.fn().mockResolvedValue(undefined),
  getLoopPromise: vi.fn().mockResolvedValue(undefined),
}));

import { items } from '../../../src/storage/items.js';
import { vectors } from '../../../src/storage/vectors.js';
import { meta, META_KEYS } from '../../../src/storage/meta.js';
import { STORAGE_BUDGET_BYTES, SEARCH_SETTINGS_DEFAULT } from '../../../src/shared/config.js';
import { createLex } from '../../../src/query/lex.js';
import { setSharedLex } from '../../../src/indexer/handlers.js';
import {
  sourcesGet,
  sourcesToggle,
  storageUsage,
  storageUsageDetailed,
  storageSetBudget,
  clearAll,
  searchSettingsGet,
  searchSettingsSet,
} from '../../../src/background/settings.js';
import { removeAllUrls } from '../../../src/platform/permissions.js';
import { crawlCancel } from '../../../src/indexer/producers/bulk-crawl.js';

// Provide a shared lex for clearAll tests.
const lex = createLex();
setSharedLex(lex);

describe('settings — sourcesGet', () => {
  it('defaults all to true when meta is empty', async () => {
    const state = await sourcesGet();
    expect(state).toEqual({ bookmark: true, history: true, tab: true });
  });

  it('returns false for explicitly disabled source', async () => {
    await meta.set(META_KEYS.SOURCE_ENABLED_HISTORY, false);
    const state = await sourcesGet();
    expect(state.history).toBe(false);
    expect(state.bookmark).toBe(true);
    expect(state.tab).toBe(true);
  });
});

describe('settings — sourcesToggle', () => {
  it('toggle bookmark to false is reflected by sourcesGet', async () => {
    await sourcesToggle('bookmark', false);
    const state = await sourcesGet();
    expect(state.bookmark).toBe(false);
  });

  it('toggle back to true restores default', async () => {
    await sourcesToggle('bookmark', false);
    await sourcesToggle('bookmark', true);
    const state = await sourcesGet();
    expect(state.bookmark).toBe(true);
  });

  it('toggle tab to false', async () => {
    await sourcesToggle('tab', false);
    const state = await sourcesGet();
    expect(state.tab).toBe(false);
  });
});

describe('settings — storageUsage', () => {
  beforeEach(async () => {
    await items.upsert({ id: 'u1', source: 'bookmark', url: 'https://a.com/', title: 'A', createdAt: 1000, visitCount: 0 });
    await items.upsert({ id: 'u2', source: 'history', url: 'https://b.com/', title: 'B', createdAt: 1000, visitCount: 1 });
  });

  it('returns items count matching seeded data', async () => {
    const usage = await storageUsage();
    expect(usage.items).toBeGreaterThanOrEqual(2);
  });

  it('returns snippets count as 0 (Phase 3 deferred)', async () => {
    const usage = await storageUsage();
    expect(usage.snippets).toBe(0);
  });

  it('returns CONFIG default budget when no meta key', async () => {
    const usage = await storageUsage();
    expect(usage.budgetBytes).toBe(STORAGE_BUDGET_BYTES);
  });

  it('returns stored budget when meta key is set', async () => {
    await meta.set(META_KEYS.STORAGE_BUDGET_BYTES, 100 * 1024 * 1024);
    const usage = await storageUsage();
    expect(usage.budgetBytes).toBe(100 * 1024 * 1024);
  });
});

describe('settings — storageSetBudget', () => {
  it('stores the value', async () => {
    await storageSetBudget(80 * 1024 * 1024);
    const stored = await meta.get<number>(META_KEYS.STORAGE_BUDGET_BYTES);
    expect(stored).toBe(80 * 1024 * 1024);
  });

  it('clamps below 10 MB to 10 MB', async () => {
    await storageSetBudget(1 * 1024 * 1024);
    const stored = await meta.get<number>(META_KEYS.STORAGE_BUDGET_BYTES);
    expect(stored).toBe(10 * 1024 * 1024);
  });

  it('clamps above 500 MB to 500 MB', async () => {
    await storageSetBudget(600 * 1024 * 1024);
    const stored = await meta.get<number>(META_KEYS.STORAGE_BUDGET_BYTES);
    expect(stored).toBe(500 * 1024 * 1024);
  });
});

describe('settings — clearAll', () => {
  it('empties items, vectors stores and resets lex', async () => {
    // Seed some data
    await items.upsert({ id: 'c1', source: 'bookmark', url: 'https://c.com/', title: 'C', createdAt: 1000, visitCount: 0 });
    lex.add({ id: 'c1', title: 'C', url: 'https://c.com/' });
    expect(await items.count()).toBeGreaterThan(0);

    await clearAll();

    expect(await items.count()).toBe(0);
    expect(await vectors.count()).toBe(0);
    expect(lex.size()).toBe(0);
  });

  it('calls removeAllUrls to revoke <all_urls> permission', async () => {
    const mockRemove = vi.mocked(removeAllUrls);
    mockRemove.mockClear();

    await clearAll();

    expect(mockRemove).toHaveBeenCalledOnce();
  });

  it('cancels any running crawl before wiping data', async () => {
    const mockCrawlCancel = vi.mocked(crawlCancel);
    mockCrawlCancel.mockClear();

    await clearAll();

    expect(mockCrawlCancel).toHaveBeenCalledOnce();
  });
});

describe('settings — searchSettingsGet', () => {
  it('returns CONFIG defaults when no meta keys set', async () => {
    const s = await searchSettingsGet();
    expect(s.scoreFloor).toBe(SEARCH_SETTINGS_DEFAULT.scoreFloor);
    expect(s.halflifeDays).toBe(SEARCH_SETTINGS_DEFAULT.halflifeDays);
    expect(s.historyInZeroState).toBe(SEARCH_SETTINGS_DEFAULT.historyInZeroState);
  });
});

describe('settings — searchSettingsSet', () => {
  it('persists scoreFloor and reads it back', async () => {
    await searchSettingsSet({ scoreFloor: 0.5 });
    const s = await searchSettingsGet();
    expect(s.scoreFloor).toBe(0.5);
  });

  it('persists halflifeDays and reads it back', async () => {
    await searchSettingsSet({ halflifeDays: 60 });
    const s = await searchSettingsGet();
    expect(s.halflifeDays).toBe(60);
  });

  it('persists historyInZeroState=true', async () => {
    await searchSettingsSet({ historyInZeroState: true });
    const s = await searchSettingsGet();
    expect(s.historyInZeroState).toBe(true);
  });

  it('rejects scoreFloor < 0', async () => {
    await expect(searchSettingsSet({ scoreFloor: -0.1 })).rejects.toThrow();
  });

  it('rejects scoreFloor > 1', async () => {
    await expect(searchSettingsSet({ scoreFloor: 1.1 })).rejects.toThrow();
  });

  it('rejects halflifeDays < 1', async () => {
    await expect(searchSettingsSet({ halflifeDays: 0 })).rejects.toThrow();
  });

  it('rejects halflifeDays > 365', async () => {
    await expect(searchSettingsSet({ halflifeDays: 366 })).rejects.toThrow();
  });
});

describe('settings — storageUsageDetailed', () => {
  it('returns correct shape with zero data', async () => {
    const d = await storageUsageDetailed();
    expect(d).toHaveProperty('totalBytes');
    expect(d).toHaveProperty('budgetBytes');
    expect(d.items).toHaveProperty('count');
    expect(d.items).toHaveProperty('bytes');
    expect(d.vectors).toHaveProperty('count');
    expect(d.snippets).toHaveProperty('count');
    expect(d.lex).toHaveProperty('bytes');
    expect(d.meta).toHaveProperty('bytes');
    expect(d.jobs).toHaveProperty('count');
  });

  it('reflects seeded item count and non-zero bytes', async () => {
    await items.upsert({ id: 'x1', url: 'https://example.com/', title: 'Ex', source: 'bookmark', createdAt: 1, visitCount: 0 });
    const d = await storageUsageDetailed();
    expect(d.items.count).toBe(1);
    expect(d.items.bytes).toBeGreaterThan(0);
  });

  it('uses stored budget', async () => {
    await meta.set(META_KEYS.STORAGE_BUDGET_BYTES, 100 * 1024 * 1024);
    const d = await storageUsageDetailed();
    expect(d.budgetBytes).toBe(100 * 1024 * 1024);
  });

  it('reflects lex bytes after saveLex', async () => {
    const { saveLex } = await import('../../../src/storage/lex.js');
    await saveLex(new Uint8Array([1, 2, 3, 4]));
    const d = await storageUsageDetailed();
    expect(d.lex.bytes).toBe(4);
  });
});
