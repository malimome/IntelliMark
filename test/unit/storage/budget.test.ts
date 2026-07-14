import { describe, it, expect } from 'vitest';
import { items } from '../../../src/storage/items.js';
import { vectors } from '../../../src/storage/vectors.js';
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
});
