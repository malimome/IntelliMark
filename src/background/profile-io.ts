import { openDb, SCHEMA_VERSION } from '../storage/db.js';
import { items } from '../storage/items.js';
import { snippets } from '../storage/snippets.js';
import { jobs } from '../storage/jobs.js';
import * as rebuild from './rebuild.js';
import { CONFIG } from '../shared/config.js';
import { log } from '../shared/log.js';
import type { Item } from '../shared/item-types.js';
import type { SnippetRow } from '../storage/snippets.js';

export interface ProfileDump {
  version: 1;
  schemaVersion: number;
  modelId: string;
  createdAt: number;
  items: Item[];
  vectors: Array<{ hash: string; vectorB64: string; norm: number; modelId: string; createdAt: number }>;
  snippets: SnippetRow[];
  meta: Array<{ key: string; value: unknown }>;
}

export type LoadResult = {
  items: number;
  vectors: number;
  snippets: number;
  skipped: number;
  reembedEnqueued: number;
};

// ---------------------------------------------------------------------------
// Base-64 helpers (chunk to avoid String.fromCharCode stack limit at > 64 KB)
// ---------------------------------------------------------------------------

const B64_CHUNK = 32768;

export function encodeB64(bytes: Uint8Array): string {
  let raw = '';
  for (let i = 0; i < bytes.length; i += B64_CHUNK) {
    raw += String.fromCharCode(...bytes.subarray(i, i + B64_CHUNK));
  }
  return btoa(raw);
}

export function decodeB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------------------------------------------------------------------------
// Clear stores for replace-import (skips jobs, lex — jobs are transient, lex
// is rebuilt after import; does NOT revoke permissions).
// ---------------------------------------------------------------------------

async function clearForImport(): Promise<void> {
  const db = await openDb();
  const storeNames = ['items', 'vectors', 'snippets', 'meta'] as const;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([...storeNames], 'readwrite');
    for (const name of storeNames) {
      const req = tx.objectStore(name).clear();
      req.onerror = () => reject(req.error);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---------------------------------------------------------------------------
// dumpProfile
// ---------------------------------------------------------------------------

export async function dumpProfile(): Promise<ProfileDump> {
  const db = await openDb();

  const allItems = await items.query({});

  const allVectorRows = await new Promise<Array<{ hash: string; bytes: Uint8Array; norm: number; modelId: string; createdAt: number }>>(
    (resolve, reject) => {
      const tx = db.transaction('vectors', 'readonly');
      const req = tx.objectStore('vectors').getAll();
      req.onsuccess = () => resolve(req.result as Array<{ hash: string; bytes: Uint8Array; norm: number; modelId: string; createdAt: number }>);
      req.onerror = () => reject(req.error);
    },
  );

  const allSnippets = await snippets.getAll();

  const allMeta = await new Promise<Array<{ key: string; value: unknown }>>((resolve, reject) => {
    const tx = db.transaction('meta', 'readonly');
    const req = tx.objectStore('meta').getAll();
    req.onsuccess = () => resolve(req.result as Array<{ key: string; value: unknown }>);
    req.onerror = () => reject(req.error);
  });

  return {
    version: 1,
    schemaVersion: SCHEMA_VERSION,
    modelId: CONFIG.MODEL_ID,
    createdAt: Date.now(),
    items: allItems,
    vectors: allVectorRows.map((v) => ({
      hash: v.hash,
      vectorB64: encodeB64(v.bytes),
      norm: v.norm,
      modelId: v.modelId,
      createdAt: v.createdAt,
    })),
    snippets: allSnippets,
    meta: allMeta,
  };
}

// ---------------------------------------------------------------------------
// loadProfile
// ---------------------------------------------------------------------------

export async function loadProfile(
  dump: ProfileDump,
  opts?: { merge?: boolean },
): Promise<LoadResult> {
  if (dump.version !== 1) throw new Error('unsupported version');
  if (dump.schemaVersion !== SCHEMA_VERSION) throw new Error('schema mismatch');

  const merge = opts?.merge ?? false;
  const currentModelId = CONFIG.MODEL_ID;
  const modelMismatch =
    dump.modelId !== currentModelId &&
    dump.modelId !== 'unknown' &&
    currentModelId !== 'unknown';

  if (modelMismatch) {
    log.warn('[profile-io] model mismatch — snippets will be marked stale and re-embed jobs enqueued', {
      dumpModel: dump.modelId,
      currentModel: currentModelId,
    });
  }

  if (!merge) {
    await clearForImport();
  }

  const db = await openDb();
  let itemsCount = 0;
  let vectorsCount = 0;
  let snippetsCount = 0;
  let skipped = 0;
  let reembedEnqueued = 0;

  // --- items ---
  for (const item of dump.items) {
    if (merge) {
      const exists = await new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction('items', 'readonly');
        const req = tx.objectStore('items').get(item.id);
        req.onsuccess = () => resolve(req.result !== undefined);
        req.onerror = () => reject(req.error);
      });
      if (exists) { skipped++; continue; }
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('items', 'readwrite');
      tx.objectStore('items').put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    itemsCount++;
  }

  // --- vectors ---
  for (const v of dump.vectors) {
    if (merge) {
      const exists = await new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction('vectors', 'readonly');
        const req = tx.objectStore('vectors').get(v.hash);
        req.onsuccess = () => resolve(req.result !== undefined);
        req.onerror = () => reject(req.error);
      });
      if (exists) { skipped++; continue; }
    }
    const bytes = decodeB64(v.vectorB64);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('vectors', 'readwrite');
      tx.objectStore('vectors').put({ hash: v.hash, bytes, norm: v.norm, modelId: v.modelId, createdAt: v.createdAt });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    vectorsCount++;
  }

  // --- snippets ---
  for (const snippet of dump.snippets) {
    if (merge) {
      const existing = await snippets.getByHash(snippet.hash);
      if (existing) { skipped++; continue; }
    }
    const row: SnippetRow = modelMismatch ? { ...snippet, status: 'stale' } : snippet;
    await snippets.upsert(row);
    snippetsCount++;

    if (modelMismatch) {
      for (const chunk of snippet.chunks) {
        await jobs.enqueue({ type: 'reembed', payload: { id: snippet.itemId, chunkIndex: chunk.index } });
        reembedEnqueued++;
      }
    }
  }

  // --- meta ---
  for (const entry of dump.meta) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ key: entry.key, value: entry.value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // Rebuild lex from imported items.
  await rebuild.rebuildLex();

  return { items: itemsCount, vectors: vectorsCount, snippets: snippetsCount, skipped, reembedEnqueued };
}
