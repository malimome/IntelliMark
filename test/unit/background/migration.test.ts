import { describe, it, expect, vi, beforeEach } from 'vitest';
import { items } from '../../../src/storage/items.js';
import { jobs } from '../../../src/storage/jobs.js';
import { META_KEYS, meta } from '../../../src/storage/meta.js';

vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    runtime: { onMessage: { addListener: vi.fn() } },
    storage: {
      local: {
        get: vi.fn(),
        remove: vi.fn(),
      },
    },
  },
}));

import { browser } from '../../../src/platform/index.js';
import { checkMigration, runMigration, dismissBanner } from '../../../src/background/migration.js';

describe('migration', () => {
  beforeEach(() => {
    vi.mocked(browser.storage.local.get).mockReset();
    vi.mocked(browser.storage.local.remove).mockReset();
    vi.mocked(browser.storage.local.remove).mockResolvedValue(undefined);
  });

  describe('checkMigration', () => {
    it('returns false when no legacy blob present', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({});
      const result = await checkMigration();
      expect(result).toBe(false);
      const flag = await meta.get<boolean>(META_KEYS.MIGRATION_PENDING);
      expect(flag).toBeUndefined();
    });

    it('sets MIGRATION_PENDING flag and returns true when legacy blob found', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: ['b1', 'b2'] });
      const result = await checkMigration();
      expect(result).toBe(true);
      const flag = await meta.get<boolean>(META_KEYS.MIGRATION_PENDING);
      expect(flag).toBe(true);
    });

    it('returns false and does not set flag when bookmarks_index is an empty array', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: [] });
      const result = await checkMigration();
      expect(result).toBe(false);
      const flag = await meta.get<boolean>(META_KEYS.MIGRATION_PENDING);
      expect(flag).toBeUndefined();
    });

    it('returns false and does not set flag when bookmarks_index is an empty object', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: {} });
      const result = await checkMigration();
      expect(result).toBe(false);
      const flag = await meta.get<boolean>(META_KEYS.MIGRATION_PENDING);
      expect(flag).toBeUndefined();
    });
  });

  describe('runMigration', () => {
    it('enqueues one job per id in an array blob and clears the blob + flag', async () => {
      await meta.set(META_KEYS.MIGRATION_PENDING, true);
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: ['b1', 'b2'] });

      const result = await runMigration();

      expect(result.enqueued).toBe(2);
      const pending = await jobs.pending();
      expect(pending.filter((j) => j.type === 'index-bookmark').length).toBe(2);
      expect(browser.storage.local.remove).toHaveBeenCalledWith('bookmarks_index');

      const flag = await meta.get<boolean>(META_KEYS.MIGRATION_PENDING);
      expect(flag).toBeUndefined();
    });

    it('accepts a Record<string, unknown> blob and uses object keys as ids', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: { bk1: { title: 'a' }, bk2: { title: 'b' } } });
      const result = await runMigration();
      expect(result.enqueued).toBe(2);
    });

    it('handles an empty blob gracefully', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: [] });
      const result = await runMigration();
      expect(result.enqueued).toBe(0);
    });
  });

  describe('dismissBanner', () => {
    it('clears the MIGRATION_PENDING flag without touching the blob', async () => {
      await meta.set(META_KEYS.MIGRATION_PENDING, true);
      await dismissBanner();
      const flag = await meta.get<boolean>(META_KEYS.MIGRATION_PENDING);
      expect(flag).toBeUndefined();
      expect(browser.storage.local.remove).not.toHaveBeenCalled();
    });
  });

  describe('items store is not touched by migration', () => {
    it('runMigration does not write items', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: ['x1'] });
      await runMigration();
      const all = await items.query();
      expect(all.length).toBe(0);
    });
  });
});
