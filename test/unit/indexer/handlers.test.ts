import { describe, it, expect, beforeEach } from 'vitest';
import { handlers, setSharedLex, getSharedLex } from '../../../src/indexer/handlers.js';
import { createLex } from '../../../src/query/lex.js';
import { loadLex } from '../../../src/storage/lex.js';
import { setWorkerFactory, resetWorker } from '../../../src/models/local.js';
import type { WorkerLike, EmbedRequest, EmbedResponse } from '../../../src/models/protocol.js';
import type { IndexPayload } from '../../../src/indexer/handlers.js';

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
