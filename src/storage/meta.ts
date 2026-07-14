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
  // T5: snippet capture flags (consumers wired in T6/T8)
  SNIPPET_ENABLED: 'snippet_enabled',
  SNIPPET_OPPORTUNISTIC_ENABLED: 'snippet_opportunistic_enabled',
  // T7: bulk-crawl resume state (consumers wired in T7)
  CRAWL_CURSOR: 'crawl_cursor',
  CRAWL_PROGRESS: 'crawl_progress',
  // T11: sidebar (consumers wired in T11)
  SIDEBAR_ENABLED: 'sidebar_enabled',
  SIDEBAR_CONTEXT_URL: 'sidebar_context_url',
  // T1: feature flags (consumers wired in T2-T11)
  REMOTE_MODEL_ENABLED: 'feature_remote_model',
  RERANK_ENABLED: 'feature_rerank',
  AUTOTAG_ENABLED: 'feature_autotag',
  TAB_DEDUP_ENABLED: 'feature_tab_dedup',
  // T4: non-secret remote config (provider, baseUrl, embedModel, chatModel)
  REMOTE_CONFIG: 'remote_config',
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
