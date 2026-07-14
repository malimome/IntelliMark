import { describe, it, expect } from 'vitest';
import { snippets, capText, computeHash, type SnippetRow } from '../../../src/storage/snippets.js';

// ---------------------------------------------------------------------------
// capText
// ---------------------------------------------------------------------------
describe('capText', () => {
  it('returns short input unchanged', () => {
    expect(capText('hello world')).toBe('hello world');
    expect(capText('')).toBe('');
  });

  it('returns input unchanged when exactly at the limit', () => {
    const text = 'a'.repeat(8192);
    expect(capText(text)).toBe(text);
  });

  it('caps long ASCII input at 8192 bytes on a word boundary', () => {
    // Build text > 8192 bytes where the last word starts at byte 8190
    const word = 'hello ';       // 6 bytes each
    const body = word.repeat(1400); // 8400 bytes total
    const capped = capText(body);
    expect(new TextEncoder().encode(capped).length).toBeLessThanOrEqual(8192);
    // Should end cleanly (no trailing whitespace left by trimEnd)
    expect(capped).toBe(capped.trimEnd());
    // Must end with a full word fragment (content, not mid-word cut)
    expect(capped.endsWith('hello')).toBe(true);
  });

  it('caps multi-byte Persian/Arabic text without breaking code points', () => {
    // Each Persian char is 2 bytes in UTF-16 / 3–4 bytes in UTF-8
    const persian = 'سلام دنیا '; // ~30 bytes per repeat in UTF-8
    const longText = persian.repeat(500); // ~15 KB
    const capped = capText(longText);
    const encoded = new TextEncoder().encode(capped);
    expect(encoded.length).toBeLessThanOrEqual(8192);
    // Decoding back must not produce replacement chars
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(encoded);
    expect(decoded).toBe(capped);
  });

  it('caps emoji text (4-byte UTF-8 chars) without splitting surrogate pairs', () => {
    const emoji = '🚀 rocket '; // 🚀 = 4 bytes in UTF-8 / 2 UTF-16 code units
    const longText = emoji.repeat(1000);
    const capped = capText(longText);
    const encoded = new TextEncoder().encode(capped);
    expect(encoded.length).toBeLessThanOrEqual(8192);
    // Must decode cleanly
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(encoded);
    expect(decoded).toBe(capped);
  });

  it('hard-cuts when no whitespace in prefix', () => {
    // One long word with no spaces, > 8192 bytes
    const longWord = 'x'.repeat(10000);
    const capped = capText(longWord);
    expect(new TextEncoder().encode(capped).length).toBeLessThanOrEqual(8192);
  });
});

