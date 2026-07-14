import { describe, it, expect, beforeEach } from 'vitest';
import { items } from '../../../src/storage/items.js';
import { vectors } from '../../../src/storage/vectors.js';
import { meta, META_KEYS } from '../../../src/storage/meta.js';
import { createLex } from '../../../src/query/lex.js';
import { setSharedLex } from '../../../src/indexer/handlers.js';
import { sidebarContextGet, sidebarSimilar } from '../../../src/background/sidebar-handlers.js';
import type { Item } from '../../../src/storage/items.js';

// ─── helpers ──────────────────────────────────────────────────────────────────

function makeItem(overrides: Partial<Item>): Item {
  return {
    id: 'item-1',
    source: 'bookmark',
    url: 'https://example.com/',
    canonicalUrl: 'https://example.com/',
    domain: 'example.com',
    title: 'Example',
    createdAt: Date.now(),
    visitCount: 1,
    ...overrides,
  };
}

/** Creates a normalised Float32Array of given dimension with specified values. */
function makeVec(values: number[]): Float32Array {
  const v = new Float32Array(values);
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}

// ─── sidebar-context-get ──────────────────────────────────────────────────────

describe('sidebarContextGet', () => {
  it('returns null when no URL stored', async () => {
    const result = await sidebarContextGet();
    expect(result).toEqual({ url: null });
  });

  it('returns stored URL', async () => {
    await meta.set(META_KEYS.SIDEBAR_CONTEXT_URL, 'https://example.com/stored');
    const result = await sidebarContextGet();
    expect(result).toEqual({ url: 'https://example.com/stored' });
  });
});

// ─── sidebar-similar ─────────────────────────────────────────────────────────

describe('sidebarSimilar', () => {
  beforeEach(async () => {
    setSharedLex(undefined);
  });

  it('returns empty list for unrecognised URL with no lex', async () => {
    const result = await sidebarSimilar('https://unknown.example.com/');
    expect(result).toEqual({ items: [] });
  });

  it('returns empty list for invalid URL', async () => {
    const result = await sidebarSimilar('not-a-url');
    expect(result).toEqual({ items: [] });
  });

  it('returns top-K similar items by vector dot product', async () => {
    // Item A (query item)
    const vecA = makeVec([1, 0, 0]);
    await items.upsert(makeItem({ id: 'a', url: 'https://a.com/', title: 'Alpha', vectorHash: 'hash-a' }));
    await vectors.getOrPut('hash-a', vecA, 1, 'test');

    // Item B: close to A (high similarity)
    const vecB = makeVec([0.9, 0.1, 0]);
    await items.upsert(makeItem({ id: 'b', url: 'https://b.com/', title: 'Beta', vectorHash: 'hash-b' }));
    await vectors.getOrPut('hash-b', vecB, 1, 'test');

    // Item C: orthogonal to A (zero similarity)
    const vecC = makeVec([0, 1, 0]);
    await items.upsert(makeItem({ id: 'c', url: 'https://c.com/', title: 'Gamma', vectorHash: 'hash-c' }));
    await vectors.getOrPut('hash-c', vecC, 1, 'test');

    const result = await sidebarSimilar('https://a.com/');

    // B should appear; C should not (dot product = 0)
    expect(result.items.some((i) => i.id === 'b')).toBe(true);
    expect(result.items.some((i) => i.id === 'c')).toBe(false);
    // Query item itself must be excluded
    expect(result.items.some((i) => i.id === 'a')).toBe(false);
    // All returned items have positive score
    for (const i of result.items) expect(i.score).toBeGreaterThan(0);
  });

  it('falls back to lex search when no vector', async () => {
    const lex = createLex();
    lex.add({ id: 'lex-1', title: 'TypeScript tutorial', url: 'https://ts.example.com/' });
    lex.add({ id: 'lex-2', title: 'TypeScript guide', url: 'https://ts2.example.com/' });
    setSharedLex(lex);

    // Query item: same single keyword as lex items, no vector
    await items.upsert(makeItem({ id: 'query-ts', url: 'https://query-ts.example.com/', title: 'TypeScript' }));
    await items.upsert(makeItem({ id: 'lex-1', url: 'https://ts.example.com/', title: 'TypeScript tutorial' }));
    await items.upsert(makeItem({ id: 'lex-2', url: 'https://ts2.example.com/', title: 'TypeScript guide' }));

    const result = await sidebarSimilar('https://query-ts.example.com/');
    expect(result.items.length).toBeGreaterThan(0);
    // query item should not appear in results
    expect(result.items.some((i) => i.id === 'query-ts')).toBe(false);
  });

  it('limits results to 10 items', async () => {
    // Create query item with a vector
    const vecQ = makeVec([1, 0, 0]);
    await items.upsert(makeItem({ id: 'q', url: 'https://q.example.com/', title: 'Query', vectorHash: 'hash-q' }));
    await vectors.getOrPut('hash-q', vecQ, 1, 'test');

    // Create 15 similar items
    for (let i = 0; i < 15; i++) {
      const v = makeVec([0.9 - i * 0.01, 0.1 + i * 0.01, 0]);
      const hash = `hash-r${i}`;
      await items.upsert(makeItem({ id: `r${i}`, url: `https://r${i}.example.com/`, title: `Result ${i}`, vectorHash: hash }));
      await vectors.getOrPut(hash, v, 1, 'test');
    }

    const result = await sidebarSimilar('https://q.example.com/');
    expect(result.items.length).toBeLessThanOrEqual(10);
  });
});
