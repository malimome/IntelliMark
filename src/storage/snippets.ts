import { openDb } from './db.js';

// Re-exported for handlers.ts backward compat (used by 'snippet-opportunistic' etc.)
export class NotImplementedError extends Error {
  constructor(phase: string) {
    super(`NotImplemented(${phase})`);
    this.name = 'NotImplementedError';
  }
}

export interface SnippetRow {
  hash: string;              // sha256(canonicalUrl + '|' + text) first 32 hex chars
  itemId: string;
  canonicalUrl: string;
  text: string;              // capped to 8 KB UTF-8 bytes on word boundary
  chunks: { index: number; text: string; vectorHash: string }[];
  status: 'ok' | 'unfetchable' | 'stale';
  modelId: string;           // from router at the time chunks were embedded
  createdAt: number;
  updatedAt: number;
  bytes: number;             // TextEncoder.encode(text).length
}

/** Caps text to maxBytes UTF-8 bytes on a word boundary. */
export function capText(text: string, maxBytes = 8192): string {
  const encoder = new TextEncoder();
  const encoded = encoder.encode(text);
  if (encoded.length <= maxBytes) return text;

  // Binary search: find the largest char count whose UTF-8 encoding fits in maxBytes
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (encoder.encode(text.slice(0, mid)).length <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  const prefix = text.slice(0, lo);

  // Walk back (right-to-left) to find the last whitespace boundary
  for (let i = prefix.length - 1; i >= 0; i--) {
    const c = prefix[i];
    if (c === ' ' || c === '\n' || c === '\t') {
      return prefix.slice(0, i).trimEnd();
    }
  }

  // No whitespace found: byte-level hard cut, decode-safe.
  // Take exactly maxBytes raw bytes; TextDecoder(fatal:false) replaces broken
  // UTF-8 tail sequences with U+FFFD, which we then strip.
  const trimBytes = encoded.slice(0, maxBytes);
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(trimBytes);
  return decoded.replace(/\uFFFD+$/, '');
}

/** sha256(canonicalUrl + '|' + text) via crypto.subtle; returns first 32 hex chars. */
export async function computeHash(canonicalUrl: string, text: string): Promise<string> {
  const input = `${canonicalUrl}|${text}`;
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

async function upsert(row: SnippetRow): Promise<void> {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('snippets', 'readwrite');
    tx.objectStore('snippets').put(row);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getByHash(hash: string): Promise<SnippetRow | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('snippets', 'readonly');
    const req = tx.objectStore('snippets').get(hash);
    req.onsuccess = () => resolve(req.result as SnippetRow | undefined);
    req.onerror = () => reject(req.error);
  });
}

/** Uses by-itemId index for O(1) lookup. */
async function getByItemId(itemId: string): Promise<SnippetRow | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('snippets', 'readonly');
    const req = tx.objectStore('snippets').index('by-itemId').get(itemId);
    req.onsuccess = () => resolve(req.result as SnippetRow | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function getAll(): Promise<SnippetRow[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('snippets', 'readonly');
    const req = tx.objectStore('snippets').getAll();
    req.onsuccess = () => resolve(req.result as SnippetRow[]);
    req.onerror = () => reject(req.error);
  });
}

/** Uses by-canonicalUrl index for O(1) lookup. */
async function getByCanonicalUrl(url: string): Promise<SnippetRow | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('snippets', 'readonly');
    const req = tx.objectStore('snippets').index('by-canonicalUrl').get(url);
    req.onsuccess = () => resolve(req.result as SnippetRow | undefined);
    req.onerror = () => reject(req.error);
  });
}

/** Uses by-itemId index cursor to delete all matching rows. */
async function deleteByItemId(itemId: string): Promise<void> {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('snippets', 'readwrite');
    const req = tx.objectStore('snippets').index('by-itemId').openCursor(IDBKeyRange.only(itemId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      cursor.delete();
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function count(): Promise<number> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('snippets', 'readonly');
    const req = tx.objectStore('snippets').count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function clear(): Promise<void> {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('snippets', 'readwrite');
    tx.objectStore('snippets').clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export const snippets = { upsert, getByHash, getByItemId, getByCanonicalUrl, getAll, deleteByItemId, count, clear };
