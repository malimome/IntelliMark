import { describe, it, expect } from 'vitest';

describe('fake-indexeddb harness', () => {
  it('opens a db, puts and gets a row', async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('harness-test', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ hello: 'world' }, 'k');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const value = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get('k');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    expect(value).toEqual({ hello: 'world' });
    db.close();
  });
});