// ---------------------------------------------------------------------------
// computeHash
// ---------------------------------------------------------------------------
describe('computeHash', () => {
  it('returns exactly 32 hex characters', async () => {
    const h = await computeHash('https://example.com', 'some text');
    expect(h).toMatch(/^[0-9a-f]{32}$/);
  });

  it('is deterministic', async () => {
    const h1 = await computeHash('https://example.com', 'hello');
    const h2 = await computeHash('https://example.com', 'hello');
    expect(h1).toBe(h2);
  });

  it('differs for different inputs', async () => {
    const h1 = await computeHash('https://example.com', 'hello');
    const h2 = await computeHash('https://example.com', 'world');
    expect(h1).not.toBe(h2);
  });

  it('EMPTY sentinel produces a distinct hash from empty string', async () => {
    const hEmpty = await computeHash('https://x.com', '');
    const hEmptySentinel = await computeHash('https://x.com', 'EMPTY');
    expect(hEmpty).not.toBe(hEmptySentinel);
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
async function makeRow(overrides: Partial<SnippetRow> = {}): Promise<SnippetRow> {
  const canonicalUrl = overrides.canonicalUrl ?? 'https://example.com/page';
  const text = overrides.text ?? 'Hello world content';
  return {
    hash: await computeHash(canonicalUrl, text),
    itemId: 'item-1',
    canonicalUrl,
    text,
    chunks: [],
    status: 'ok',
    modelId: 'test-model',
    createdAt: 1000,
    updatedAt: 2000,
    bytes: new TextEncoder().encode(text).length,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// snippets store
// ---------------------------------------------------------------------------
describe('snippets store', () => {
  it('upsert / getByHash roundtrip', async () => {
    const row = await makeRow();
    await snippets.upsert(row);
    const got = await snippets.getByHash(row.hash);
    expect(got).toMatchObject({ hash: row.hash, itemId: row.itemId, text: row.text });
  });

  it('getByHash returns undefined for unknown hash', async () => {
    expect(await snippets.getByHash('deadbeef')).toBeUndefined();
  });

  it('getByItemId returns matching row via index lookup', async () => {
    const row1 = await makeRow({ itemId: 'item-A', canonicalUrl: 'https://a.com' });
    const row2 = await makeRow({ itemId: 'item-B', canonicalUrl: 'https://b.com' });
    await snippets.upsert(row1);
    await snippets.upsert(row2);
    const found = await snippets.getByItemId('item-A');
    expect(found?.hash).toBe(row1.hash);
    expect(await snippets.getByItemId('item-B')).toMatchObject({ itemId: 'item-B' });
    expect(await snippets.getByItemId('item-MISSING')).toBeUndefined();
  });

  it('getByItemId works correctly after multiple upserts', async () => {
    const row = await makeRow({ itemId: 'multi-upsert', canonicalUrl: 'https://multi.com' });
    await snippets.upsert(row);
    await snippets.upsert({ ...row, status: 'stale' as const, updatedAt: 5000 });
    await snippets.upsert({ ...row, status: 'ok' as const, updatedAt: 9000 });
    const found = await snippets.getByItemId('multi-upsert');
    expect(found?.itemId).toBe('multi-upsert');
    expect(found?.updatedAt).toBe(9000);
  });

  it('getByCanonicalUrl returns matching row', async () => {
    const row = await makeRow({ itemId: 'cu-item', canonicalUrl: 'https://canonical.com/test' });
    await snippets.upsert(row);
    const found = await snippets.getByCanonicalUrl('https://canonical.com/test');
    expect(found?.hash).toBe(row.hash);
    expect(await snippets.getByCanonicalUrl('https://canonical.com/missing')).toBeUndefined();
  });

  it('deleteByItemId removes only the target row', async () => {
    const row1 = await makeRow({ itemId: 'del-A', canonicalUrl: 'https://del-a.com' });
    const row2 = await makeRow({ itemId: 'del-B', canonicalUrl: 'https://del-b.com' });
    await snippets.upsert(row1);
    await snippets.upsert(row2);
    await snippets.deleteByItemId('del-A');
    expect(await snippets.getByHash(row1.hash)).toBeUndefined();
    expect(await snippets.getByHash(row2.hash)).toBeDefined();
  });

  it('count reflects number of stored rows', async () => {
    expect(await snippets.count()).toBe(0);
    await snippets.upsert(await makeRow({ itemId: 'c1', canonicalUrl: 'https://c1.com' }));
    await snippets.upsert(await makeRow({ itemId: 'c2', canonicalUrl: 'https://c2.com' }));
    expect(await snippets.count()).toBe(2);
  });

  it('getAll returns all rows', async () => {
    const r1 = await makeRow({ itemId: 'ga1', canonicalUrl: 'https://ga1.com' });
    const r2 = await makeRow({ itemId: 'ga2', canonicalUrl: 'https://ga2.com' });
    await snippets.upsert(r1);
    await snippets.upsert(r2);
    const all = await snippets.getAll();
    expect(all.length).toBe(2);
    expect(all.map((r) => r.itemId).sort()).toEqual(['ga1', 'ga2']);
  });

  it('clear removes all rows', async () => {
    await snippets.upsert(await makeRow({ itemId: 'cl1', canonicalUrl: 'https://cl1.com' }));
    await snippets.clear();
    expect(await snippets.count()).toBe(0);
  });

  it('upsert overwrites existing row for the same hash', async () => {
    const row = await makeRow();
    await snippets.upsert(row);
    const updated = { ...row, status: 'stale' as const, updatedAt: 9999 };
    await snippets.upsert(updated);
    const got = await snippets.getByHash(row.hash);
    expect(got?.status).toBe('stale');
    expect(got?.updatedAt).toBe(9999);
  });
});
