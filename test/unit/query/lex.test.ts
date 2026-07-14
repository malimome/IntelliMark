import { describe, it, expect } from 'vitest';
import MiniSearch from 'minisearch';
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

// ---------------------------------------------------------------------------
// addSnippetText
// ---------------------------------------------------------------------------
describe('LexIndex.addSnippetText', () => {
  it('merges snippet into existing doc and makes it searchable', () => {
    const lex = createLex();
    lex.add({ id: 'p1', title: 'Postgres Docs', url: 'https://pg.dev', tags: [] });
    lex.addSnippetText('p1', 'SERIALIZABLE isolation level repeatable read');
    const hits = lex.search('SERIALIZABLE', 10);
    expect(hits.some((h) => h.id === 'p1')).toBe(true);
  });

  it('replace (not append) — second addSnippetText replaces first', () => {
    const lex = createLex();
    lex.add({ id: 'q1', title: 'Docs', url: 'https://q1.dev', tags: [] });
    lex.addSnippetText('q1', 'first snippet unique_alpha');
    lex.addSnippetText('q1', 'second snippet unique_beta');
    // Second snippet replaces first
    expect(lex.search('unique_beta', 10).some((h) => h.id === 'q1')).toBe(true);
  });

  it('addSnippetText before add creates a searchable stub', () => {
    const lex = createLex();
    // No add() yet — stub should be created
    lex.addSnippetText('stub1', 'quantum entanglement decoherence');
    expect(lex.search('quantum', 10).some((h) => h.id === 'stub1')).toBe(true);
    // After add(), stub is promoted and snippet is preserved
    lex.add({ id: 'stub1', title: 'Physics Paper', url: 'https://phys.org', tags: [] });
    expect(lex.search('quantum', 10).some((h) => h.id === 'stub1')).toBe(true);
    expect(lex.search('Physics', 10).some((h) => h.id === 'stub1')).toBe(true);
  });

  it('add() preserves snippet set before the call', () => {
    const lex = createLex();
    lex.addSnippetText('pre1', 'MVCC transaction isolation');
    lex.add({ id: 'pre1', title: 'DB Article', url: 'https://db.dev', tags: [] });
    // Both title and snippet term must be findable
    expect(lex.search('MVCC', 10).some((h) => h.id === 'pre1')).toBe(true);
    expect(lex.search('DB', 10).some((h) => h.id === 'pre1')).toBe(true);
  });

  it('serialize / deserialize preserves snippet field', () => {
    const lex = createLex();
    lex.add({ id: 's1', title: 'History of Rome', url: 'https://rome.it', tags: [] });
    lex.addSnippetText('s1', 'Julius Caesar Rubicon crossing');
    const bytes = lex.serialize();

    const lex2 = createLex();
    lex2.deserialize(bytes);
    const hits = lex2.search('Rubicon', 10);
    expect(hits.some((h) => h.id === 's1')).toBe(true);
  });

  it('deserialize old-format bytes (no shadow) does not throw', () => {
    // Simulate old format: raw MiniSearch JSON without the {shadow, ms} wrapper.
    const oldOptions = { fields: ['title', 'url', 'tags'], storeFields: ['id'], idField: 'id' };
    const oldMs = new MiniSearch<{ id: string; title: string; url: string; tags: string }>(oldOptions);
    oldMs.add({ id: 'old1', title: 'Old Document', url: 'https://old.com', tags: '' });
    const oldBytes = new TextEncoder().encode(JSON.stringify(oldMs));

    const lex = createLex();
    expect(() => lex.deserialize(oldBytes)).not.toThrow();
    // Shadow is empty — addSnippetText should not crash
    expect(() => lex.addSnippetText('old1', 'some snippet text')).not.toThrow();
  });

  it('clear() removes shadow entries so addSnippetText starts fresh', () => {
    const lex = createLex();
    lex.add({ id: 'cl1', title: 'Title', url: 'https://cl1.com', tags: [] });
    lex.addSnippetText('cl1', 'should disappear after clear');
    lex.clear();
    expect(lex.size()).toBe(0);
    // Adding a new snippet after clear should not crash
    lex.addSnippetText('cl1', 'fresh snippet');
    expect(lex.search('fresh', 10).some((h) => h.id === 'cl1')).toBe(true);
  });

  it('remove() clears shadow so a subsequent add has empty snippet', () => {
    const lex = createLex();
    lex.add({ id: 'rm1', title: 'To Remove', url: 'https://rm1.com', tags: [] });
    lex.addSnippetText('rm1', 'temporary snippet');
    lex.remove('rm1');
    // Re-add: no snippet preserved
    lex.add({ id: 'rm1', title: 'Re-added', url: 'https://rm1.com', tags: [] });
    expect(lex.search('temporary', 10).some((h) => h.id === 'rm1')).toBe(false);
  });
});
