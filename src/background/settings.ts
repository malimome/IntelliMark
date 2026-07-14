import { meta, META_KEYS } from '../storage/meta.js';
import { items } from '../storage/items.js';
import { vectors } from '../storage/vectors.js';
import { snippets } from '../storage/snippets.js';
import { openDb } from '../storage/db.js';
import { loadLex } from '../storage/lex.js';
import { getSharedLex } from '../indexer/handlers.js';
import { STORAGE_BUDGET_BYTES, SEARCH_SETTINGS_DEFAULT } from '../shared/config.js';
import type { Source } from '../shared/item-types.js';
import type { VectorRow } from '../storage/vectors.js';

const MIN_BUDGET = 10 * 1024 * 1024;  // 10 MB
const MAX_BUDGET = 500 * 1024 * 1024; // 500 MB

export async function sourcesGet(): Promise<Record<Source, boolean>> {
  const [bm, hist, tab] = await Promise.all([
    meta.get<boolean>(META_KEYS.SOURCE_ENABLED_BOOKMARK),
    meta.get<boolean>(META_KEYS.SOURCE_ENABLED_HISTORY),
    meta.get<boolean>(META_KEYS.SOURCE_ENABLED_TAB),
  ]);
  return {
    bookmark: bm !== false,
    history: hist !== false,
    tab: tab !== false,
  };
}

export async function sourcesToggle(source: Source, enabled: boolean): Promise<void> {
  const keyMap: Record<Source, string> = {
    bookmark: META_KEYS.SOURCE_ENABLED_BOOKMARK,
    history: META_KEYS.SOURCE_ENABLED_HISTORY,
    tab: META_KEYS.SOURCE_ENABLED_TAB,
  };
  await meta.set(keyMap[source], enabled);
}

export async function storageUsage(): Promise<{
  items: number;
  vectors: number;
  snippets: number;
  totalBytes: number;
  budgetBytes: number;
}> {
  const [itemCount, vectorCount, snippetCount] = await Promise.all([
    items.count(),
    vectors.count(),
    snippets.count(),
  ]);

  let totalBytes = 0;
  try {
    const est = await navigator.storage.estimate();
    totalBytes = est.usage ?? 0;
  } catch {
    // navigator.storage.estimate() may not be available in all contexts
  }

  const storedBudget = await meta.get<number>(META_KEYS.STORAGE_BUDGET_BYTES);
  const budgetBytes = storedBudget ?? STORAGE_BUDGET_BYTES;

  return {
    items: itemCount,
    vectors: vectorCount,
    snippets: snippetCount,
    totalBytes,
    budgetBytes,
  };
}

export async function storageSetBudget(bytes: number): Promise<void> {
  const clamped = Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, bytes));
  await meta.set(META_KEYS.STORAGE_BUDGET_BYTES, clamped);
}

export async function clearAll(): Promise<void> {
  // Cancel any running crawl before wiping stores to avoid stale writes.
  const bulkCrawl = await import('../indexer/producers/bulk-crawl.js');
  await bulkCrawl.crawlCancel();
  await bulkCrawl.getLoopPromise();

  const db = await openDb();
  const storeNames: string[] = ['items', 'vectors', 'snippets', 'jobs', 'meta', 'lex'];
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeNames, 'readwrite');
    for (const name of storeNames) {
      const req = tx.objectStore(name).clear();
      req.onerror = () => reject(req.error);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  // Reset lex singleton in memory.
  const lex = getSharedLex();
  if (lex) lex.clear();

  // Revoke <all_urls> permission (dynamic import to avoid circular dependency).
  const { removeAllUrls } = await import('../platform/permissions.js');
  await removeAllUrls();
}

export type StorageUsageDetailed = {
  totalBytes: number;
  budgetBytes: number;
  items: { count: number; bytes: number };
  vectors: { count: number; bytes: number };
  snippets: { count: number; bytes: number };
  lex: { bytes: number };
  meta: { bytes: number };
  jobs: { count: number; bytes: number };
};

