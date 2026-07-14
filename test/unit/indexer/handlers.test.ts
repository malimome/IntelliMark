import { describe, it, expect, beforeEach, vi } from 'vitest';
import { handlers, setSharedLex, getSharedLex } from '../../../src/indexer/handlers.js';
import { createLex } from '../../../src/query/lex.js';
import { loadLex } from '../../../src/storage/lex.js';
import * as lexStorage from '../../../src/storage/lex.js';
import * as budgetModule from '../../../src/storage/budget.js';
import { setWorkerFactory, resetWorker } from '../../../src/models/local.js';
import { items } from '../../../src/storage/items.js';
import type { WorkerLike, EmbedRequest, EmbedResponse } from '../../../src/models/protocol.js';
import type { IndexPayload } from '../../../src/indexer/handlers.js';

vi.mock('../../../src/storage/lex.js', async () => {
  const actual = await vi.importActual<typeof import('../../../src/storage/lex.js')>('../../../src/storage/lex.js');
  return { ...actual, saveLex: vi.fn(actual.saveLex) };
});

vi.mock('../../../src/storage/budget.js', async () => {
  const actual = await vi.importActual<typeof import('../../../src/storage/budget.js')>('../../../src/storage/budget.js');
  return { ...actual, budget: { sweep: vi.fn(actual.budget.sweep) } };
});

function fakeWorker(): WorkerLike {
  const listeners = new Set<(ev: MessageEvent<EmbedResponse>) => void>();
  return {
    postMessage(req: EmbedRequest) {
      const vectors = req.texts.map(() => new Float32Array([0.1, 0.2]));
      queueMicrotask(() =>
        listeners.forEach((l) =>
          l({ data: { id: req.id, ok: true, vectors } } as MessageEvent<EmbedResponse>),
        ),
      );
    },
    addEventListener(_t, h) {
      listeners.add(h);
    },
    removeEventListener(_t, h) {
      listeners.delete(h);
    },
  };
}

beforeEach(() => {
  resetWorker();
  setWorkerFactory(fakeWorker);
  // Reset shared lex between tests
  setSharedLex(undefined);
  vi.clearAllMocks();
});

const BOOKMARK_PAYLOAD: IndexPayload = {
  id: 'bk1',
  url: 'https://example.com/typescript',
  title: 'TypeScript Documentation',
  source: 'bookmark',
  createdAt: 1000,
};

describe('handlers lex hook', () => {
  it('index-bookmark skips lex gracefully when no shared lex is installed', async () => {
    // No setSharedLex called — should still succeed without throwing
    await expect(handlers['index-bookmark'](BOOKMARK_PAYLOAD)).resolves.toBeUndefined();
    expect(getSharedLex()).toBeUndefined();
  });

  it('index-bookmark updates and persists lex when shared lex is set', async () => {
    const lex = createLex();
    setSharedLex(lex);

    await handlers['index-bookmark'](BOOKMARK_PAYLOAD);

    // In-memory lex should have the item
    expect(lex.size()).toBe(1);
    const hits = lex.search('typescript', 10);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].id).toBe('bk1');

    // IDB lex store should have persisted bytes
    const bytes = await loadLex();
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes!.byteLength).toBeGreaterThan(0);

    // Deserialize from IDB and verify same search results
    const lex2 = createLex();
    lex2.deserialize(bytes!);
    expect(lex2.size()).toBe(1);
    const hits2 = lex2.search('typescript', 10);
    expect(hits2[0].id).toBe('bk1');
  });

  it('index-history updates lex', async () => {
    const lex = createLex();
    setSharedLex(lex);

    await handlers['index-history']({
      id: 'h1',
      url: 'https://react.dev',
      title: 'React Framework',
      source: 'history',
    } as IndexPayload);

    expect(lex.size()).toBe(1);
    expect(lex.search('react', 10).length).toBeGreaterThan(0);
  });

  it('index-tab updates lex', async () => {
    const lex = createLex();
    setSharedLex(lex);

    await handlers['index-tab']({
      id: 't1',
      url: 'https://vuejs.org',
      title: 'Vue Framework',
      source: 'tab',
    } as IndexPayload);

    expect(lex.size()).toBe(1);
    expect(lex.search('vue', 10).length).toBeGreaterThan(0);
  });

  it('delete-item removes from lex and persists', async () => {
    const lex = createLex();
    setSharedLex(lex);

    // First index a bookmark
    await handlers['index-bookmark'](BOOKMARK_PAYLOAD);
    expect(lex.size()).toBe(1);

    // Now delete it
    await handlers['delete-item']({ id: 'bk1' });
    expect(lex.size()).toBe(0);
    expect(lex.search('typescript', 10)).toHaveLength(0);

    // IDB should reflect deletion
    const bytes = await loadLex();
    const lex2 = createLex();
    lex2.deserialize(bytes!);
    expect(lex2.size()).toBe(0);
  });

  it('delete-item skips lex gracefully when no shared lex is set', async () => {
    await expect(handlers['delete-item']({ id: 'nope' })).resolves.toBeUndefined();
  });

  it('add same id twice does not double-count in lex', async () => {
    const lex = createLex();
    setSharedLex(lex);

    await handlers['index-bookmark'](BOOKMARK_PAYLOAD);
    await handlers['index-bookmark'](BOOKMARK_PAYLOAD);

    expect(lex.size()).toBe(1);
  });
});

