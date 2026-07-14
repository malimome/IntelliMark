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
        set: vi.fn(),
      },
    },
    bookmarks: {
      get: vi.fn(),
    },
  },
}));

import { browser } from '../../../src/platform/index.js';
import { checkMigration, runMigration, dismissBanner } from '../../../src/background/migration.js';

const MIGRATION_V2_DONE_KEY = 'migration:v2:done';

function makeNode(id: string, url: string, title = 'Title') {
  return [{ id, url, title }] as unknown as Awaited<ReturnType<typeof browser.bookmarks.get>>;
}

describe('migration', () => {
  beforeEach(() => {
    vi.mocked(browser.storage.local.get).mockReset();
    vi.mocked(browser.storage.local.remove).mockReset();
    vi.mocked(browser.storage.local.remove).mockResolvedValue(undefined);
    vi.mocked(browser.storage.local.set).mockReset();
    vi.mocked(browser.storage.local.set).mockResolvedValue(undefined);
    vi.mocked(browser.bookmarks.get).mockReset();
    vi.mocked(browser.bookmarks.get).mockResolvedValue([]);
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
    it('resolves each id via browser.bookmarks.get and enqueues full-payload jobs', async () => {
      await meta.set(META_KEYS.MIGRATION_PENDING, true);
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: ['b1', 'b2'] });
      vi.mocked(browser.bookmarks.get).mockImplementation(async (id) => {
        const idStr = String(Array.isArray(id) ? id[0] : id);
        return idStr === 'b1' ? makeNode('b1', 'https://b1.com', 'B One')
          : idStr === 'b2' ? makeNode('b2', 'https://b2.com', 'B Two')
          : [] as unknown as Awaited<ReturnType<typeof browser.bookmarks.get>>;
      });

      const result = await runMigration();

      expect(result.enqueued).toBe(2);
      const pending = await jobs.pending();
      const bm = pending.filter((j) => j.type === 'index-bookmark');
      expect(bm.length).toBe(2);
      // Payloads must include url and title, not just {id}
      const urls = bm.map((j) => (j.payload as { url: string }).url);
      expect(urls).toContain('https://b1.com');
      expect(urls).toContain('https://b2.com');
      expect(browser.storage.local.remove).toHaveBeenCalledWith('bookmarks_index');
      const flag = await meta.get<boolean>(META_KEYS.MIGRATION_PENDING);
      expect(flag).toBeUndefined();
    });

    it('accepts a Record<string, unknown> blob and uses object keys as ids', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: { bk1: { title: 'a' }, bk2: { title: 'b' } } });
      vi.mocked(browser.bookmarks.get).mockImplementation(async (id) => {
        const idStr = String(Array.isArray(id) ? id[0] : id);
        return makeNode(idStr, `https://${idStr}.com`);
      });
      const result = await runMigration();
      expect(result.enqueued).toBe(2);
    });

    it('handles an empty blob gracefully', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: [] });
      const result = await runMigration();
      expect(result.enqueued).toBe(0);
    });

    it('skips ids that browser.bookmarks.get rejects and preserves legacy key', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: ['bad1'] });
      vi.mocked(browser.bookmarks.get).mockRejectedValue(new Error('not found'));

      const result = await runMigration();

      expect(result.enqueued).toBe(0);
      expect(browser.storage.local.remove).not.toHaveBeenCalled();
    });

    it('enqueues valid ids and preserves only unresolved ids on partial failure', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: ['ok1', 'ok2', 'gone'] });
      vi.mocked(browser.bookmarks.get).mockImplementation(async (id) => {
        const idStr = String(Array.isArray(id) ? id[0] : id);
        if (idStr === 'ok1') return makeNode('ok1', 'https://ok1.com');
        if (idStr === 'ok2') return makeNode('ok2', 'https://ok2.com');
        return [] as unknown as Awaited<ReturnType<typeof browser.bookmarks.get>>;
      });

      const result = await runMigration();

      expect(result.enqueued).toBe(2);
      expect(browser.storage.local.remove).not.toHaveBeenCalled();
      // bookmarks_index rewritten with only the unresolved id.
      expect(browser.storage.local.set).toHaveBeenCalledWith({ bookmarks_index: ['gone'] });
    });

    it('does not re-enqueue already-migrated ids on second run', async () => {
      // First run: 2 resolve, 1 fails. Second call to storage.local.get should
      // return the rewritten (residual-only) blob.
      const setCalls: Record<string, unknown>[] = [];
      vi.mocked(browser.storage.local.set).mockImplementation(async (obj) => {
        setCalls.push(obj as Record<string, unknown>);
      });
      vi.mocked(browser.storage.local.get)
        .mockResolvedValueOnce({ bookmarks_index: ['ok1', 'ok2', 'gone'] })
        .mockResolvedValueOnce({ bookmarks_index: ['gone'] });
      vi.mocked(browser.bookmarks.get).mockImplementation(async (id) => {
        const idStr = String(Array.isArray(id) ? id[0] : id);
        if (idStr === 'ok1') return makeNode('ok1', 'https://ok1.com');
        if (idStr === 'ok2') return makeNode('ok2', 'https://ok2.com');
        return [] as unknown as Awaited<ReturnType<typeof browser.bookmarks.get>>;
      });

      const first = await runMigration();
      expect(first.enqueued).toBe(2);

      // Second run: only the still-unresolved id is retried; the 2 previous
      // successes must NOT be re-enqueued.
      const second = await runMigration();
      expect(second.enqueued).toBe(0);
      expect(vi.mocked(browser.bookmarks.get).mock.calls.filter(([id]) => String(id) === 'ok1').length).toBe(1);
      expect(vi.mocked(browser.bookmarks.get).mock.calls.filter(([id]) => String(id) === 'ok2').length).toBe(1);
    });

    it('is a no-op when migration:v2:done marker is set', async () => {
      await meta.set(MIGRATION_V2_DONE_KEY, true);
      vi.mocked(browser.storage.local.get).mockResolvedValue({ bookmarks_index: ['x1'] });

      const result = await runMigration();

      expect(result.enqueued).toBe(0);
      expect(browser.bookmarks.get).not.toHaveBeenCalled();
      expect(browser.storage.local.remove).not.toHaveBeenCalled();
      // Clean up marker for other tests
      await meta.delete(MIGRATION_V2_DONE_KEY);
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
      vi.mocked(browser.bookmarks.get).mockResolvedValue(makeNode('x1', 'https://x1.com'));
      await runMigration();
      const all = await items.query();
      expect(all.length).toBe(0);
    });
  });
});
