import { describe, it, expect, vi } from 'vitest';
import { items } from '../../../src/storage/items.js';
import { getBookmarkCount, startBulkIndex } from '../../../src/background/wizard.js';

vi.mock('../../../src/indexer/bulk-pass.js', () => ({
  runBulkPassIfNeeded: vi.fn(async () => {}),
}));

describe('wizard background helpers', () => {
  it('getBookmarkCount returns count of bookmark items', async () => {
    await items.upsert({ id: 'w-bm1', source: 'bookmark', url: 'https://a.com/', title: 'A', createdAt: Date.now(), visitCount: 0 });
    await items.upsert({ id: 'w-bm2', source: 'bookmark', url: 'https://b.com/', title: 'B', createdAt: Date.now(), visitCount: 0 });
    await items.upsert({ id: 'w-bm3', source: 'bookmark', url: 'https://c.com/', title: 'C', createdAt: Date.now(), visitCount: 0 });
    await items.upsert({ id: 'w-h1', source: 'history', url: 'https://d.com/', title: 'D', createdAt: Date.now(), visitCount: 1 });
    await items.upsert({ id: 'w-h2', source: 'history', url: 'https://e.com/', title: 'E', createdAt: Date.now(), visitCount: 1 });

    const count = await getBookmarkCount();
    expect(count).toBeGreaterThanOrEqual(3);
  });

  it('startBulkIndex invokes runBulkPassIfNeeded without throwing', async () => {
    const { runBulkPassIfNeeded } = await import('../../../src/indexer/bulk-pass.js');
    const result = await startBulkIndex();
    expect(vi.mocked(runBulkPassIfNeeded)).toHaveBeenCalled();
    expect(result).toHaveProperty('enqueued');
  });
});
