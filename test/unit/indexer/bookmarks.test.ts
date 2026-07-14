import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/platform/index.js', () => ({ browser: {} }));

import { installBookmarksListeners } from '../../../src/indexer/producers/bookmarks.js';
import { jobs } from '../../../src/storage/jobs.js';
import { items } from '../../../src/storage/items.js';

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

  it('uses bookmark-{extid} id even when a history item exists at the same URL', async () => {
    await items.upsert({ id: 'history-https://example.com/', source: 'history', url: 'https://example.com/', title: 'Ex', createdAt: 1000, visitCount: 5 });
    const b = fakeBrowser();
    installBookmarksListeners(b as unknown as Parameters<typeof installBookmarksListeners>[0]);
    await b._fire.created('bm99', { id: 'bm99', url: 'https://example.com/', title: 'Example', parentId: 'root' });
    const pending = await jobs.pending();
    const bm = pending.find((p) => p.type === 'index-bookmark');
    expect((bm?.payload as { id: string }).id).toBe('bookmark-bm99');
  });

  it('onChanged enqueued payload carries prior autotag\'d tags (B1)', async () => {
    // Pre-populate a bookmark item with autotag'd tags.
    await items.upsert({
      id: 'bookmark-bm-tagged',
      source: 'bookmark',
      url: 'https://example.com/tagged',
      title: 'Tagged Page',
      tags: ['dev', 'ts'],
      createdAt: 5000,
      visitCount: 1,
    });

    const changed: Array<(id: string) => Promise<void> | void> = [];
    const b = {
      bookmarks: {
        onCreated: { addListener: vi.fn() },
        onChanged: { addListener: (f: (id: string) => void) => changed.push(f) },
        onRemoved: { addListener: vi.fn() },
        onMoved: { addListener: vi.fn() },
        get: vi.fn(async (id: string) => {
          if (id === 'bm-tagged') return [{ id: 'bm-tagged', url: 'https://example.com/tagged', title: 'Tagged Page (Edited)' }];
          return [];
        }),
      },
      storage: { local: { get: vi.fn() } },
    };

    // SOURCE_ENABLED_BOOKMARK defaults to undefined (not false), so check passes
    installBookmarksListeners(b as unknown as Parameters<typeof installBookmarksListeners>[0]);
    await Promise.all(changed.map((f) => f('bm-tagged')));

    const pending = await jobs.pending();
    const bm = pending.find((p) => p.type === 'index-bookmark');
    expect(bm).toBeDefined();
    const payload = bm!.payload as { tags?: string[] };
    expect(payload.tags).toEqual(['dev', 'ts']);
  });
});
