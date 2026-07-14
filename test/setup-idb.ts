// Registers a fresh in-memory IndexedDB implementation for every test file.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach } from 'vitest';

export function resetIdb(): void {
  // Replace the global factory so every test starts with an empty universe.
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
}

afterEach(() => {
  resetIdb();
});