describe('lru-sweep lex sync', () => {
  it('removes evicted ids from shared lex and persists', async () => {
    const lex = createLex();
    lex.add({ id: 'id1', title: 'Alpha', url: 'https://alpha.com' });
    lex.add({ id: 'id2', title: 'Beta', url: 'https://beta.com' });
    lex.add({ id: 'id3', title: 'Gamma', url: 'https://gamma.com' });
    setSharedLex(lex);
    expect(lex.size()).toBe(3);

    vi.mocked(budgetModule.budget.sweep).mockResolvedValueOnce({
      deletedItems: 2,
      deletedVectors: 0,
      deletedSnippets: 0,
      bytesFreed: 2048,
      evictedItemIds: ['id1', 'id2'],
    });

    await handlers['lru-sweep']({});

    expect(lex.size()).toBe(1);
    expect(lex.search('alpha', 10)).toHaveLength(0);
    expect(lex.search('beta', 10)).toHaveLength(0);
    expect(lex.search('gamma', 10).length).toBeGreaterThan(0);

    // Persistence check
    const bytes = await loadLex();
    expect(bytes).toBeInstanceOf(Uint8Array);
    const lex2 = createLex();
    lex2.deserialize(bytes!);
    expect(lex2.size()).toBe(1);
    expect(lex2.search('gamma', 10)[0].id).toBe('id3');
  });
});

describe('saveLex failure propagation', () => {
  it('index-bookmark rejects when saveLex rejects (worker-loop retry contract)', async () => {
    const lex = createLex();
    setSharedLex(lex);

    vi.mocked(lexStorage.saveLex).mockRejectedValueOnce(new Error('IDB write failed'));

    await expect(handlers['index-bookmark'](BOOKMARK_PAYLOAD)).rejects.toThrow('IDB write failed');
  });
});

describe('indexItem tag preservation (B1)', () => {
  it('preserves existing tags when re-index payload omits tags', async () => {
    // Pre-populate item with tags
    await items.upsert({
      id: 'bk-tag-test',
      source: 'bookmark',
      url: 'https://example.com/tag-test',
      title: 'Tag Test',
      tags: ['dev', 'ts'],
      createdAt: 1000,
      visitCount: 0,
    });

    // Re-index with payload that omits tags
    await handlers['index-bookmark']({
      id: 'bk-tag-test',
      url: 'https://example.com/tag-test',
      title: 'Tag Test Updated',
    } as IndexPayload);

    const stored = await items.getById('bk-tag-test');
    expect(stored?.tags).toEqual(['dev', 'ts']);
  });

  it('explicit payload tags override existing tags', async () => {
    await items.upsert({
      id: 'bk-override',
      source: 'bookmark',
      url: 'https://example.com/override',
      title: 'Override',
      tags: ['a'],
      createdAt: 1000,
      visitCount: 0,
    });

    await handlers['index-bookmark']({
      id: 'bk-override',
      url: 'https://example.com/override',
      title: 'Override',
      tags: ['b'],
    } as IndexPayload);

    const stored = await items.getById('bk-override');
    expect(stored?.tags).toEqual(['b']);
  });

  it('preserves existing createdAt when payload omits it', async () => {
    await items.upsert({
      id: 'bk-creat-test',
      source: 'bookmark',
      url: 'https://example.com/creat',
      title: 'CreatedAt Test',
      createdAt: 42000,
      visitCount: 0,
    });

    await handlers['index-bookmark']({
      id: 'bk-creat-test',
      url: 'https://example.com/creat',
      title: 'CreatedAt Test',
      // no createdAt
    } as IndexPayload);

    const stored = await items.getById('bk-creat-test');
    expect(stored?.createdAt).toBe(42000);
  });
});
