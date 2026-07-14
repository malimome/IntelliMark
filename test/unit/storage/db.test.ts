import { describe, it, expect } from 'vitest';
import { openDb, DB_NAME, SCHEMA_VERSION } from '../../../src/storage/db.js';

describe('openDb', () => {
  it('creates all six stores on first open', async () => {
    const db = await openDb();
    expect(db.name).toBe(DB_NAME);
    expect(db.version).toBe(SCHEMA_VERSION);
    expect([...db.objectStoreNames].sort()).toEqual(
      ['items', 'jobs', 'lex', 'meta', 'snippets', 'vectors'],
    );
    db.close();
  });

  it('does not run upgrade on second open', async () => {
    const first = await openDb();
    first.close();
    let upgraded = false;
    const second = await openDb({ onUpgrade: () => { upgraded = true; } });
    expect(upgraded).toBe(false);
    second.close();
  });

  it('creates the required item indexes', async () => {
    const db = await openDb();
    const tx = db.transaction('items', 'readonly');
    const store = tx.objectStore('items');
    expect([...store.indexNames].sort()).toEqual(
      ['by-canonicalUrl', 'by-domain', 'by-folderPath', 'by-lastVisitAt', 'by-source'],
    );
    db.close();
  });

  it('schema v2: snippets store has by-itemId and by-canonicalUrl indices', async () => {
    expect(SCHEMA_VERSION).toBe(2);
    const db = await openDb();
    const tx = db.transaction('snippets', 'readonly');
    const store = tx.objectStore('snippets');
    expect([...store.indexNames].sort()).toEqual(['by-canonicalUrl', 'by-itemId']);
    db.close();
  });
});