export async function storageUsageDetailed(): Promise<StorageUsageDetailed> {
  const db = await openDb();

  const allItems = await new Promise<unknown[]>((resolve, reject) => {
    const tx = db.transaction('items', 'readonly');
    const req = tx.objectStore('items').getAll();
    req.onsuccess = () => resolve(req.result as unknown[]);
    req.onerror = () => reject(req.error);
  });
  const itemsBytes = allItems.reduce<number>((s, r) => s + JSON.stringify(r).length, 0);

  const allVectors = await new Promise<VectorRow[]>((resolve, reject) => {
    const tx = db.transaction('vectors', 'readonly');
    const req = tx.objectStore('vectors').getAll();
    req.onsuccess = () => resolve(req.result as VectorRow[]);
    req.onerror = () => reject(req.error);
  });
  const vectorsBytes = allVectors.reduce((s, r) => s + (r.bytes?.byteLength ?? 0), 0);

  const allSnippets = await snippets.getAll();
  const snippetsBytes = allSnippets.reduce((s, r) => s + r.bytes, 0);

  const lexRaw = await loadLex();
  const lexBytes = lexRaw?.byteLength ?? 0;

  const allMeta = await new Promise<unknown[]>((resolve, reject) => {
    const tx = db.transaction('meta', 'readonly');
    const req = tx.objectStore('meta').getAll();
    req.onsuccess = () => resolve(req.result as unknown[]);
    req.onerror = () => reject(req.error);
  });
  const metaBytes = allMeta.reduce<number>((s, r) => s + JSON.stringify(r).length, 0);

  const allJobs = await new Promise<unknown[]>((resolve, reject) => {
    const tx = db.transaction('jobs', 'readonly');
    const req = tx.objectStore('jobs').getAll();
    req.onsuccess = () => resolve(req.result as unknown[]);
    req.onerror = () => reject(req.error);
  });
  const jobsBytes = allJobs.reduce<number>((s, r) => s + JSON.stringify(r).length, 0);

  const fallbackBytes = itemsBytes + vectorsBytes + snippetsBytes + lexBytes + metaBytes + jobsBytes;
  let totalBytes = fallbackBytes;
  try {
    const est = await navigator.storage.estimate();
    if (est.usage !== undefined) totalBytes = est.usage;
  } catch { /* keep fallback sum */ }

  const storedBudget = await meta.get<number>(META_KEYS.STORAGE_BUDGET_BYTES);
  const budgetBytes = storedBudget ?? STORAGE_BUDGET_BYTES;

  return {
    totalBytes,
    budgetBytes,
    items: { count: allItems.length, bytes: itemsBytes },
    vectors: { count: allVectors.length, bytes: vectorsBytes },
    snippets: { count: allSnippets.length, bytes: snippetsBytes },
    lex: { bytes: lexBytes },
    meta: { bytes: metaBytes },
    jobs: { count: allJobs.length, bytes: jobsBytes },
  };
}

export async function searchSettingsGet(): Promise<{
  scoreFloor: number;
  halflifeDays: number;
  historyInZeroState: boolean;
}> {
  const [floor, halflife, hist] = await Promise.all([
    meta.get<number>(META_KEYS.SEARCH_SCORE_FLOOR),
    meta.get<number>(META_KEYS.SEARCH_HALFLIFE_DAYS),
    meta.get<boolean>(META_KEYS.SEARCH_HISTORY_IN_ZERO_STATE),
  ]);
  return {
    scoreFloor: floor ?? SEARCH_SETTINGS_DEFAULT.scoreFloor,
    halflifeDays: halflife ?? SEARCH_SETTINGS_DEFAULT.halflifeDays,
    historyInZeroState: hist ?? SEARCH_SETTINGS_DEFAULT.historyInZeroState,
  };
}

export async function searchSettingsSet(
  patch: Partial<{ scoreFloor: number; halflifeDays: number; historyInZeroState: boolean }>,
): Promise<void> {
  if (patch.scoreFloor !== undefined) {
    if (patch.scoreFloor < 0 || patch.scoreFloor > 1) {
      throw new Error(`scoreFloor must be in [0, 1], got ${patch.scoreFloor}`);
    }
    await meta.set(META_KEYS.SEARCH_SCORE_FLOOR, patch.scoreFloor);
  }
  if (patch.halflifeDays !== undefined) {
    if (patch.halflifeDays < 1 || patch.halflifeDays > 365) {
      throw new Error(`halflifeDays must be in [1, 365], got ${patch.halflifeDays}`);
    }
    await meta.set(META_KEYS.SEARCH_HALFLIFE_DAYS, patch.halflifeDays);
  }
  if (patch.historyInZeroState !== undefined) {
    await meta.set(META_KEYS.SEARCH_HISTORY_IN_ZERO_STATE, patch.historyInZeroState);
  }
}
