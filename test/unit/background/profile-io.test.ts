import { describe, it, expect, beforeEach } from 'vitest';
import { items } from '../../../src/storage/items.js';
import { snippets } from '../../../src/storage/snippets.js';
import { jobs } from '../../../src/storage/jobs.js';
import { encodeFp16 } from '../../../src/storage/vectors.js';
import { openDb } from '../../../src/storage/db.js';
import { SCHEMA_VERSION } from '../../../src/storage/db.js';
import { createLex } from '../../../src/query/lex.js';
import { setSharedLex } from '../../../src/indexer/handlers.js';
import { dumpProfile, loadProfile, encodeB64, decodeB64 } from '../../../src/background/profile-io.js';
import type { ProfileDump } from '../../../src/background/profile-io.js';

// ---------------------------------------------------------------------------
// Seed helpers
// ---------------------------------------------------------------------------

async function seedItem(id: string) {
  return items.upsert({
    id,
    url: `https://example.com/${id}`,
    title: `Title ${id}`,
    source: 'bookmark' as const,
    createdAt: 1_000_000,
    visitCount: 0,
  });
}

async function seedVector(hash: string, modelId = 'test-model') {
  const vec = new Float32Array([0.1, 0.2, 0.3]);
  const bytes = encodeFp16(vec);
  const db = await openDb();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction('vectors', 'readwrite');
    tx.objectStore('vectors').put({ hash, bytes, norm: 1, modelId, createdAt: Date.now() });
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

async function seedSnippet(hash: string, itemId: string, modelId = 'test-model') {
  await snippets.upsert({
    hash,
    itemId,
    canonicalUrl: `https://example.com/${itemId}`,
    text: 'snippet text',
    chunks: [{ index: 0, text: 'snippet text', vectorHash: 'vh-0' }],
    status: 'ok',
    modelId,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    bytes: 12,
  });
}

// Clear IDB stores between tests (fake-idb resets automatically each test
// via the setup file, so this is only needed mid-test to simulate replace).
async function clearStores() {
  const db = await openDb();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(['items', 'vectors', 'snippets', 'meta'], 'readwrite');
    for (const name of ['items', 'vectors', 'snippets', 'meta']) {
      tx.objectStore(name).clear();
    }
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

// ---------------------------------------------------------------------------
// b64 encoding helpers
// ---------------------------------------------------------------------------

describe('encodeB64 / decodeB64', () => {
  it('round-trips arbitrary bytes', () => {
    const original = new Uint8Array([0, 1, 127, 128, 255, 200, 42]);
    const b64 = encodeB64(original);
    const decoded = decodeB64(b64);
    expect(Array.from(decoded)).toEqual(Array.from(original));
  });

  it('handles empty array', () => {
    const b64 = encodeB64(new Uint8Array(0));
    expect(b64).toBe('');
    expect(Array.from(decodeB64(b64))).toEqual([]);
  });

  it('handles large array (> 32 KB chunk boundary)', () => {
    const large = new Uint8Array(70_000);
    for (let i = 0; i < large.length; i++) large[i] = i % 256;
    const b64 = encodeB64(large);
    const decoded = decodeB64(b64);
    expect(decoded.length).toBe(large.length);
    expect(decoded[0]).toBe(large[0]);
    expect(decoded[65_535]).toBe(large[65_535]);
    expect(decoded[69_999]).toBe(large[69_999]);
  });

  it('preserves FP16 bytes exactly', () => {
    const vec = new Float32Array([0.1, 0.5, -1.0, 3.14]);
    const fp16 = encodeFp16(vec);
    const b64 = encodeB64(fp16);
    const restored = decodeB64(b64);
    expect(Array.from(restored)).toEqual(Array.from(fp16));
  });
});

// ---------------------------------------------------------------------------
// dumpProfile
// ---------------------------------------------------------------------------

describe('dumpProfile', () => {
  beforeEach(() => {
    setSharedLex(createLex());
  });

  it('returns version 1 with correct schemaVersion', async () => {
    const dump = await dumpProfile();
    expect(dump.version).toBe(1);
    expect(dump.schemaVersion).toBe(SCHEMA_VERSION);
  });

  it('captures all seeded items', async () => {
    await seedItem('d1');
    await seedItem('d2');
    const dump = await dumpProfile();
    expect(dump.items.length).toBeGreaterThanOrEqual(2);
    const ids = dump.items.map((i) => i.id);
    expect(ids).toContain('d1');
    expect(ids).toContain('d2');
  });

  it('captures vectors with vectorB64 field', async () => {
    await seedVector('vh1');
    const dump = await dumpProfile();
    const v = dump.vectors.find((v) => v.hash === 'vh1');
    expect(v).toBeDefined();
    expect(typeof v!.vectorB64).toBe('string');
    expect(v!.vectorB64.length).toBeGreaterThan(0);
    expect(v!.norm).toBe(1);
  });

  it('captures all snippets', async () => {
    await seedItem('ds1');
    await seedSnippet('sh1', 'ds1');
    const dump = await dumpProfile();
    expect(dump.snippets.some((s) => s.hash === 'sh1')).toBe(true);
  });

  it('captures meta entries', async () => {
    const db = await openDb();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ key: 'testKey', value: 42 });
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    const dump = await dumpProfile();
    const entry = dump.meta.find((m) => m.key === 'testKey');
    expect(entry?.value).toBe(42);
  });

  it('sets createdAt to a recent timestamp', async () => {
    const before = Date.now();
    const dump = await dumpProfile();
    const after = Date.now();
    expect(dump.createdAt).toBeGreaterThanOrEqual(before);
    expect(dump.createdAt).toBeLessThanOrEqual(after);
  });
});

