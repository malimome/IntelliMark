import { describe, it, expect, beforeEach } from 'vitest';
import { items } from '../../../src/storage/items.js';
import { vectors, encodeFp16 } from '../../../src/storage/vectors.js';
import { snippets } from '../../../src/storage/snippets.js';
import { jobs } from '../../../src/storage/jobs.js';
import { createLex } from '../../../src/query/lex.js';
import { setSharedLex } from '../../../src/indexer/handlers.js';
import { rebuildLex, rebuildVectors, clearHistoryIndex } from '../../../src/background/rebuild.js';

// Seed helpers
async function seedItem(id: string, source: 'bookmark' | 'history' | 'tab' = 'bookmark', vectorHash?: string) {
  return items.upsert({
    id,
    url: `https://example.com/${id}`,
    title: `Title ${id}`,
    source,
    createdAt: Date.now(),
    visitCount: 0,
    vectorHash,
  });
}

async function seedVector(hash: string) {
  const vec = new Float32Array([0.1, 0.2, 0.3]);
  const bytes = encodeFp16(vec);
  const db = await (await import('../../../src/storage/db.js')).openDb();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction('vectors', 'readwrite');
    tx.objectStore('vectors').put({ hash, bytes, norm: 1, modelId: 'test', createdAt: Date.now() });
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

describe('rebuild — rebuildLex', () => {
  let lex = createLex();

  beforeEach(() => {
    lex = createLex();
    setSharedLex(lex);
  });

  it('returns enqueued = 0 when lex is not set', async () => {
    setSharedLex(undefined);
    const result = await rebuildLex();
    expect(result.enqueued).toBe(0);
  });

  it('returns item count when items exist', async () => {
    await seedItem('r1');
    await seedItem('r2');
    const result = await rebuildLex();
    expect(result.enqueued).toBe(2);
  });

  it('clears lex before rebuilding — old entries removed', async () => {
    lex.add({ id: 'stale', title: 'Stale doc', url: 'https://stale.com/' });
    await seedItem('new1');
    await rebuildLex();
    const hits = lex.search('Stale', 10);
    expect(hits.map((h) => h.id)).not.toContain('stale');
  });

  it('makes items searchable via the rebuilt lex', async () => {
    await seedItem('lextest', 'bookmark');
    await rebuildLex();
    const hits = lex.search('Title', 10);
    expect(hits.map((h) => h.id)).toContain('lextest');
  });

  it('persists the lex to the store (saveLex called)', async () => {
    const { loadLex } = await import('../../../src/storage/lex.js');
    await seedItem('p1');
    await rebuildLex();
    const stored = await loadLex();
    expect(stored).not.toBeUndefined();
    expect(stored!.byteLength).toBeGreaterThan(0);
  });

  it('adds snippet text for items that have a snippet', async () => {
    await seedItem('snip1');
    await snippets.upsert({
      hash: 'h1',
      itemId: 'snip1',
      canonicalUrl: 'https://example.com/snip1',
      text: 'unique snippet phrase',
      chunks: [{ index: 0, text: 'unique snippet phrase', vectorHash: '' }],
      status: 'ok',
      modelId: 'test',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      bytes: 21,
    });
    await rebuildLex();
    const hits = lex.search('snippet', 10);
    expect(hits.some((h) => h.id === 'snip1')).toBe(true);
  });
});

describe('rebuild — rebuildVectors', () => {
  beforeEach(() => { setSharedLex(createLex()); });

  it('returns enqueued = 0 when no items', async () => {
    const result = await rebuildVectors();
    expect(result.enqueued).toBe(0);
  });

  it('enqueues one job per item', async () => {
    await seedItem('v1');
    await seedItem('v2');
    const result = await rebuildVectors();
    expect(result.enqueued).toBe(2);
    const pending = await jobs.pending();
    expect(pending.length).toBe(2);
    expect(pending.every((j) => j.type === 'reembed')).toBe(true);
  });

  it('enqueues extra jobs for snippet chunks', async () => {
    await seedItem('vs1');
    await snippets.upsert({
      hash: 'h2',
      itemId: 'vs1',
      canonicalUrl: 'https://example.com/vs1',
      text: 'chunk text',
      chunks: [
        { index: 0, text: 'chunk text', vectorHash: '' },
        { index: 1, text: 'chunk two', vectorHash: '' },
      ],
      status: 'ok',
      modelId: 'test',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      bytes: 10,
    });
    const result = await rebuildVectors();
    // 1 item job + 2 chunk jobs = 3
    expect(result.enqueued).toBe(3);
  });
});

describe('rebuild — clearHistoryIndex', () => {
  let lex = createLex();

  beforeEach(() => {
    lex = createLex();
    setSharedLex(lex);
  });

  it('returns removed = 0 when no history items', async () => {
    await seedItem('b1', 'bookmark');
    const result = await clearHistoryIndex();
    expect(result.removed).toBe(0);
  });

  it('removes history items and returns count', async () => {
    await seedItem('h1', 'history');
    await seedItem('h2', 'history');
    await seedItem('b1', 'bookmark');
    const result = await clearHistoryIndex();
    expect(result.removed).toBe(2);
    // bookmark remains
    const remaining = await items.query({});
    expect(remaining.map((r) => r.id)).toEqual(['b1']);
  });

  it('deletes associated vectors', async () => {
    await seedVector('vec-hash-1');
    await seedItem('h3', 'history', 'vec-hash-1');
    await clearHistoryIndex();
    const hashes = await vectors.listHashes();
    expect(hashes).not.toContain('vec-hash-1');
  });

  it('deletes associated snippets', async () => {
    await seedItem('h4', 'history');
    await snippets.upsert({
      hash: 'h4-snip',
      itemId: 'h4',
      canonicalUrl: 'https://example.com/h4',
      text: 'history snip',
      chunks: [],
      status: 'ok',
      modelId: 'test',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      bytes: 12,
    });
    await clearHistoryIndex();
    const s = await snippets.getByItemId('h4');
    expect(s).toBeUndefined();
  });

  it('removes history items from lex', async () => {
    lex.add({ id: 'hlex', title: 'History item', url: 'https://h.com/' });
    await seedItem('hlex', 'history');
    await clearHistoryIndex();
    const hits = lex.search('History item', 10);
    expect(hits.map((h) => h.id)).not.toContain('hlex');
  });
});
