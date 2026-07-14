import { openDb } from './db.js';

type LexRow = { key: string; value: Uint8Array };

export async function loadLex(): Promise<Uint8Array | undefined> {
  const db = await openDb();
  return new Promise<Uint8Array | undefined>((resolve, reject) => {
    const tx = db.transaction('lex', 'readonly');
    const req = tx.objectStore('lex').get('main');
    req.onsuccess = () => {
      const row = req.result as LexRow | undefined;
      resolve(row?.value);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveLex(bytes: Uint8Array): Promise<void> {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('lex', 'readwrite');
    tx.objectStore('lex').put({ key: 'main', value: bytes });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