// ---------------------------------------------------------------------------
// loadProfile — validation
// ---------------------------------------------------------------------------

describe('loadProfile — version / schema validation', () => {
  beforeEach(() => {
    setSharedLex(createLex());
  });

  it('throws "unsupported version" for version !== 1', async () => {
    const dump = await dumpProfile();
    (dump as unknown as { version: number }).version = 2;
    await expect(loadProfile(dump)).rejects.toThrow('unsupported version');
  });

  it('throws "schema mismatch" when schemaVersion differs', async () => {
    const dump = await dumpProfile();
    dump.schemaVersion = 999;
    await expect(loadProfile(dump)).rejects.toThrow('schema mismatch');
  });
});

// ---------------------------------------------------------------------------
// loadProfile — round-trip (replace)
// ---------------------------------------------------------------------------

describe('loadProfile — round-trip replace', () => {
  beforeEach(() => {
    setSharedLex(createLex());
  });

  it('restores item count after clear', async () => {
    await seedItem('rt1');
    await seedItem('rt2');
    const dump = await dumpProfile();

    await clearStores();

    const result = await loadProfile(dump, { merge: false });
    expect(result.items).toBe(2);
  });

  it('restores vector count after clear', async () => {
    await seedVector('rvh1');
    await seedVector('rvh2');
    const dump = await dumpProfile();

    await clearStores();

    const result = await loadProfile(dump, { merge: false });
    expect(result.vectors).toBe(2);
  });

  it('vector bytes survive round-trip exactly', async () => {
    const vec = new Float32Array([0.25, 0.5, 0.75]);
    const fp16 = encodeFp16(vec);
    const db = await openDb();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction('vectors', 'readwrite');
      tx.objectStore('vectors').put({ hash: 'precise-vh', bytes: fp16, norm: 1, modelId: 'test', createdAt: 0 });
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });

    const dump = await dumpProfile();
    await clearStores();
    await loadProfile(dump, { merge: false });

    const restored = await new Promise<{ bytes: Uint8Array } | undefined>((res, rej) => {
      const tx = db.transaction('vectors', 'readonly');
      const req = tx.objectStore('vectors').get('precise-vh');
      req.onsuccess = () => res(req.result as { bytes: Uint8Array } | undefined);
      req.onerror = () => rej(req.error);
    });
    expect(restored).toBeDefined();
    expect(Array.from(restored!.bytes)).toEqual(Array.from(fp16));
  });

  it('restores snippet count after clear', async () => {
    await seedItem('rs1');
    await seedSnippet('rsh1', 'rs1');
    const dump = await dumpProfile();

    await clearStores();

    const result = await loadProfile(dump, { merge: false });
    expect(result.snippets).toBe(1);
  });

  it('clears existing data when merge=false', async () => {
    await seedItem('old-item');
    const dump = await dumpProfile();
    // Clear existing, seed different item, then replace-load original dump
    await clearStores();
    await seedItem('extra-item');

    await loadProfile(dump, { merge: false });

    const allItems = await items.query({});
    const ids = allItems.map((i) => i.id);
    expect(ids).toContain('old-item');
    // extra-item was cleared before import
    expect(ids).not.toContain('extra-item');
  });

  it('rebuilds lex after load (items become searchable)', async () => {
    const lex = createLex();
    setSharedLex(lex);
    await seedItem('lex-rt');
    const dump = await dumpProfile();
    await clearStores();
    lex.clear();

    await loadProfile(dump, { merge: false });

    const hits = lex.search('Title', 10);
    expect(hits.map((h) => h.id)).toContain('lex-rt');
  });
});

// ---------------------------------------------------------------------------
// loadProfile — merge mode
// ---------------------------------------------------------------------------

describe('loadProfile — merge mode', () => {
  beforeEach(() => {
    setSharedLex(createLex());
  });

  it('skips existing items in merge mode', async () => {
    await seedItem('m1');
    const dump = await dumpProfile();
    // m1 already exists; should be skipped
    const result = await loadProfile(dump, { merge: true });
    expect(result.skipped).toBeGreaterThanOrEqual(1);
    expect(result.items).toBe(0); // nothing new added
  });

  it('adds new items while preserving existing ones in merge mode', async () => {
    await seedItem('existing');
    const dump = await dumpProfile(); // dump has 'existing'

    // Add more items after dump
    await seedItem('new-item');

    const result = await loadProfile(dump, { merge: true });
    // 'existing' is already present → skipped; no new items from dump
    expect(result.skipped).toBeGreaterThanOrEqual(1);
    // 'new-item' added after dump is still there
    const allItems = await items.query({});
    expect(allItems.map((i) => i.id)).toContain('new-item');
    expect(allItems.map((i) => i.id)).toContain('existing');
    void result; // reference to suppress unused warning
  });
});

