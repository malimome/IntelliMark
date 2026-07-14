import { openDb } from './db.js';
import { canonicalize } from '../indexer/canonicalize.js';
import type { Item, ItemInput, ItemQuery, Source } from '../shared/item-types.js';

async function upsert(input: ItemInput): Promise<Item> {
  const { canonicalUrl, domain } = canonicalize(input.url);
  const row: Item = { ...input, canonicalUrl, domain };
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    tx.objectStore('items').put(row);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return row;
}

async function getById(id: string): Promise<Item | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readonly');
    const req = tx.objectStore('items').get(id);
    req.onsuccess = () => resolve(req.result as Item | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function getByCanonicalUrl(canonicalUrl: string): Promise<Item | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readonly');
    const req = tx.objectStore('items').index('by-canonicalUrl').get(canonicalUrl);
    req.onsuccess = () => resolve(req.result as Item | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function query(filter: ItemQuery = {}): Promise<Item[]> {
  const db = await openDb();
  const rows = await new Promise<Item[]>((resolve, reject) => {
    const tx = db.transaction('items', 'readonly');
    const store = tx.objectStore('items');
    const source: IDBRequest<Item[]> = filter.source
      ? store.index('by-source').getAll(filter.source)
      : store.getAll();
    source.onsuccess = () => resolve(source.result as Item[]);
    source.onerror = () => reject(source.error);
  });

  let out = rows;
  if (filter.folderPath) out = out.filter((r) => (r.folderPath ?? []).includes(filter.folderPath!));
  if (filter.domain) out = out.filter((r) => r.domain === filter.domain);
  if (filter.timeRange) {
    const { from, to } = filter.timeRange;
    out = out.filter((r) => (r.lastVisitAt ?? r.createdAt) >= from && (r.lastVisitAt ?? r.createdAt) <= to);
  }
  if (filter.prefix) {
    const p = filter.prefix.toLowerCase();
    out = out.filter((r) => r.title.toLowerCase().startsWith(p));
  }
  if (filter.limit !== undefined) out = out.slice(0, filter.limit);
  return out;
}

async function del(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    tx.objectStore('items').delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function count(source?: Source): Promise<number> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readonly');
    const store = tx.objectStore('items');
    const req = source ? store.index('by-source').count(source) : store.count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const items = { upsert, getById, getByCanonicalUrl, query, delete: del, count };
export type { Item, ItemInput, ItemQuery, Source };
