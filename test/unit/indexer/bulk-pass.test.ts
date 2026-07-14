import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/platform/index.js', () => ({ browser: {} }));
import { runBulkPassIfNeeded } from '../../../src/indexer/bulk-pass.js';
import { jobs } from '../../../src/storage/jobs.js';
import { meta, META_KEYS } from '../../../src/storage/meta.js';

function fakeBrowser() {
  return {
    bookmarks: {
      getTree: async () => [{
        id: 'root', title: '', children: [
          { id: 'b1', url: 'https://a.com/', title: 'A' },
          { id: 'b2', url: 'https://b.com/', title: 'B', children: undefined },
        ],
      }],
    },
    history: { search: async () => [{ url: 'https://c.com/', title: 'C', lastVisitTime: 1 }] },
    tabs: { query: async () => [{ id: 1, url: 'https://d.com/', title: 'D' }] },
  };
}

describe('bulk pass', () => {
  it('enqueues jobs for every source and stamps LAST_BULK_PASS_AT', async () => {
    await runBulkPassIfNeeded(fakeBrowser() as unknown as Parameters<typeof runBulkPassIfNeeded>[0]);
    const pending = await jobs.pending();
    const types = pending.map((p) => p.type).sort();
    expect(types).toContain('index-bookmark');
    expect(types).toContain('index-history');
    expect(types).toContain('index-tab');
    expect(await meta.get(META_KEYS.LAST_BULK_PASS_AT)).toBeDefined();
  });

  it('is a no-op on subsequent calls', async () => {
    await runBulkPassIfNeeded(fakeBrowser() as unknown as Parameters<typeof runBulkPassIfNeeded>[0]);
    const first = (await jobs.pending()).length;
    await runBulkPassIfNeeded(fakeBrowser() as unknown as Parameters<typeof runBulkPassIfNeeded>[0]);
    const second = (await jobs.pending()).length;
    expect(second).toBe(first);
  });

  it('deduplicates across sources within a single run — same URL yields only one job', async () => {
    const b = {
      bookmarks: {
        getTree: async () => [{ id: 'root', title: '', children: [{ id: 'bm1', url: 'https://a.com/', title: 'A' }] }],
      },
      history: { search: async () => [{ url: 'https://a.com/', title: 'A hist', lastVisitTime: 1 }] },
      tabs: { query: async () => [{ id: 1, url: 'https://a.com/', title: 'A tab' }] },
    };
    await runBulkPassIfNeeded(b as unknown as Parameters<typeof runBulkPassIfNeeded>[0]);
    const pending = await jobs.pending();
    expect(pending.length).toBe(1);
    expect(pending[0].type).toBe('index-bookmark');
  });
});
