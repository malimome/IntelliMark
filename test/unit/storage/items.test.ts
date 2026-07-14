import { describe, it, expect } from 'vitest';
import { items } from '../../../src/storage/items.js';

const base = {
  id: 'i1',
  source: 'bookmark' as const,
  url: 'https://Example.COM/Foo?utm_source=x',
  title: 'Foo',
  createdAt: 1000,
  lastVisitAt: 2000,
  visitCount: 1,
};

describe('items store', () => {
  it('upserts and recomputes canonicalUrl + domain', async () => {
    await items.upsert(base);
    const got = await items.getById('i1');
    expect(got?.canonicalUrl).toBe('https://example.com/Foo');
    expect(got?.domain).toBe('example.com');
  });

  it('getByCanonicalUrl returns the item', async () => {
    await items.upsert(base);
    const got = await items.getByCanonicalUrl('https://example.com/Foo');
    expect(got?.id).toBe('i1');
  });

  it('query by source', async () => {
    await items.upsert(base);
    await items.upsert({ ...base, id: 'i2', source: 'history', url: 'https://a.com/' });
    const rows = await items.query({ source: 'bookmark' });
    expect(rows.map((r) => r.id)).toEqual(['i1']);
  });

  it('query with prefix on title', async () => {
    await items.upsert(base);
    await items.upsert({ ...base, id: 'i2', title: 'Bar', url: 'https://a.com/' });
    const rows = await items.query({ prefix: 'Fo' });
    expect(rows.map((r) => r.id)).toEqual(['i1']);
  });

  it('query respects limit', async () => {
    for (let i = 0; i < 5; i++) {
      await items.upsert({ ...base, id: `x${i}`, url: `https://a.com/${i}` });
    }
    const rows = await items.query({ limit: 2 });
    expect(rows.length).toBe(2);
  });

  it('delete removes the row', async () => {
    await items.upsert(base);
    await items.delete('i1');
    expect(await items.getById('i1')).toBeUndefined();
  });

  it('count per source', async () => {
    await items.upsert(base);
    await items.upsert({ ...base, id: 'i2', source: 'history', url: 'https://a.com/' });
    expect(await items.count('bookmark')).toBe(1);
    expect(await items.count('history')).toBe(1);
    expect(await items.count()).toBe(2);
  });
});
