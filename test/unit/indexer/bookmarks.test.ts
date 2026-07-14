import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/platform/index.js', () => ({ browser: {} }));

import { installBookmarksListeners } from '../../../src/indexer/producers/bookmarks.js';
import { jobs } from '../../../src/storage/jobs.js';

function fakeBrowser() {
  const created: Array<(id: string, node: unknown) => Promise<void> | void> = [];
  const removed: Array<(id: string) => Promise<void> | void> = [];
  return {
    _fire: {
      created: (id: string, node: unknown) => Promise.all(created.map((f) => f(id, node))),
      removed: (id: string) => Promise.all(removed.map((f) => f(id))),
    },
    bookmarks: {
      onCreated: { addListener: (f: (id: string, node: unknown) => void) => created.push(f) },
      onChanged: { addListener: vi.fn() },
      onRemoved: { addListener: (f: (id: string) => void) => removed.push(f) },
      onMoved: { addListener: vi.fn() },
      get: vi.fn(async (id: string) => {
        if (id === 'root') return [{ id: 'root', title: '' }];
        if (id === 'folder1') return [{ id: 'folder1', title: 'Work', parentId: 'root' }];
        return [];
      }),
    },
  };
}

describe('bookmarks producer', () => {
  it('enqueues index-bookmark on create with folder path', async () => {
    const b = fakeBrowser();
    installBookmarksListeners(b as unknown as Parameters<typeof installBookmarksListeners>[0]);
    await b._fire.created('bm1', { id: 'bm1', url: 'https://example.com/', title: 'Ex', parentId: 'folder1' });
    const pending = await jobs.pending();
    expect(pending[0].type).toBe('index-bookmark');
    expect((pending[0].payload as { folderPath: string[] }).folderPath).toEqual(['Work']);
  });

  it('enqueues delete-item on remove', async () => {
    const b = fakeBrowser();
    installBookmarksListeners(b as unknown as Parameters<typeof installBookmarksListeners>[0]);
    await b._fire.removed('bm1');
    const pending = await jobs.pending();
    expect(pending.some((p) => p.type === 'delete-item')).toBe(true);
  });
});
