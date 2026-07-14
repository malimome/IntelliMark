import { describe, it, expect } from 'vitest';
import { createLex } from '../../../src/query/lex.js';

const ITEMS = [
  { id: 'a1', title: 'TypeScript Guide', url: 'https://ts.dev/guide', tags: ['typescript', 'guide'] },
  { id: 'a2', title: 'React Hooks Tutorial', url: 'https://react.dev/hooks', tags: ['react', 'hooks'] },
  { id: 'a3', title: 'MiniSearch Full-Text Search', url: 'https://lucaong.github.io/minisearch', tags: ['search', 'library'] },
];

describe('LexIndex', () => {
  it('starts empty', () => {
    const lex = createLex();
    expect(lex.size()).toBe(0);
  });

  it('adds items and reports correct size', () => {
    const lex = createLex();
    for (const item of ITEMS) lex.add(item);
    expect(lex.size()).toBe(3);
  });

  it('returns hits for exact-ish title match', () => {
    const lex = createLex();
    for (const item of ITEMS) lex.add(item);
    const hits = lex.search('typescript', 10);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].id).toBe('a1');
  });

  it('returns hits via prefix match', () => {
    const lex = createLex();
    for (const item of ITEMS) lex.add(item);
    const hits = lex.search('typescri', 10);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].id).toBe('a1');
  });

  it('returns hits via tag search', () => {
    const lex = createLex();
    for (const item of ITEMS) lex.add(item);
    const hits = lex.search('hooks', 10);
    expect(hits.some((h) => h.id === 'a2')).toBe(true);
  });

  it('respects limit parameter', () => {
    const lex = createLex();
    for (const item of ITEMS) lex.add(item);
    // broad search to get multiple results
    const hits = lex.search('guide', 1);
    expect(hits.length).toBeLessThanOrEqual(1);
  });

  it('removes an item', () => {
    const lex = createLex();
    for (const item of ITEMS) lex.add(item);
    lex.remove('a1');
    expect(lex.size()).toBe(2);
    const hits = lex.search('typescript', 10);
    expect(hits.every((h) => h.id !== 'a1')).toBe(true);
  });

  it('remove is safe for non-existent id', () => {
    const lex = createLex();
    expect(() => lex.remove('does-not-exist')).not.toThrow();
  });

  it('add replaces existing document (no duplicate)', () => {
    const lex = createLex();
    lex.add({ id: 'a1', title: 'Original Title', url: 'https://ts.dev', tags: [] });
    lex.add({ id: 'a1', title: 'Updated Title', url: 'https://ts.dev', tags: [] });
    expect(lex.size()).toBe(1);
    const hits = lex.search('Updated', 10);
    expect(hits.length).toBeGreaterThan(0);
  });

  it('works with no tags', () => {
    const lex = createLex();
    lex.add({ id: 'x', title: 'No Tags', url: 'https://example.com' });
    expect(lex.size()).toBe(1);
  });

  it('serialize / deserialize round-trips correctly', () => {
    const lex = createLex();
    for (const item of ITEMS) lex.add(item);
    const bytes = lex.serialize();
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.byteLength).toBeGreaterThan(0);

    const lex2 = createLex();
    lex2.deserialize(bytes);
    expect(lex2.size()).toBe(3);

    const hits1 = lex.search('react', 10);
    const hits2 = lex2.search('react', 10);
    expect(hits2.map((h) => h.id)).toEqual(hits1.map((h) => h.id));
  });

  it('serialize empty index and deserialize yields empty', () => {
    const lex = createLex();
    const bytes = lex.serialize();
    const lex2 = createLex();
    lex2.deserialize(bytes);
    expect(lex2.size()).toBe(0);
    expect(lex2.search('anything', 10)).toHaveLength(0);
  });
});
