export const DB_NAME = 'intellimark';
export const SCHEMA_VERSION = 2;

export type OpenDbOptions = {
  onUpgrade?: (db: IDBDatabase, oldVersion: number, newVersion: number) => void;
};

export function openDb(opts: OpenDbOptions = {}): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, SCHEMA_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion ?? 0;
      const newVersion = event.newVersion ?? SCHEMA_VERSION;
      if (oldVersion < 1) createV1Schema(db);
      if (oldVersion < 2) upgradeToV2(db, req.transaction!);
      opts.onUpgrade?.(db, oldVersion, newVersion);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('openDb blocked'));
  });
}

function createV1Schema(db: IDBDatabase): void {
  const items = db.createObjectStore('items', { keyPath: 'id' });
  items.createIndex('by-source', 'source');
  items.createIndex('by-canonicalUrl', 'canonicalUrl', { unique: false });
  items.createIndex('by-lastVisitAt', 'lastVisitAt');
  items.createIndex('by-domain', 'domain');
  items.createIndex('by-folderPath', 'folderPath');

  db.createObjectStore('vectors', { keyPath: 'hash' });
  db.createObjectStore('snippets', { keyPath: 'hash' });

  const jobs = db.createObjectStore('jobs', { keyPath: 'id' });
  jobs.createIndex('by-status', 'status');
  jobs.createIndex('by-nextRunAt', 'nextRunAt');

  db.createObjectStore('lex', { keyPath: 'key' });
  db.createObjectStore('meta', { keyPath: 'key' });
}

function upgradeToV2(db: IDBDatabase, tx: IDBTransaction): void {
  const snippets = tx.objectStore('snippets');
  if (!snippets.indexNames.contains('by-itemId')) snippets.createIndex('by-itemId', 'itemId');
  if (!snippets.indexNames.contains('by-canonicalUrl')) snippets.createIndex('by-canonicalUrl', 'canonicalUrl');
}
