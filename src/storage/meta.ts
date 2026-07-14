import { openDb } from './db.js';

export const META_KEYS = {
  SCHEMA_VERSION: 'schemaVersion',
  INSTALL_ID: 'installId',
  LAST_BULK_PASS_AT: 'lastBulkPassAt',
  MIGRATION_PENDING: 'migrationPending',
  SOURCE_ENABLED_BOOKMARK: 'source-enabled.bookmark',
  SOURCE_ENABLED_HISTORY: 'source-enabled.history',
  SOURCE_ENABLED_TAB: 'source-enabled.tab',
  STORAGE_BUDGET_BYTES: 'storageBudgetBytes',
  SEARCH_SCORE_FLOOR: 'search.scoreFloor',
  SEARCH_HALFLIFE_DAYS: 'search.halflifeDays',
  SEARCH_HISTORY_IN_ZERO_STATE: 'search.historyInZeroState',
} as const;

async function get<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction('meta', 'readonly');
    const req = tx.objectStore('meta').get(key);
    req.onsuccess = () => {
      const row = req.result as { key: string; value: T } | undefined;
      resolve(row?.value);
    };
    req.onerror = () => reject(req.error);
  });
}

async function set<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function del(key: string): Promise<void> {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export const meta = { get, set, delete: del };
