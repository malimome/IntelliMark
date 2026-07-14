import { describe, it, expect } from 'vitest';
import { items } from '../../../src/storage/items.js';
import { vectors } from '../../../src/storage/vectors.js';
import { snippets } from '../../../src/storage/snippets.js';
import { budget } from '../../../src/storage/budget.js';

describe('budget.sweep', () => {
  it('evicts lowest-scoring items to fit the budget', async () => {
    // 3 items each estimated at ~1KB byteSize; budget = 2KB → evict 1
    const now = Date.now();
    await items.upsert({ id: 'a', source: 'history', url: 'https://a.com/', title: 'A', createdAt: now - 1e9, visitCount: 1, byteSize: 1024 });
    await items.upsert({ id: 'b', source: 'bookmark', url: 'https://b.com/', title: 'B', createdAt: now, visitCount: 1, byteSize: 1024 });
    await items.upsert({ id: 'c', source: 'tab', url: 'https://c.com/', title: 'C', createdAt: now, visitCount: 1, byteSize: 1024 });
    const rep = await budget.sweep({ budgetBytes: 2048 });
    expect(rep.deletedItems).toBeGreaterThanOrEqual(1);
    expect(rep.evictedItemIds).toHaveLength(rep.deletedItems);
    expect(rep.evictedItemIds.every((id) => typeof id === 'string')).toBe(true);
    const remaining = await items.query({});
    expect(remaining.find((r) => r.id === 'b')).toBeDefined(); // bookmark preferred
  });

  it('deletes orphan vectors after item deletion', async () => {
    await vectors.getOrPut('orphan-hash', new Float32Array([1, 2, 3]), 3.7, 'm');
    const rep = await budget.sweep({ budgetBytes: 1024 * 1024 });
    expect(rep.deletedVectors).toBe(1);
  });

  it('preserves item vectorHash and snippet-chunk vectorHashes during sweep', async () => {
    const now = Date.now();
    await items.upsert({ id: 'sn-item', source: 'bookmark', url: 'https://sn.com/', title: 'SN', createdAt: now, visitCount: 1, byteSize: 100, vectorHash: 'vec-A' });
    await vectors.getOrPut('vec-A', new Float32Array([1, 0, 0]), 1, 'm');
    await vectors.getOrPut('vec-B', new Float32Array([0, 1, 0]), 1, 'm');
    await vectors.getOrPut('vec-C', new Float32Array([0, 0, 1]), 1, 'm');
    await snippets.upsert({
      hash: 'snip-hash-1',
      itemId: 'sn-item',
      canonicalUrl: 'https://sn.com/',
      text: 'hello',
      chunks: [
        { index: 0, text: 'hello', vectorHash: 'vec-B' },
        { index: 1, text: 'world', vectorHash: 'vec-C' },
      ],
      status: 'ok',
      modelId: 'm',
      createdAt: now,
      updatedAt: now,
      bytes: 5,
    });
    const rep = await budget.sweep({ budgetBytes: 1024 * 1024 });
    expect(rep.deletedVectors).toBe(0);
    expect(await vectors.get('vec-A')).toBeDefined();
    expect(await vectors.get('vec-B')).toBeDefined();
    expect(await vectors.get('vec-C')).toBeDefined();
  });

  it('preserves snippet-chunk vectors even when item has no vectorHash', async () => {
    const now = Date.now();
    await items.upsert({ id: 'sn-novh', source: 'tab', url: 'https://novh.com/', title: 'NoVH', createdAt: now, visitCount: 1, byteSize: 50 });
    await vectors.getOrPut('chunk-only-X', new Float32Array([1, 1, 0]), 1.41, 'm');
    await snippets.upsert({
      hash: 'snip-novh',
      itemId: 'sn-novh',
      canonicalUrl: 'https://novh.com/',
      text: 'content',
      chunks: [{ index: 0, text: 'content', vectorHash: 'chunk-only-X' }],
      status: 'ok',
      modelId: 'm',
      createdAt: now,
      updatedAt: now,
      bytes: 7,
    });
    const rep = await budget.sweep({ budgetBytes: 1024 * 1024 });
    expect(rep.deletedVectors).toBe(0);
    expect(await vectors.get('chunk-only-X')).toBeDefined();
  });
});