// ---------------------------------------------------------------------------
// loadProfile — model mismatch
// ---------------------------------------------------------------------------

describe('loadProfile — model mismatch', () => {
  beforeEach(() => {
    setSharedLex(createLex());
  });

  it('marks snippets as stale when modelId differs', async () => {
    await seedItem('mm1');
    await seedSnippet('mmsh1', 'mm1', 'test-model');
    const dump = await dumpProfile();

    // Override dump modelId to simulate a different model
    (dump as { modelId: string }).modelId = 'old-different-model';

    await clearStores();
    await loadProfile(dump, { merge: false });

    const all = await snippets.getAll();
    expect(all.every((s) => s.status === 'stale')).toBe(true);
  });

  it('enqueues reembed jobs per snippet chunk on model mismatch', async () => {
    await seedItem('jm1');
    // snippet with 2 chunks
    await snippets.upsert({
      hash: 'jmsh1',
      itemId: 'jm1',
      canonicalUrl: 'https://example.com/jm1',
      text: 'text',
      chunks: [
        { index: 0, text: 'chunk 0', vectorHash: 'jmvh0' },
        { index: 1, text: 'chunk 1', vectorHash: 'jmvh1' },
      ],
      status: 'ok',
      modelId: 'test-model',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      bytes: 4,
    });

    const dump = await dumpProfile();
    (dump as { modelId: string }).modelId = 'old-different-model';

    await clearStores();
    const result = await loadProfile(dump, { merge: false });

    // 2 chunks → 2 reembed jobs
    expect(result.reembedEnqueued).toBe(2);

    const pendingJobs = await jobs.pending();
    const reembedJobs = pendingJobs.filter((j) => j.type === 'reembed');
    expect(reembedJobs.length).toBeGreaterThanOrEqual(2);
  });

  it('does NOT mark stale or enqueue jobs when modelId matches', async () => {
    await seedItem('nm1');
    await seedSnippet('nmsh1', 'nm1');
    const dump = await dumpProfile();
    // Same modelId as current (CONFIG.MODEL_ID = 'unset' in test env)
    // No mismatch

    await clearStores();
    const result = await loadProfile(dump, { merge: false });

    expect(result.reembedEnqueued).toBe(0);
    const all = await snippets.getAll();
    expect(all.every((s) => s.status === 'ok')).toBe(true);
  });

  it('does NOT trigger mismatch when dump.modelId is "unknown"', async () => {
    await seedItem('unk1');
    await seedSnippet('unksh1', 'unk1');
    const dump = await dumpProfile();
    (dump as { modelId: string }).modelId = 'unknown';

    await clearStores();
    const result = await loadProfile(dump, { merge: false });

    expect(result.reembedEnqueued).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Full round-trip: dump → replace-load → same counts
// ---------------------------------------------------------------------------

describe('profile-io — full round-trip counts', () => {
  beforeEach(() => {
    setSharedLex(createLex());
  });

  it('dump then replace-load reproduces exact counts', async () => {
    await seedItem('frt1');
    await seedItem('frt2');
    await seedItem('frt3');
    await seedVector('fvh1');
    await seedVector('fvh2');
    await seedItem('frt4');
    await seedSnippet('fsh1', 'frt1');
    await seedSnippet('fsh2', 'frt2');

    const dump = await dumpProfile();

    const expectedItems = dump.items.length;
    const expectedVectors = dump.vectors.length;
    const expectedSnippets = dump.snippets.length;

    await clearStores();

    const result = await loadProfile(dump, { merge: false });

    expect(result.items).toBe(expectedItems);
    expect(result.vectors).toBe(expectedVectors);
    expect(result.snippets).toBe(expectedSnippets);
    expect(result.skipped).toBe(0);
    expect(result.reembedEnqueued).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// ProfileDump type — meta survives round-trip
// ---------------------------------------------------------------------------

describe('profile-io — meta round-trip', () => {
  beforeEach(() => {
    setSharedLex(createLex());
  });

  it('restores meta key-value pairs', async () => {
    const db = await openDb();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ key: 'myKey', value: 'myValue' });
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });

    const dump = await dumpProfile();
    await clearStores();
    await loadProfile(dump, { merge: false });

    const restored = await new Promise<{ key: string; value: unknown } | undefined>((res, rej) => {
      const tx = db.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').get('myKey');
      req.onsuccess = () => res(req.result as { key: string; value: unknown } | undefined);
      req.onerror = () => rej(req.error);
    });
    expect(restored?.value).toBe('myValue');
  });
});

// Ensure ProfileDump can be used as a type (compile check)
const _typeCheck: ProfileDump = {
  version: 1,
  schemaVersion: 1,
  modelId: 'test',
  createdAt: 0,
  items: [],
  vectors: [],
  snippets: [],
  meta: [],
};
void _typeCheck;
