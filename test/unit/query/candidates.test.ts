import { describe, it, expect } from 'vitest';
import { getCandidates } from '../../../src/query/candidates.js';
import { items } from '../../../src/storage/items.js';
import { createLex } from '../../../src/query/lex.js';
import type { ParsedFilters } from '../../../src/query/filters.js';
import type { Item } from '../../../src/shared/item-types.js';

// ─── helpers ────────────────────────────────────────────────────────────────

let _seq = 0;
function makeItem(overrides: Partial<Item> & { id: string; source: Item['source'] }): Omit<Item, 'canonicalUrl' | 'domain'> {
  _seq++;
  return {
    url: `https://example${_seq}.com/page`,
    title: `Item ${overrides.id}`,
    createdAt: 1_000_000 + _seq * 1000,
    visitCount: 1,
    ...overrides,
  };
}

function noText(extra: Partial<ParsedFilters> = {}): ParsedFilters {
  return { text: '', ...extra };
}

// ─── tests ──────────────────────────────────────────────────────────────────

describe('getCandidates', () => {

  // 1. Text query → lex index path, returns source:'index'
  it('text query hits both bookmarks and history via lex; returns source:"index"', async () => {
    const lex = createLex();

    const bk = await items.upsert(makeItem({ id: 'bk1', source: 'bookmark', title: 'Rust Programming Guide', url: 'https://rust-lang.org/guide' }));
    const hist = await items.upsert(makeItem({ id: 'h1', source: 'history', title: 'Rust Book Online', url: 'https://doc.rust-lang.org/book' }));

    lex.add({ id: bk.id, title: bk.title, url: bk.url });
    lex.add({ id: hist.id, title: hist.title, url: hist.url });

    const result = await getCandidates({ text: 'rust' }, { limit: 5, lex });

    expect(result.source).toBe('index');
    const ids = result.items.map(i => i.id);
    expect(ids).toContain('bk1');
    expect(ids).toContain('h1');
  });

  // 2. site: alone with empty text uses domain index, returns only matching items
  it('site:foo.com alone with empty text uses domain index; returns only matching items; source:"scan"', async () => {
    await items.upsert(makeItem({ id: 'foo1', source: 'history', url: 'https://foo.com/a', title: 'Foo A' }));
    await items.upsert(makeItem({ id: 'foo2', source: 'history', url: 'https://foo.com/b', title: 'Foo B' }));
    await items.upsert(makeItem({ id: 'bar1', source: 'history', url: 'https://bar.com/c', title: 'Bar C' }));

    const lex = createLex();
    const result = await getCandidates(noText({ site: ['foo.com'] }), { limit: 5, lex });

    expect(result.source).toBe('scan');
    const ids = result.items.map(i => i.id);
    expect(ids).toContain('foo1');
    expect(ids).toContain('foo2');
    expect(ids).not.toContain('bar1');
  });

  // 3. Empty query + @tabs returns all tabs, no others
  it('empty query + @tabs returns all tabs and no other sources; source:"scan"', async () => {
    await items.upsert(makeItem({ id: 't1', source: 'tab', url: 'https://tab1.com/', title: 'Tab 1' }));
    await items.upsert(makeItem({ id: 't2', source: 'tab', url: 'https://tab2.com/', title: 'Tab 2' }));
    await items.upsert(makeItem({ id: 'bk2', source: 'bookmark', url: 'https://bk2.com/', title: 'Bookmark' }));
    await items.upsert(makeItem({ id: 'h2', source: 'history', url: 'https://h2.com/', title: 'History' }));

    const lex = createLex();
    const result = await getCandidates(noText({ sources: ['tab'] }), { limit: 5, lex });

    expect(result.source).toBe('scan');
    const ids = result.items.map(i => i.id);
    expect(ids).toContain('t1');
    expect(ids).toContain('t2');
    expect(ids).not.toContain('bk2');
    expect(ids).not.toContain('h2');
  });

  // 4. Combined text + @bookmarks + time range intersects correctly
  it('text + @bookmarks + time range intersects correctly', async () => {
    const lex = createLex();
    const NOW = 1_700_000_000_000;
    const RECENT = NOW - 1000;
    const OLD = NOW - 10_000_000;

    const bkRecent = await items.upsert(makeItem({
      id: 'bkRecent', source: 'bookmark', title: 'TypeScript Handbook', url: 'https://ts.dev/handbook',
      lastVisitAt: RECENT,
    }));
    const bkOld = await items.upsert(makeItem({
      id: 'bkOld', source: 'bookmark', title: 'TypeScript Old', url: 'https://ts.dev/old',
      lastVisitAt: OLD,
    }));
    const histRecent = await items.upsert(makeItem({
      id: 'histRecent', source: 'history', title: 'TypeScript Notes', url: 'https://ts.dev/notes',
      lastVisitAt: RECENT,
    }));

    lex.add({ id: bkRecent.id, title: bkRecent.title, url: bkRecent.url });
    lex.add({ id: bkOld.id, title: bkOld.title, url: bkOld.url });
    lex.add({ id: histRecent.id, title: histRecent.title, url: histRecent.url });

    const result = await getCandidates(
      { text: 'typescript', sources: ['bookmark'], after: NOW - 5000, before: NOW + 5000 },
      { limit: 5, lex },
    );

    expect(result.source).toBe('index');
    const ids = result.items.map(i => i.id);
    expect(ids).toContain('bkRecent');      // bookmark, in time range
    expect(ids).not.toContain('bkOld');    // bookmark but outside time range
    expect(ids).not.toContain('histRecent'); // in time range but not a bookmark
  });

  // 5. Empty query with no filters returns first limit*4 scan-order items
  it('empty query with no filters returns up to limit*4 scan-order items; source:"scan"', async () => {
    const LIMIT = 2; // limit*4 = 8
    for (let i = 0; i < 12; i++) {
      await items.upsert(makeItem({ id: `item${i}`, source: 'history', url: `https://site${i}.com/`, title: `Item ${i}` }));
    }

    const lex = createLex();
    const result = await getCandidates(noText(), { limit: LIMIT, lex });

    expect(result.source).toBe('scan');
    expect(result.items.length).toBe(LIMIT * 4); // capped at 8
  });

  // 6. folder prefix-match
  it('folder:["work/"] prefix-matches folderPath:["Work", "Reports"]', async () => {
    await items.upsert(makeItem({
      id: 'wkRpt', source: 'bookmark', url: 'https://work.example.com/r', title: 'Work Report',
      folderPath: ['Work', 'Reports'],
    }));
    await items.upsert(makeItem({
      id: 'personal', source: 'bookmark', url: 'https://personal.example.com/r', title: 'Personal',
      folderPath: ['Personal'],
    }));
    await items.upsert(makeItem({
      id: 'noFolder', source: 'bookmark', url: 'https://nofolder.example.com/', title: 'No Folder',
    }));

    const lex = createLex();
    const result = await getCandidates(noText({ folder: ['work/'] }), { limit: 5, lex });

    expect(result.source).toBe('scan');
    const ids = result.items.map(i => i.id);
    expect(ids).toContain('wkRpt');
    expect(ids).not.toContain('personal');
    expect(ids).not.toContain('noFolder');
  });

  // 7. tags case-insensitive intersection
  it('tags:["Rust"] matches item with tags:["rust","systems"] (case-insensitive)', async () => {
    await items.upsert(makeItem({
      id: 'rustItem', source: 'bookmark', url: 'https://rustaceans.org/', title: 'Rustaceans',
      tags: ['rust', 'systems'],
    }));
    await items.upsert(makeItem({
      id: 'goItem', source: 'bookmark', url: 'https://golang.org/', title: 'Go Lang',
      tags: ['go', 'systems'],
    }));

    const lex = createLex();
    const result = await getCandidates(noText({ tags: ['Rust'] }), { limit: 5, lex });

    expect(result.source).toBe('scan');
    const ids = result.items.map(i => i.id);
    expect(ids).toContain('rustItem');
    expect(ids).not.toContain('goItem');
  });

  // 8. Lex hit whose getById returns undefined is skipped without throwing
  it('lex hit with no matching item in IDB is skipped without throwing', async () => {
    const lex = createLex();
    // Add to lex but NOT to items store
    lex.add({ id: 'ghost', title: 'Ghost Page', url: 'https://ghost.example.com/' });

    const realItem = await items.upsert(makeItem({ id: 'real1', source: 'history', title: 'Real Ghost Hunter', url: 'https://real.example.com/' }));
    lex.add({ id: realItem.id, title: realItem.title, url: realItem.url });

    const result = await getCandidates({ text: 'ghost' }, { limit: 5, lex });

    expect(result.source).toBe('index');
    // ghost id should be skipped
    expect(result.items.every(i => i.id !== 'ghost')).toBe(true);
    // should not throw
  });

});
