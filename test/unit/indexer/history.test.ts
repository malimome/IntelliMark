import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../src/platform/index.js', () => ({ browser: {} }));

import { installHistoryListeners } from '../../../src/indexer/producers/history.js';
import { items } from '../../../src/storage/items.js';
import { jobs } from '../../../src/storage/jobs.js';

function fakeBrowser() {
  const visited: Array<(item: { url: string; title: string }) => Promise<void> | void> = [];
  return {
    _fire: async (item: { url: string; title: string }) => {
      await Promise.all(visited.map((f) => f(item)));
    },
    history: {
      onVisited: { addListener: (f: (i: { url: string; title: string }) => void) => visited.push(f) },
    },
  };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); });
afterEach(() => { vi.useRealTimers(); });

describe('history producer', () => {
  it('coalesces multiple visits to the same URL within the debounce window', async () => {
    const b = fakeBrowser();
    installHistoryListeners(b as unknown as Parameters<typeof installHistoryListeners>[0]);
    await b._fire({ url: 'https://a.com/', title: 'A' });
    await b._fire({ url: 'https://a.com/', title: 'A' });
    await b._fire({ url: 'https://a.com/', title: 'A' });
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 10);
    const pending = await jobs.pending();
    const idxJobs = pending.filter((p) => p.type === 'index-history');
    expect(idxJobs.length).toBe(1);
  });

  it('increments visitCount for existing canonical URLs and does not enqueue', async () => {
    await items.upsert({
      id: 'history-x', source: 'history', url: 'https://a.com/', title: 'A',
      createdAt: 1, lastVisitAt: 1, visitCount: 1,
    });
    const b = fakeBrowser();
    installHistoryListeners(b as unknown as Parameters<typeof installHistoryListeners>[0]);
    await b._fire({ url: 'https://a.com/', title: 'A' });
    await vi.advanceTimersByTimeAsync(0);
    const row = await items.getByCanonicalUrl('https://a.com/');
    expect(row?.visitCount).toBe(2);
    const pending = await jobs.pending();
    expect(pending.filter((p) => p.type === 'index-history').length).toBe(0);
  });
});
