import { openDb } from '../storage/db.js';
import type { Item } from '../shared/item-types.js';
import type { ParsedFilters } from './filters.js';
import type { LexIndex } from './lex.js';

export type CandidateSet = { items: Item[]; source: 'index' | 'scan' };

// ─── in-memory filter ───────────────────────────────────────────────────────

interface SkipFlags {
  domain?: boolean;
  source?: boolean;
  time?: boolean;
}

function passesMemoryFilters(item: Item, f: ParsedFilters, skip: SkipFlags = {}): boolean {
  // sources
  if (!skip.source && f.sources && f.sources.length > 0) {
    if (!f.sources.includes(item.source)) return false;
  }

  // site (domain — already lowercased on item)
  if (!skip.domain && f.site && f.site.length > 0) {
    if (!f.site.includes(item.domain)) return false;
  }

  // folder — prefix match against lowercased folderPath joined with '/'
  if (f.folder && f.folder.length > 0) {
    const joined = item.folderPath?.map(s => s.toLowerCase()).join('/') ?? '';
    const matches = f.folder.some(prefix => joined.startsWith(prefix));
    if (!matches) return false;
  }

  // tags — case-insensitive intersection; filter union must hit at least once
  if (f.tags && f.tags.length > 0) {
    const itemTagsLower = (item.tags ?? []).map(t => t.toLowerCase());
    const filterTagsLower = f.tags.map(t => t.toLowerCase());
    const hasIntersection = filterTagsLower.some(ft => itemTagsLower.includes(ft));
    if (!hasIntersection) return false;
  }

  // time range — use lastVisitAt ?? createdAt
  if (!skip.time && (f.after !== undefined || f.before !== undefined)) {
    const ts = item.lastVisitAt ?? item.createdAt;
    if (f.after !== undefined && ts < f.after) return false;
    if (f.before !== undefined && ts > f.before) return false;
  }

  return true;
}

// ─── index path (text present) ──────────────────────────────────────────────

async function fromIndex(f: ParsedFilters, opts: { limit: number; lex: LexIndex }): Promise<CandidateSet> {
  const cap = opts.limit * 4;
  const hits = opts.lex.search(f.text, cap);

  if (hits.length === 0) return { items: [], source: 'index' };

  const ids = hits.map(h => h.id);
  const db = await openDb();

  const loaded = await new Promise<Array<Item | undefined>>((resolve, reject) => {
    const tx = db.transaction('items', 'readonly');
    const store = tx.objectStore('items');
    const pending: Array<Item | undefined> = new Array(ids.length).fill(undefined);

    ids.forEach((id, i) => {
      const req = store.get(id);
      req.onsuccess = () => { pending[i] = req.result as Item | undefined; };
    });

    tx.oncomplete = () => resolve(pending);
    tx.onerror = () => reject(tx.error);
  });

  const items: Item[] = [];
  for (const item of loaded) {
    if (item === undefined) continue; // deleted mid-flight
    if (passesMemoryFilters(item, f)) items.push(item);
  }

  return { items, source: 'index' };
}

// ─── scan path (empty text) ──────────────────────────────────────────────────

function chooseScanIndex(f: ParsedFilters): 'domain' | 'source' | 'time' | 'main' {
  const hasSite = f.site && f.site.length > 0;
  const hasSources = f.sources && f.sources.length > 0;
  const hasTime = f.after !== undefined || f.before !== undefined;

  if (f.site?.length === 1 && !hasSources) return 'domain';
  if (f.sources?.length === 1 && !hasSite) return 'source';
  if (hasTime && !hasSite && !hasSources) return 'time';
  return 'main';
}

function makeTimeRange(after?: number, before?: number): IDBKeyRange | null {
  if (after !== undefined && before !== undefined) return IDBKeyRange.bound(after, before);
  if (after !== undefined) return IDBKeyRange.lowerBound(after);
  if (before !== undefined) return IDBKeyRange.upperBound(before);
  return null;
}

async function fromScan(f: ParsedFilters, limit: number): Promise<CandidateSet> {
  const cap = limit * 4;
  const indexKind = chooseScanIndex(f);

  const db = await openDb();

  const fetched = await new Promise<Item[]>((resolve, reject) => {
    const tx = db.transaction('items', 'readonly');
    const store = tx.objectStore('items');
    const collected: Item[] = [];

    tx.oncomplete = () => resolve(collected);
    tx.onerror = () => reject(tx.error);

    let req: IDBRequest<IDBCursorWithValue | null>;

    if (indexKind === 'domain') {
      req = store.index('by-domain').openCursor(IDBKeyRange.only(f.site![0]));
    } else if (indexKind === 'source') {
      req = store.index('by-source').openCursor(IDBKeyRange.only(f.sources![0]));
    } else if (indexKind === 'time') {
      const range = makeTimeRange(f.after, f.before);
      req = range
        ? store.index('by-lastVisitAt').openCursor(range)
        : store.openCursor();
    } else {
      req = store.openCursor();
    }

    const skip: SkipFlags = {
      domain: indexKind === 'domain',
      source: indexKind === 'source',
      time: indexKind === 'time',
    };

    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor || collected.length >= cap) return; // let tx auto-commit
      const item = cursor.value as Item;
      if (passesMemoryFilters(item, f, skip)) {
        collected.push(item);
      }
      cursor.continue();
    };

    req.onerror = () => reject(req.error);
  });

  return { items: fetched, source: 'scan' };
}

// ─── public API ─────────────────────────────────────────────────────────────

export async function getCandidates(
  f: ParsedFilters,
  opts: { limit: number; lex: LexIndex },
): Promise<CandidateSet> {
  const limit = opts.limit ?? 20;
  if (f.text && f.text.length > 0) {
    return fromIndex(f, { ...opts, limit });
  }
  return fromScan(f, limit);
}
