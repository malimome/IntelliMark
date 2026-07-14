# IntelliMark v2 — Phase 1: Storage layer + indexing pipeline (titles only) (Detailed)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bookmarks, open tabs, and history titles get indexed continuously into IndexedDB, survive service-worker restarts, and are queryable directly. No UI beyond a debug dump in the popup. This phase builds the storage stores, canonicalization, single-writer indexer worker loop (with lease pattern), event-listener producers, one-shot bulk pass on install, nightly LRU sweep, and a deterministic local embedding worker.

**Architecture:** TypeScript source tree extending the Phase 0 skeleton. `src/storage/` holds the six IndexedDB stores (`items`, `vectors`, `snippets`, `jobs`, `lex`, `meta`) plus canonicalization and budget helpers. `src/indexer/` owns the single-writer worker loop, event producers, bulk pass, and nightly alarm. `src/models/` gains a main-thread facade, a Web Worker that hosts a quantized MiniLM (dynamic-imported), and a router that Phase 4 will extend. `src/background/index.ts` wires the producers, alarms, and loop on module load. `src/ui/popup/main.ts` gains a debug dump listing per-source counts plus the first five titles.

**Tech Stack:** TypeScript 5.x, esbuild 0.28.x, pnpm 9.x, vitest 2.x, ESLint 10.x, webextension-polyfill 0.12.x, fake-indexeddb 6.x (dev), `@xenova/transformers` (dynamic-imported inside the model worker only).

## Scope reminder — READ THIS FIRST

**Phase 1 is TITLES ONLY.** Implementers MUST NOT build any of the following in this phase — they arrive in Phase 3 and later, and building them here is out of scope:

- **NO snippet capture.** `snippets.ts` is a skeleton that throws `NotImplemented('Phase 3')`. No `<all_urls>` request, no content-script injection, no fetch fallback.
- **NO Readability content script.** `@mozilla/readability` is not installed in this phase.
- **NO bulk crawl fetcher.** Titles come only from the WebExtension APIs (`bookmarks.getTree`, `history.search`, `tabs.query`) — never from an HTTP fetch.
- **NO `autotag` job handler.** Its slot in the dispatch table throws `NotImplemented('Phase 3+')`.
- **NO `reembed` job handler.** Ditto.
- **NO remote model.** `src/models/router.ts` unconditionally calls the local worker; there is no HTTP path.
- **NO opportunistic snippet capture.** The `snippet-opportunistic` job type is defined in shared types (so the queue tolerates it) but its handler throws `NotImplemented('Phase 3+')`.
- **NO query engine, NO hybrid ranking, NO MiniSearch.** Those are Phase 2. Debug RPC just returns raw rows.

If a task's steps push you toward any of the above, stop and re-read this scope block.

## Global Constraints

(Copied verbatim from the parent plan `2026-07-13-intellimark-v2.md`. Every task honors these.)

- **TypeScript everywhere.** ESLint rule enforcing no direct `chrome.*`/`browser.*`/`webextension-polyfill` imports outside `src/platform/`.
- **All ML runs in `src/models/worker.ts`.** Other modules use `src/models/local.ts` (main-thread facade). Model never runs on the background thread.
- **All IndexedDB writes flow through the single-writer indexer worker loop** with the lease pattern (30 s lease, 10 s renewal).
- **`src/shared/config.ts` is the single source of truth for tunables** (scoring weights, budgets, throttles, timeouts).
- **Storage budget:** default 50 MB, user-adjustable 10–500 MB. Per-vector budget ~1 KB (fp16 + norm + overhead), snippet cap 2 KB representative + up to 8 KB full text. Never assume int8-output quantization.
- **URL canonicalization** on every ingest and every query result: lowercase host, drop fragment, drop trailing slash, strip `utm_*`, `fbclid`, `gclid`, `mc_eid`, `ref`, `ref_src`, `igshid`.
- **Baseline permissions:** `bookmarks`, `tabs`, `history`, `storage`, `alarms`, `omnibox`, `scripting`. **No host permissions at install.** `<all_urls>` is optional, requested only when the user enables snippet capture. "Delete all data" also calls `permissions.remove(['<all_urls>'])`.
- **Remote model is never used for indexing.** Only for query embedding, opt-in re-rank, and (optional) autotag.
- **Zero telemetry, by policy.** Local ring-buffer logger (500 events), flushed to IDB `meta` on threshold and `beforeunload`. Debug page "Download logs" emits scrubbed JSON (no URLs, no queries).
- **Hot query path budget < 100 ms; cold path 200–500 ms.** Enforce via performance marks; regressions visible in the about page.
- **Eval harness gates CI.** Regression > 5% in recall@5 fails the build; baseline updates require an explicit commit.
- **Hard rule: minor releases MUST NOT change IDB schema or embedding model.** Only major releases do, paired with mixed-model tolerance.
- **Bundle budgets (gz):** popup < 50 KB, options < 60 KB, background < 100 KB. Model assets lazy-loaded from `assets/`, not counted.
- **Manual store promotion.** CI produces signed artifacts; maintainer uploads. No store credentials in CI.
- **Default keyboard shortcut: unset.** First-run wizard prompts the user to bind one. Never claim `Alt+Space`, `Ctrl+Shift+K`, `Ctrl+Shift+L`, or `Cmd+Space`.
- **Pinned toolchain:** `.nvmrc` + `packageManager: pnpm@x` in `package.json`.
- **Commit trailer** on every commit: `Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>`.

---

## Task 1: Test harness for IndexedDB

**Files:**
- Create: `test/setup-idb.ts`, `test/unit/storage/harness.test.ts`
- Modify: `package.json` (add `fake-indexeddb` devDep), `vitest.config.ts` (add setup file), `test/setup.ts` (import IDB setup)

**Interfaces:**
- Consumes: existing vitest setup from Phase 0.
- Produces: `fake-indexeddb/auto` installed globally in the test env; `resetIdb()` helper for per-test isolation.
- Depends on: nothing (foundational).

- [ ] **Step 1: Add dev dependency**

  ```bash
  pnpm add -D fake-indexeddb@^6.0.0
  ```

- [ ] **Step 2: Create `test/setup-idb.ts`**

  ```ts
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
  ```

- [ ] **Step 3: Wire into existing `test/setup.ts`**

  Prepend one line:

  ```ts
  import './setup-idb.js';
  ```

- [ ] **Step 4: Update `vitest.config.ts`** to include the setup

  Ensure `test.setupFiles` array includes `./test/setup.ts` (it likely already does — verify).

- [ ] **Step 5: Write failing round-trip test at `test/unit/storage/harness.test.ts`**

  ```ts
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
  ```

- [ ] **Step 6: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 7: Commit**

  ```
  test(storage): add fake-indexeddb harness with round-trip smoke test

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 2: `src/storage/db.ts` — schema v1 open

**Files:**
- Create: `src/storage/db.ts`, `test/unit/storage/db.test.ts`

**Interfaces:**
- Consumes: Task 1 (fake-indexeddb).
- Produces: `openDb(): Promise<IDBDatabase>`, `SCHEMA_VERSION = 1`, `DB_NAME = 'intellimark'`.
- Depends on: Task 1.

- [ ] **Step 1: Failing test at `test/unit/storage/db.test.ts`**

  ```ts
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
  });
  ```

- [ ] **Step 2: Implement `src/storage/db.ts`**

  ```ts
  export const DB_NAME = 'intellimark';
  export const SCHEMA_VERSION = 1;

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

    db.createObjectStore('lex', { keyPath: 'id' });
    db.createObjectStore('meta', { keyPath: 'key' });
  }
  ```

- [ ] **Step 3: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 4: Commit**

  ```
  feat(storage): open IndexedDB schema v1 with six stores and item indexes

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 3: `src/indexer/canonicalize.ts`

**Files:**
- Create: `src/indexer/canonicalize.ts`, `test/unit/indexer/canonicalize.test.ts`

**Interfaces:**
- Consumes: nothing (pure function).
- Produces: `canonicalize(url: string): { canonicalUrl: string; domain: string }`, `STRIPPED_PARAMS` constant, `NotCanonicalizableError`.
- Depends on: nothing.

- [ ] **Step 1: Failing test cases at `test/unit/indexer/canonicalize.test.ts`**

  ```ts
  import { describe, it, expect } from 'vitest';
  import { canonicalize } from '../../../src/indexer/canonicalize.js';

  describe('canonicalize', () => {
    it('lowercases the host', () => {
      expect(canonicalize('https://Example.COM/Path').canonicalUrl).toBe('https://example.com/Path');
    });

    it('drops the fragment', () => {
      expect(canonicalize('https://example.com/a#section').canonicalUrl).toBe('https://example.com/a');
    });

    it('drops a trailing slash from path', () => {
      expect(canonicalize('https://example.com/a/').canonicalUrl).toBe('https://example.com/a');
    });

    it('keeps root slash', () => {
      expect(canonicalize('https://example.com/').canonicalUrl).toBe('https://example.com/');
    });

    it('strips tracking params', () => {
      const input = 'https://example.com/x?utm_source=a&utm_medium=b&fbclid=c&gclid=d&mc_eid=e&ref=f&ref_src=g&igshid=h&keep=1';
      expect(canonicalize(input).canonicalUrl).toBe('https://example.com/x?keep=1');
    });

    it('strips all params when only tracking present', () => {
      expect(canonicalize('https://example.com/x?utm_source=a').canonicalUrl).toBe('https://example.com/x');
    });

    it('preserves punycode/IDN host as-is', () => {
      const out = canonicalize('https://xn--e1afmkfd.xn--p1ai/');
      expect(out.domain).toBe('xn--e1afmkfd.xn--p1ai');
    });

    it('returns domain (host without www)', () => {
      expect(canonicalize('https://www.example.com/a').domain).toBe('example.com');
      expect(canonicalize('https://example.com/a').domain).toBe('example.com');
      expect(canonicalize('https://sub.example.com/a').domain).toBe('sub.example.com');
    });

    it('preserves query key order for non-stripped params', () => {
      expect(canonicalize('https://example.com/?b=2&a=1').canonicalUrl).toBe('https://example.com/?b=2&a=1');
    });
  });
  ```

- [ ] **Step 2: Implement `src/indexer/canonicalize.ts`**

  ```ts
  export const STRIPPED_PARAM_PREFIXES = ['utm_'] as const;
  export const STRIPPED_PARAMS = new Set([
    'fbclid', 'gclid', 'mc_eid', 'ref', 'ref_src', 'igshid',
  ]);

  export class NotCanonicalizableError extends Error {
    constructor(url: string, cause?: unknown) {
      super(`cannot canonicalize: ${url}`);
      this.name = 'NotCanonicalizableError';
      if (cause) (this as { cause?: unknown }).cause = cause;
    }
  }

  export function canonicalize(url: string): { canonicalUrl: string; domain: string } {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch (err) {
      throw new NotCanonicalizableError(url, err);
    }
    parsed.hash = '';
    parsed.hostname = parsed.hostname.toLowerCase();

    for (const key of [...parsed.searchParams.keys()]) {
      const lower = key.toLowerCase();
      if (STRIPPED_PARAMS.has(lower)) parsed.searchParams.delete(key);
      else if (STRIPPED_PARAM_PREFIXES.some((p) => lower.startsWith(p))) parsed.searchParams.delete(key);
    }

    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.replace(/\/+$/, '');
    }

    let canonicalUrl = parsed.toString();
    if (parsed.search === '' && canonicalUrl.endsWith('?')) canonicalUrl = canonicalUrl.slice(0, -1);

    const domain = parsed.hostname.startsWith('www.')
      ? parsed.hostname.slice(4)
      : parsed.hostname;

    return { canonicalUrl, domain };
  }
  ```

- [ ] **Step 3: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 4: Commit**

  ```
  feat(indexer): canonicalize URLs per Global Constraints (lowercase host, strip fragment/tracking)

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 4: `src/storage/meta.ts` — key-value over the `meta` store

**Files:**
- Create: `src/storage/meta.ts`, `test/unit/storage/meta.test.ts`

**Interfaces:**
- Consumes: `openDb()` from Task 2.
- Produces: `meta.get<T>(key)`, `meta.set<T>(key, value)`, `META_KEYS = { SCHEMA_VERSION, INSTALL_ID, LAST_BULK_PASS_AT }`.
- Depends on: Task 2.

- [ ] **Step 1: Failing test at `test/unit/storage/meta.test.ts`**

  ```ts
  import { describe, it, expect } from 'vitest';
  import { meta, META_KEYS } from '../../../src/storage/meta.js';

  describe('meta kv', () => {
    it('returns undefined for missing key', async () => {
      expect(await meta.get('nope')).toBeUndefined();
    });

    it('round-trips a value', async () => {
      await meta.set(META_KEYS.INSTALL_ID, 'abc123');
      expect(await meta.get<string>(META_KEYS.INSTALL_ID)).toBe('abc123');
    });

    it('overwrites existing key', async () => {
      await meta.set('k', 1);
      await meta.set('k', 2);
      expect(await meta.get<number>('k')).toBe(2);
    });
  });
  ```

- [ ] **Step 2: Implement `src/storage/meta.ts`**

  ```ts
  import { openDb } from './db.js';

  export const META_KEYS = {
    SCHEMA_VERSION: 'schemaVersion',
    INSTALL_ID: 'installId',
    LAST_BULK_PASS_AT: 'lastBulkPassAt',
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

  export const meta = { get, set };
  ```

- [ ] **Step 3: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 4: Commit**

  ```
  feat(storage): meta store kv helpers with typed key constants

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 5: `src/storage/vectors.ts` — fp16 codec + dedup

**Files:**
- Create: `src/storage/vectors.ts`, `test/unit/storage/vectors.test.ts`

**Interfaces:**
- Consumes: `openDb()` from Task 2.
- Produces: `encodeFp16(vec: Float32Array): Uint8Array`, `decodeFp16(bytes: Uint8Array): Float32Array`, `vectors.getOrPut(hash, vec, norm, modelId)`, `vectors.get(hash)`, `vectors.delete(hash)`, `vectors.listHashes()`.
- Depends on: Task 2.

- [ ] **Step 1: Failing test at `test/unit/storage/vectors.test.ts`**

  ```ts
  import { describe, it, expect } from 'vitest';
  import { encodeFp16, decodeFp16, vectors } from '../../../src/storage/vectors.js';

  describe('fp16 codec', () => {
    it('round-trips within fp16 tolerance', () => {
      const src = new Float32Array([0, 1, -1, 0.5, -0.25, 1e-3, 1000]);
      const back = decodeFp16(encodeFp16(src));
      expect(back.length).toBe(src.length);
      for (let i = 0; i < src.length; i++) {
        expect(Math.abs(back[i] - src[i])).toBeLessThan(Math.max(1e-3, Math.abs(src[i]) * 1e-2));
      }
    });
  });

  describe('vectors.getOrPut', () => {
    it('writes on first call, reuses on second', async () => {
      const vec = new Float32Array([0.1, 0.2, 0.3]);
      const first = await vectors.getOrPut('h1', vec, 0.37, 'test-model');
      const second = await vectors.getOrPut('h1', vec, 0.37, 'test-model');
      expect(first.hash).toBe('h1');
      expect(second.hash).toBe('h1');
      expect(second.reused).toBe(true);
      const row = await vectors.get('h1');
      expect(row?.modelId).toBe('test-model');
    });
  });
  ```

- [ ] **Step 2: Implement `src/storage/vectors.ts`**

  ```ts
  import { openDb } from './db.js';

  export type VectorRow = {
    hash: string;
    bytes: Uint8Array;
    norm: number;
    modelId: string;
    createdAt: number;
  };

  export function encodeFp16(vec: Float32Array): Uint8Array {
    const out = new Uint8Array(vec.length * 2);
    const view = new DataView(out.buffer);
    for (let i = 0; i < vec.length; i++) view.setUint16(i * 2, floatToHalf(vec[i]), true);
    return out;
  }

  export function decodeFp16(bytes: Uint8Array): Float32Array {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Float32Array(bytes.byteLength / 2);
    for (let i = 0; i < out.length; i++) out[i] = halfToFloat(view.getUint16(i * 2, true));
    return out;
  }

  // Minimal IEEE-754 half conversion (round-to-nearest-even).
  function floatToHalf(v: number): number {
    const f = new Float32Array(1); f[0] = v;
    const u = new Uint32Array(f.buffer)[0];
    const sign = (u >>> 16) & 0x8000;
    let exp = ((u >>> 23) & 0xff) - 127 + 15;
    let mant = u & 0x7fffff;
    if (exp <= 0) {
      if (exp < -10) return sign;
      mant = (mant | 0x800000) >> (1 - exp);
      return sign | (mant + 0x1000) >> 13;
    } else if (exp >= 31) {
      return sign | 0x7c00 | (mant ? 0x200 : 0);
    }
    return sign | (exp << 10) | ((mant + 0x1000) >> 13);
  }

  function halfToFloat(h: number): number {
    const sign = (h & 0x8000) << 16;
    const exp = (h & 0x7c00) >> 10;
    const mant = h & 0x03ff;
    let bits: number;
    if (exp === 0) bits = mant ? sign | (((mant << 13) + (127 - 15 - 10) * 0x800000)) : sign;
    else if (exp === 31) bits = sign | 0x7f800000 | (mant << 13);
    else bits = sign | ((exp + 127 - 15) << 23) | (mant << 13);
    const u = new Uint32Array([bits]);
    return new Float32Array(u.buffer)[0];
  }

  async function get(hash: string): Promise<VectorRow | undefined> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('vectors', 'readonly');
      const req = tx.objectStore('vectors').get(hash);
      req.onsuccess = () => resolve(req.result as VectorRow | undefined);
      req.onerror = () => reject(req.error);
    });
  }

  async function getOrPut(
    hash: string,
    vec: Float32Array,
    norm: number,
    modelId: string,
  ): Promise<{ hash: string; reused: boolean }> {
    const existing = await get(hash);
    if (existing) return { hash, reused: true };
    const bytes = encodeFp16(vec);
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('vectors', 'readwrite');
      tx.objectStore('vectors').put({ hash, bytes, norm, modelId, createdAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return { hash, reused: false };
  }

  async function del(hash: string): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('vectors', 'readwrite');
      tx.objectStore('vectors').delete(hash);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function listHashes(): Promise<string[]> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('vectors', 'readonly');
      const req = tx.objectStore('vectors').getAllKeys();
      req.onsuccess = () => resolve(req.result as string[]);
      req.onerror = () => reject(req.error);
    });
  }

  export const vectors = { get, getOrPut, delete: del, listHashes };
  ```

- [ ] **Step 3: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 4: Commit**

  ```
  feat(storage): fp16 vector codec and deduplicated getOrPut

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 6: `src/storage/items.ts`

**Files:**
- Create: `src/storage/items.ts`, `src/shared/item-types.ts`, `test/unit/storage/items.test.ts`

**Interfaces:**
- Consumes: `openDb()` (Task 2), `canonicalize()` (Task 3).
- Produces: `items.upsert(input)`, `items.getById(id)`, `items.getByCanonicalUrl(url)`, `items.query(filter)`, `items.delete(id)`, `items.count(source?)`. Type `Item`.
- Depends on: Tasks 2, 3.

- [ ] **Step 1: Failing test at `test/unit/storage/items.test.ts`**

  ```ts
  import { describe, it, expect } from 'vitest';
  import { items } from '../../../src/storage/items.js';

  const base = {
    id: 'i1',
    source: 'bookmark' as const,
    url: 'https://Example.COM/Foo?utm_source=x',
    title: 'Foo',
    createdAt: 1000,
    lastVisitAt: 2000,
    visitCount: 1,
  };

  describe('items store', () => {
    it('upserts and recomputes canonicalUrl + domain', async () => {
      await items.upsert(base);
      const got = await items.getById('i1');
      expect(got?.canonicalUrl).toBe('https://example.com/Foo');
      expect(got?.domain).toBe('example.com');
    });

    it('getByCanonicalUrl returns the item', async () => {
      await items.upsert(base);
      const got = await items.getByCanonicalUrl('https://example.com/Foo');
      expect(got?.id).toBe('i1');
    });

    it('query by source', async () => {
      await items.upsert(base);
      await items.upsert({ ...base, id: 'i2', source: 'history', url: 'https://a.com/' });
      const rows = await items.query({ source: 'bookmark' });
      expect(rows.map((r) => r.id)).toEqual(['i1']);
    });

    it('query with prefix on title', async () => {
      await items.upsert(base);
      await items.upsert({ ...base, id: 'i2', title: 'Bar', url: 'https://a.com/' });
      const rows = await items.query({ prefix: 'Fo' });
      expect(rows.map((r) => r.id)).toEqual(['i1']);
    });

    it('query respects limit', async () => {
      for (let i = 0; i < 5; i++) {
        await items.upsert({ ...base, id: `x${i}`, url: `https://a.com/${i}` });
      }
      const rows = await items.query({ limit: 2 });
      expect(rows.length).toBe(2);
    });

    it('delete removes the row', async () => {
      await items.upsert(base);
      await items.delete('i1');
      expect(await items.getById('i1')).toBeUndefined();
    });

    it('count per source', async () => {
      await items.upsert(base);
      await items.upsert({ ...base, id: 'i2', source: 'history', url: 'https://a.com/' });
      expect(await items.count('bookmark')).toBe(1);
      expect(await items.count('history')).toBe(1);
      expect(await items.count()).toBe(2);
    });
  });
  ```

- [ ] **Step 2: Create shared item types at `src/shared/item-types.ts`**

  ```ts
  export type Source = 'bookmark' | 'history' | 'tab';

  export type Item = {
    id: string;
    source: Source;
    url: string;
    canonicalUrl: string;
    domain: string;
    title: string;
    folderPath?: string[];
    tags?: string[];
    createdAt: number;
    lastVisitAt?: number;
    visitCount: number;
    vectorHash?: string;
    snippetHash?: string;
    byteSize?: number;
  };

  export type ItemInput = Omit<Item, 'canonicalUrl' | 'domain'>;

  export type ItemQuery = {
    source?: Source;
    folderPath?: string;
    domain?: string;
    timeRange?: { from: number; to: number };
    prefix?: string;
    limit?: number;
  };
  ```

- [ ] **Step 3: Implement `src/storage/items.ts`**

  ```ts
  import { openDb } from './db.js';
  import { canonicalize } from '../indexer/canonicalize.js';
  import type { Item, ItemInput, ItemQuery, Source } from '../shared/item-types.js';

  async function upsert(input: ItemInput): Promise<Item> {
    const { canonicalUrl, domain } = canonicalize(input.url);
    const row: Item = { ...input, canonicalUrl, domain };
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('items', 'readwrite');
      tx.objectStore('items').put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return row;
  }

  async function getById(id: string): Promise<Item | undefined> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('items', 'readonly');
      const req = tx.objectStore('items').get(id);
      req.onsuccess = () => resolve(req.result as Item | undefined);
      req.onerror = () => reject(req.error);
    });
  }

  async function getByCanonicalUrl(canonicalUrl: string): Promise<Item | undefined> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('items', 'readonly');
      const req = tx.objectStore('items').index('by-canonicalUrl').get(canonicalUrl);
      req.onsuccess = () => resolve(req.result as Item | undefined);
      req.onerror = () => reject(req.error);
    });
  }

  async function query(filter: ItemQuery = {}): Promise<Item[]> {
    const db = await openDb();
    const rows = await new Promise<Item[]>((resolve, reject) => {
      const tx = db.transaction('items', 'readonly');
      const store = tx.objectStore('items');
      const source: IDBRequest<Item[]> = filter.source
        ? store.index('by-source').getAll(filter.source)
        : store.getAll();
      source.onsuccess = () => resolve(source.result as Item[]);
      source.onerror = () => reject(source.error);
    });

    let out = rows;
    if (filter.folderPath) out = out.filter((r) => (r.folderPath ?? []).includes(filter.folderPath!));
    if (filter.domain) out = out.filter((r) => r.domain === filter.domain);
    if (filter.timeRange) {
      const { from, to } = filter.timeRange;
      out = out.filter((r) => (r.lastVisitAt ?? r.createdAt) >= from && (r.lastVisitAt ?? r.createdAt) <= to);
    }
    if (filter.prefix) {
      const p = filter.prefix.toLowerCase();
      out = out.filter((r) => r.title.toLowerCase().startsWith(p));
    }
    if (filter.limit !== undefined) out = out.slice(0, filter.limit);
    return out;
  }

  async function del(id: string): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('items', 'readwrite');
      tx.objectStore('items').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function count(source?: Source): Promise<number> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('items', 'readonly');
      const store = tx.objectStore('items');
      const req = source ? store.index('by-source').count(source) : store.count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  export const items = { upsert, getById, getByCanonicalUrl, query, delete: del, count };
  export type { Item, ItemInput, ItemQuery, Source };
  ```

- [ ] **Step 4: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 5: Commit**

  ```
  feat(storage): items store with upsert/query/delete and canonical URL derivation

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 7: `src/storage/snippets.ts` — SKELETON ONLY

**Files:**
- Create: `src/storage/snippets.ts`, `test/unit/storage/snippets.test.ts`

**Interfaces:**
- Consumes: nothing (skeleton).
- Produces: `snippets.getOrPut(hash, text)` throws `NotImplementedError('Phase 3')`; `snippets.getByHash(hash)` returns `undefined`. Exports `NotImplementedError`.
- Depends on: Task 2 (imports the DB module conceptually — even though runtime unused).

**Scope reminder:** Do NOT implement real behavior. This is a placeholder so downstream modules can import the interface unchanged in Phase 3.

- [ ] **Step 1: Failing test at `test/unit/storage/snippets.test.ts`**

  ```ts
  import { describe, it, expect } from 'vitest';
  import { snippets, NotImplementedError } from '../../../src/storage/snippets.js';

  describe('snippets skeleton', () => {
    it('getOrPut throws NotImplemented(Phase 3)', async () => {
      await expect(snippets.getOrPut('h', 'text')).rejects.toBeInstanceOf(NotImplementedError);
      await expect(snippets.getOrPut('h', 'text')).rejects.toMatchObject({ message: expect.stringContaining('Phase 3') });
    });

    it('getByHash returns undefined', async () => {
      expect(await snippets.getByHash('h')).toBeUndefined();
    });
  });
  ```

- [ ] **Step 2: Implement `src/storage/snippets.ts`**

  ```ts
  export class NotImplementedError extends Error {
    constructor(phase: string) {
      super(`NotImplemented(${phase})`);
      this.name = 'NotImplementedError';
    }
  }

  async function getOrPut(_hash: string, _text: string): Promise<string> {
    throw new NotImplementedError('Phase 3');
  }

  async function getByHash(_hash: string): Promise<undefined> {
    return undefined;
  }

  export const snippets = { getOrPut, getByHash };
  ```

- [ ] **Step 3: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 4: Commit**

  ```
  feat(storage): snippets store skeleton (Phase 3 placeholder)

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 8: `src/storage/jobs.ts` — lease-based single-writer queue

**Files:**
- Create: `src/storage/jobs.ts`, `src/shared/job-types.ts`, `test/unit/storage/jobs.test.ts`

**Interfaces:**
- Consumes: `openDb()` (Task 2).
- Produces: `jobs.enqueue(input)`, `jobs.claimNext(leaseHolder, now?, leaseMs?)`, `jobs.renewLease(id, leaseHolder, now?, leaseMs?)`, `jobs.complete(id)`, `jobs.fail(id, err, backoffMs)`, `jobs.pending()`. Type `Job`, `JobType`.
- Depends on: Task 2.

**Concurrency guarantee:** two callers of `claimNext` racing must never both win the same row. Expired lease MUST become reclaimable. Lease renewal MUST fail if the caller is not the holder.

- [ ] **Step 1: Create `src/shared/job-types.ts`**

  ```ts
  export type JobType =
    | 'index-bookmark'
    | 'index-history'
    | 'index-tab'
    | 'delete-item'
    | 'lru-sweep'
    | 'snippet-opportunistic'
    | 'autotag'
    | 'reembed';

  export type JobStatus = 'pending' | 'in_progress' | 'failed' | 'done';

  export type Job = {
    id: string;
    type: JobType;
    payload: unknown;
    status: JobStatus;
    attempts: number;
    createdAt: number;
    nextRunAt: number;
    leaseHolder?: string;
    leaseExpiresAt?: number;
    lastError?: string;
  };
  ```

- [ ] **Step 2: Failing tests at `test/unit/storage/jobs.test.ts`**

  ```ts
  import { describe, it, expect } from 'vitest';
  import { jobs } from '../../../src/storage/jobs.js';

  describe('jobs queue', () => {
    it('enqueues then claims exactly once', async () => {
      const id = await jobs.enqueue({ type: 'index-bookmark', payload: { itemId: 'a' } });
      const a = await jobs.claimNext('holder-A');
      const b = await jobs.claimNext('holder-B');
      expect(a?.id).toBe(id);
      expect(b).toBeUndefined();
    });

    it('expired lease becomes reclaimable', async () => {
      await jobs.enqueue({ type: 'index-bookmark', payload: {} });
      const claim1 = await jobs.claimNext('A', 1000, 100);
      expect(claim1).toBeDefined();
      // now = 2000, past lease expiry (1100)
      const claim2 = await jobs.claimNext('B', 2000, 100);
      expect(claim2?.id).toBe(claim1?.id);
      expect(claim2?.leaseHolder).toBe('B');
    });

    it('renewLease fails for wrong holder', async () => {
      await jobs.enqueue({ type: 'index-bookmark', payload: {} });
      const j = await jobs.claimNext('A', 1000, 100);
      await expect(jobs.renewLease(j!.id, 'B', 1050, 100)).rejects.toThrow(/holder/);
    });

    it('fail sets nextRunAt with backoff and clears lease', async () => {
      await jobs.enqueue({ type: 'index-bookmark', payload: {} });
      const j = await jobs.claimNext('A', 1000, 100);
      await jobs.fail(j!.id, 'boom', 5000);
      const pending = await jobs.pending();
      expect(pending[0].status).toBe('pending');
      expect(pending[0].leaseHolder).toBeUndefined();
      expect(pending[0].nextRunAt).toBeGreaterThan(1000);
    });

    it('complete removes from pending', async () => {
      await jobs.enqueue({ type: 'index-bookmark', payload: {} });
      const j = await jobs.claimNext('A');
      await jobs.complete(j!.id);
      expect(await jobs.pending()).toEqual([]);
    });
  });
  ```

- [ ] **Step 3: Implement `src/storage/jobs.ts`**

  ```ts
  import { openDb } from './db.js';
  import type { Job, JobType, JobStatus } from '../shared/job-types.js';

  export type JobInput = { type: JobType; payload: unknown; nextRunAt?: number };

  async function enqueue(input: JobInput): Promise<string> {
    const id = `job-${crypto.randomUUID()}`;
    const now = Date.now();
    const row: Job = {
      id,
      type: input.type,
      payload: input.payload,
      status: 'pending',
      attempts: 0,
      createdAt: now,
      nextRunAt: input.nextRunAt ?? now,
    };
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('jobs', 'readwrite');
      tx.objectStore('jobs').add(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return id;
  }

  async function claimNext(
    leaseHolder: string,
    now: number = Date.now(),
    leaseMs: number = 30_000,
  ): Promise<Job | undefined> {
    const db = await openDb();
    return new Promise<Job | undefined>((resolve, reject) => {
      const tx = db.transaction('jobs', 'readwrite');
      const store = tx.objectStore('jobs');
      const req = store.getAll();
      req.onsuccess = () => {
        const all = (req.result as Job[])
          .filter((j) => j.status !== 'done' && j.status !== 'failed')
          .filter((j) => j.nextRunAt <= now)
          .filter((j) => j.status === 'pending' || (j.leaseExpiresAt ?? 0) <= now)
          .sort((a, b) => a.nextRunAt - b.nextRunAt);
        const claim = all[0];
        if (!claim) { resolve(undefined); return; }
        claim.status = 'in_progress';
        claim.leaseHolder = leaseHolder;
        claim.leaseExpiresAt = now + leaseMs;
        claim.attempts += 1;
        store.put(claim);
        tx.oncomplete = () => resolve(claim);
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function renewLease(
    id: string,
    leaseHolder: string,
    now: number = Date.now(),
    leaseMs: number = 30_000,
  ): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('jobs', 'readwrite');
      const store = tx.objectStore('jobs');
      const req = store.get(id);
      req.onsuccess = () => {
        const row = req.result as Job | undefined;
        if (!row) { reject(new Error(`job ${id} not found`)); return; }
        if (row.leaseHolder !== leaseHolder) {
          reject(new Error(`lease holder mismatch: ${row.leaseHolder} != ${leaseHolder}`));
          return;
        }
        row.leaseExpiresAt = now + leaseMs;
        store.put(row);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function complete(id: string): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('jobs', 'readwrite');
      tx.objectStore('jobs').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function fail(id: string, err: string, backoffMs: number): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('jobs', 'readwrite');
      const store = tx.objectStore('jobs');
      const req = store.get(id);
      req.onsuccess = () => {
        const row = req.result as Job | undefined;
        if (!row) { reject(new Error(`job ${id} not found`)); return; }
        row.status = 'pending';
        row.lastError = err;
        row.leaseHolder = undefined;
        row.leaseExpiresAt = undefined;
        row.nextRunAt = Date.now() + backoffMs;
        store.put(row);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function pending(): Promise<Job[]> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('jobs', 'readonly');
      const req = tx.objectStore('jobs').getAll();
      req.onsuccess = () => resolve((req.result as Job[]).filter((j) => j.status !== 'done'));
      req.onerror = () => reject(req.error);
    });
  }

  export const jobs = { enqueue, claimNext, renewLease, complete, fail, pending };
  export type { Job, JobType, JobStatus };
  ```

- [ ] **Step 4: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 5: Commit**

  ```
  feat(storage): job queue with lease claim, renewal, backoff, and completion

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 9: `src/storage/budget.ts` — LRU mark-and-sweep

**Files:**
- Create: `src/storage/budget.ts`, `test/unit/storage/budget.test.ts`
- Modify: `src/shared/config.ts` (add `STORAGE_BUDGET_BYTES`, `EVICT_WEIGHTS`)

**Interfaces:**
- Consumes: `items` (Task 6), `vectors` (Task 5), `snippets` (Task 7).
- Produces: `budget.sweep({ budgetBytes? }): Promise<SweepReport>`, `SweepReport = { deletedItems, deletedVectors, deletedSnippets, bytesFreed }`.
- Depends on: Tasks 5, 6, 7.

- [ ] **Step 1: Extend `src/shared/config.ts`** with:

  ```ts
  export const STORAGE_BUDGET_BYTES = 50 * 1024 * 1024;
  export const EVICT_WEIGHTS = Object.freeze({
    recency: 1.0,
    source: { bookmark: 2.0, history: 1.0, tab: 0.5 },
    size: 0.0001,
  });
  ```

- [ ] **Step 2: Failing test at `test/unit/storage/budget.test.ts`**

  ```ts
  import { describe, it, expect } from 'vitest';
  import { items } from '../../../src/storage/items.js';
  import { vectors } from '../../../src/storage/vectors.js';
  import { budget } from '../../../src/storage/budget.js';

  describe('budget.sweep', () => {
    it('evicts lowest-scoring items to fit the budget', async () => {
      // 3 items each estimated at ~1KB byteSize; budget = 2KB → evict 1
      const now = Date.now();
      await items.upsert({ id: 'a', source: 'history', url: 'https://a.com/', title: 'A', createdAt: now - 1e9, visitCount: 1, byteSize: 1024 });
      await items.upsert({ id: 'b', source: 'bookmark', url: 'https://b.com/', title: 'B', createdAt: now, visitCount: 1, byteSize: 1024 });
      await items.upsert({ id: 'c', source: 'tab', url: 'https://c.com/', title: 'C', createdAt: now, visitCount: 1, byteSize: 1024 });
      const rep = await budget.sweep({ budgetBytes: 2048 });
      expect(rep.deletedItems).toBeGreaterThanOrEqual(1);
      const remaining = await items.query({});
      expect(remaining.find((r) => r.id === 'b')).toBeDefined(); // bookmark preferred
    });

    it('deletes orphan vectors after item deletion', async () => {
      await vectors.getOrPut('orphan-hash', new Float32Array([1, 2, 3]), 3.7, 'm');
      const rep = await budget.sweep({ budgetBytes: 1024 * 1024 });
      expect(rep.deletedVectors).toBe(1);
    });
  });
  ```

- [ ] **Step 3: Implement `src/storage/budget.ts`**

  ```ts
  import { items } from './items.js';
  import { vectors } from './vectors.js';
  import { STORAGE_BUDGET_BYTES, EVICT_WEIGHTS } from '../shared/config.js';
  import type { Item } from '../shared/item-types.js';

  export type SweepReport = {
    deletedItems: number;
    deletedVectors: number;
    deletedSnippets: number;
    bytesFreed: number;
  };

  export type SweepOptions = { budgetBytes?: number; now?: number };

  function evictScore(item: Item, now: number): number {
    const age = Math.max(1, now - (item.lastVisitAt ?? item.createdAt));
    const recency = 1 / Math.log2(1 + age / 86_400_000); // days
    const src = EVICT_WEIGHTS.source[item.source] ?? 1;
    const size = (item.byteSize ?? 0) * EVICT_WEIGHTS.size;
    return EVICT_WEIGHTS.recency * recency + src - size;
  }

  async function sweep(opts: SweepOptions = {}): Promise<SweepReport> {
    const now = opts.now ?? Date.now();
    const budgetBytes = opts.budgetBytes ?? STORAGE_BUDGET_BYTES;
    const all = await items.query({});
    const total = all.reduce((s, r) => s + (r.byteSize ?? 0), 0);

    let deletedItems = 0;
    let bytesFreed = 0;

    if (total > budgetBytes) {
      const sorted = [...all].sort((a, b) => evictScore(a, now) - evictScore(b, now));
      let remaining = total;
      for (const row of sorted) {
        if (remaining <= budgetBytes) break;
        await items.delete(row.id);
        remaining -= row.byteSize ?? 0;
        bytesFreed += row.byteSize ?? 0;
        deletedItems += 1;
      }
    }

    // Orphan vectors / snippets
    const surviving = await items.query({});
    const usedVectorHashes = new Set(surviving.map((r) => r.vectorHash).filter(Boolean) as string[]);
    const vecHashes = await vectors.listHashes();
    let deletedVectors = 0;
    for (const h of vecHashes) {
      if (!usedVectorHashes.has(h)) {
        await vectors.delete(h);
        deletedVectors += 1;
      }
    }

    return { deletedItems, deletedVectors, deletedSnippets: 0, bytesFreed };
  }

  export const budget = { sweep };
  ```

- [ ] **Step 4: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 5: Commit**

  ```
  feat(storage): LRU mark-and-sweep budget with orphan vector cleanup

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 10: `src/models/local.ts` — main-thread facade

**Files:**
- Create: `src/models/local.ts`, `src/models/protocol.ts`, `test/unit/models/local.test.ts`

**Interfaces:**
- Consumes: nothing at runtime; injectable worker for testing.
- Produces: `embed(texts: string[]): Promise<Float32Array[]>`, `setWorkerFactory(factory)`, `resetWorker()`. Worker message protocol: request `{id, texts}` → response `{id, ok, vectors?, error?}`.
- Depends on: nothing (Task 11 implements the real worker).

**Scope note:** This facade never imports `@xenova/transformers`. It postMessages to a worker that Task 11 will build. In tests we inject a fake worker.

- [ ] **Step 1: Create `src/models/protocol.ts`**

  ```ts
  export type EmbedRequest = { id: number; texts: string[] };
  export type EmbedResponse =
    | { id: number; ok: true; vectors: Float32Array[] }
    | { id: number; ok: false; error: string };

  export interface WorkerLike {
    postMessage(msg: EmbedRequest): void;
    addEventListener(type: 'message', h: (ev: MessageEvent<EmbedResponse>) => void): void;
    removeEventListener(type: 'message', h: (ev: MessageEvent<EmbedResponse>) => void): void;
    terminate?(): void;
  }
  ```

- [ ] **Step 2: Failing test at `test/unit/models/local.test.ts`**

  ```ts
  import { describe, it, expect, beforeEach } from 'vitest';
  import { embed, setWorkerFactory, resetWorker } from '../../../src/models/local.js';
  import type { EmbedRequest, EmbedResponse, WorkerLike } from '../../../src/models/protocol.js';

  function fakeWorker(): WorkerLike {
    const listeners = new Set<(ev: MessageEvent<EmbedResponse>) => void>();
    return {
      postMessage(req: EmbedRequest) {
        const vectors = req.texts.map((t) => {
          const v = new Float32Array(4);
          for (let i = 0; i < 4; i++) v[i] = (t.charCodeAt(i % t.length) || 0) / 255;
          return v;
        });
        queueMicrotask(() => listeners.forEach((l) => l({ data: { id: req.id, ok: true, vectors } } as MessageEvent<EmbedResponse>)));
      },
      addEventListener(_t, h) { listeners.add(h); },
      removeEventListener(_t, h) { listeners.delete(h); },
    };
  }

  describe('models/local facade', () => {
    beforeEach(() => { resetWorker(); setWorkerFactory(fakeWorker); });

    it('returns one vector per input', async () => {
      const vecs = await embed(['hello', 'world']);
      expect(vecs.length).toBe(2);
      expect(vecs[0]).toBeInstanceOf(Float32Array);
      expect(vecs[0].length).toBe(4);
    });

    it('propagates errors', async () => {
      setWorkerFactory(() => ({
        postMessage(req: EmbedRequest) {
          queueMicrotask(() => this._h?.({ data: { id: req.id, ok: false, error: 'boom' } } as MessageEvent<EmbedResponse>));
        },
        addEventListener(_t: string, h: (ev: MessageEvent<EmbedResponse>) => void) { (this as unknown as { _h: unknown })._h = h; },
        removeEventListener() {},
      } as unknown as WorkerLike));
      await expect(embed(['x'])).rejects.toThrow(/boom/);
    });
  });
  ```

- [ ] **Step 3: Implement `src/models/local.ts`**

  ```ts
  import type { EmbedRequest, EmbedResponse, WorkerLike } from './protocol.js';

  let factory: (() => WorkerLike) | null = null;
  let worker: WorkerLike | null = null;
  let nextId = 1;

  export function setWorkerFactory(f: () => WorkerLike): void {
    factory = f;
  }

  export function resetWorker(): void {
    if (worker?.terminate) worker.terminate();
    worker = null;
  }

  function getWorker(): WorkerLike {
    if (worker) return worker;
    if (!factory) throw new Error('worker factory not set — call setWorkerFactory before embed()');
    worker = factory();
    return worker;
  }

  export async function embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const w = getWorker();
    const id = nextId++;
    return new Promise<Float32Array[]>((resolve, reject) => {
      const handler = (ev: MessageEvent<EmbedResponse>) => {
        if (ev.data.id !== id) return;
        w.removeEventListener('message', handler);
        if (ev.data.ok) resolve(ev.data.vectors);
        else reject(new Error(ev.data.error));
      };
      w.addEventListener('message', handler);
      const req: EmbedRequest = { id, texts };
      w.postMessage(req);
    });
  }
  ```

- [ ] **Step 4: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 5: Commit**

  ```
  feat(models): main-thread embed facade with injectable worker protocol

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 11: `src/models/worker.ts` — MiniLM worker (batched, dynamic-import)

**Files:**
- Create: `src/models/worker.ts`, `test/unit/models/worker.test.ts`
- Modify: `src/shared/config.ts` (add `MAX_EMBED_BATCH = 8`)

**Interfaces:**
- Consumes: `EmbedRequest`, `EmbedResponse` from Task 10.
- Produces: A Web Worker module that lazy-loads `@xenova/transformers` via **dynamic import** and answers `{id, texts}` messages. `MAX_EMBED_BATCH = 8`.
- Depends on: Task 10.

**Bundle constraint:** the top of the file must NOT contain a static import of `@xenova/transformers`. Load it inside the message handler via `await import('@xenova/transformers')`.

- [ ] **Step 1: Failing test at `test/unit/models/worker.test.ts`** (mocks the pipeline)

  ```ts
  import { describe, it, expect, vi } from 'vitest';
  import type { EmbedRequest, EmbedResponse } from '../../../src/models/protocol.js';

  vi.mock('@xenova/transformers', () => ({
    pipeline: vi.fn(async () => async (texts: string[]) => ({
      data: new Float32Array(texts.length * 384).fill(0.1),
      dims: [texts.length, 384],
    })),
  }));

  describe('models/worker', () => {
    it('batches up to 8 texts per pipeline call', async () => {
      const mod = await import('../../../src/models/worker.js');
      const transformers = await import('@xenova/transformers');
      const inputs = Array.from({ length: 10 }, (_, i) => `text ${i}`);
      const req: EmbedRequest = { id: 1, texts: inputs };
      const resp = await mod.handleEmbed(req);
      expect(resp.ok).toBe(true);
      if (resp.ok) expect(resp.vectors.length).toBe(10);
      // 10 texts, batch=8 → pipeline called twice
      const pipe = await (transformers as unknown as { pipeline: () => Promise<(t: string[]) => unknown> }).pipeline();
      expect(vi.mocked(pipe).mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    it('reports errors via response', async () => {
      vi.doMock('@xenova/transformers', () => ({ pipeline: async () => { throw new Error('boom'); } }));
      vi.resetModules();
      const mod = await import('../../../src/models/worker.js');
      const resp: EmbedResponse = await mod.handleEmbed({ id: 2, texts: ['x'] });
      expect(resp.ok).toBe(false);
      if (!resp.ok) expect(resp.error).toMatch(/boom/);
    });
  });
  ```

- [ ] **Step 2: Add dep and update config**

  ```bash
  pnpm add @xenova/transformers@^2.17.0
  ```

  Append to `src/shared/config.ts`:

  ```ts
  export const MAX_EMBED_BATCH = 8;
  ```

- [ ] **Step 3: Implement `src/models/worker.ts`**

  ```ts
  import { MAX_EMBED_BATCH, CONFIG } from '../shared/config.js';
  import type { EmbedRequest, EmbedResponse } from './protocol.js';

  let pipePromise: Promise<(texts: string[]) => Promise<{ data: Float32Array; dims: number[] }>> | null = null;

  async function getPipeline() {
    if (!pipePromise) {
      pipePromise = (async () => {
        const mod = await import('@xenova/transformers');
        return await mod.pipeline('feature-extraction', CONFIG.MODEL_ID, { quantized: true });
      })();
    }
    return pipePromise;
  }

  export async function handleEmbed(req: EmbedRequest): Promise<EmbedResponse> {
    try {
      const pipe = await getPipeline();
      const out: Float32Array[] = [];
      for (let start = 0; start < req.texts.length; start += MAX_EMBED_BATCH) {
        const batch = req.texts.slice(start, start + MAX_EMBED_BATCH);
        const result = await pipe(batch);
        const dim = result.dims[result.dims.length - 1];
        for (let i = 0; i < batch.length; i++) {
          out.push(result.data.slice(i * dim, (i + 1) * dim));
        }
      }
      return { id: req.id, ok: true, vectors: out };
    } catch (err) {
      return { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  // Wire onmessage when running as a real Worker
  const ctx = globalThis as unknown as {
    onmessage?: ((ev: MessageEvent<EmbedRequest>) => void) | null;
    postMessage?: (m: EmbedResponse) => void;
  };
  if (typeof ctx.postMessage === 'function') {
    ctx.onmessage = async (ev) => {
      const resp = await handleEmbed(ev.data);
      ctx.postMessage!(resp);
    };
  }
  ```

- [ ] **Step 4: Run tests, lint, typecheck, build**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck && pnpm build
  ```

- [ ] **Step 5: Commit**

  ```
  feat(models): MiniLM worker with dynamic-import pipeline and batched embed

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 12: `src/models/router.ts` — routing seam for Phase 4

**Files:**
- Create: `src/models/router.ts`, `test/unit/models/router.test.ts`

**Interfaces:**
- Consumes: `embed` from Task 10.
- Produces: `embedQuery(text: string): Promise<Float32Array>`, `embedIndex(texts: string[]): Promise<Float32Array[]>`.
- Depends on: Task 10.

**Scope note:** Phase 1 unconditionally routes to local. Remote path arrives Phase 4 — do NOT add HTTP code here.

- [ ] **Step 1: Failing test at `test/unit/models/router.test.ts`**

  ```ts
  import { describe, it, expect, beforeEach } from 'vitest';
  import { embedQuery, embedIndex } from '../../../src/models/router.js';
  import { setWorkerFactory, resetWorker } from '../../../src/models/local.js';
  import type { WorkerLike, EmbedRequest, EmbedResponse } from '../../../src/models/protocol.js';

  function fakeWorker(): WorkerLike {
    const listeners = new Set<(ev: MessageEvent<EmbedResponse>) => void>();
    return {
      postMessage(req: EmbedRequest) {
        const vectors = req.texts.map(() => new Float32Array([1, 2, 3]));
        queueMicrotask(() => listeners.forEach((l) => l({ data: { id: req.id, ok: true, vectors } } as MessageEvent<EmbedResponse>)));
      },
      addEventListener(_t, h) { listeners.add(h); },
      removeEventListener(_t, h) { listeners.delete(h); },
    };
  }

  describe('models/router', () => {
    beforeEach(() => { resetWorker(); setWorkerFactory(fakeWorker); });

    it('embedQuery returns a single vector', async () => {
      const v = await embedQuery('hi');
      expect(v).toBeInstanceOf(Float32Array);
      expect(v.length).toBe(3);
    });

    it('embedIndex passes through to local', async () => {
      const vs = await embedIndex(['a', 'b']);
      expect(vs.length).toBe(2);
    });
  });
  ```

- [ ] **Step 2: Implement `src/models/router.ts`**

  ```ts
  import { embed } from './local.js';

  export async function embedQuery(text: string): Promise<Float32Array> {
    const [v] = await embed([text]);
    return v;
  }

  export async function embedIndex(texts: string[]): Promise<Float32Array[]> {
    return embed(texts);
  }
  ```

- [ ] **Step 3: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 4: Commit**

  ```
  feat(models): router seam (local-only in Phase 1) for embedQuery/embedIndex

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 13: `src/indexer/worker-loop.ts` — single-writer loop with lease renewal

**Files:**
- Create: `src/indexer/worker-loop.ts`, `src/indexer/handlers.ts`, `test/unit/indexer/worker-loop.test.ts`

**Interfaces:**
- Consumes: `jobs` (Task 8), `items` (Task 6), `vectors` (Task 5), `budget` (Task 9), `embedIndex` (Task 12), `snippets` (Task 7).
- Produces: `startIndexerLoop(opts?)`, `stopIndexerLoop()`, `runOnce()` (for tests). Dispatch table for all `JobType` values.
- Depends on: Tasks 5, 6, 7, 8, 9, 12.

**Handler policy for Phase 1:**
- `index-bookmark`, `index-history`, `index-tab`, `delete-item`, `lru-sweep` → real implementations.
- `snippet-opportunistic`, `autotag`, `reembed` → throw `NotImplementedError('Phase 3+')`.

- [ ] **Step 1: Failing test at `test/unit/indexer/worker-loop.test.ts`**

  ```ts
  import { describe, it, expect, beforeEach } from 'vitest';
  import { jobs } from '../../../src/storage/jobs.js';
  import { items } from '../../../src/storage/items.js';
  import { runOnce } from '../../../src/indexer/worker-loop.js';
  import { setWorkerFactory, resetWorker } from '../../../src/models/local.js';
  import type { WorkerLike, EmbedRequest, EmbedResponse } from '../../../src/models/protocol.js';

  function fakeWorker(): WorkerLike {
    const listeners = new Set<(ev: MessageEvent<EmbedResponse>) => void>();
    return {
      postMessage(req: EmbedRequest) {
        const vectors = req.texts.map(() => new Float32Array([0.1, 0.2]));
        queueMicrotask(() => listeners.forEach((l) => l({ data: { id: req.id, ok: true, vectors } } as MessageEvent<EmbedResponse>)));
      },
      addEventListener(_t, h) { listeners.add(h); },
      removeEventListener(_t, h) { listeners.delete(h); },
    };
  }

  beforeEach(() => { resetWorker(); setWorkerFactory(fakeWorker); });

  describe('runOnce', () => {
    it('processes index-bookmark and writes item + vector', async () => {
      await jobs.enqueue({
        type: 'index-bookmark',
        payload: { id: 'b1', url: 'https://Example.com/a', title: 'Ex', folderPath: ['Root'], createdAt: 1 },
      });
      const worked = await runOnce({ leaseHolder: 'test' });
      expect(worked).toBe(true);
      const row = await items.getByCanonicalUrl('https://example.com/a');
      expect(row?.title).toBe('Ex');
      expect(row?.vectorHash).toBeDefined();
      expect(await jobs.pending()).toEqual([]);
    });

    it('marks unknown handlers as failed', async () => {
      await jobs.enqueue({ type: 'autotag', payload: {} });
      const worked = await runOnce({ leaseHolder: 'test' });
      expect(worked).toBe(true);
      const pending = await jobs.pending();
      expect(pending[0]?.lastError).toMatch(/NotImplemented/);
    });

    it('returns false when no jobs are pending', async () => {
      expect(await runOnce({ leaseHolder: 'test' })).toBe(false);
    });
  });
  ```

- [ ] **Step 2: Implement `src/indexer/handlers.ts`**

  ```ts
  import { items } from '../storage/items.js';
  import { vectors } from '../storage/vectors.js';
  import { budget } from '../storage/budget.js';
  import { embedIndex } from '../models/router.js';
  import { NotImplementedError } from '../storage/snippets.js';
  import type { Item, Source } from '../shared/item-types.js';
  import type { JobType } from '../shared/job-types.js';
  import { CONFIG } from '../shared/config.js';

  export type IndexPayload = {
    id: string;
    url: string;
    title: string;
    source?: Source;
    folderPath?: string[];
    createdAt?: number;
    lastVisitAt?: number;
    visitCount?: number;
  };

  async function hashString(input: string): Promise<string> {
    const bytes = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function indexItem(source: Source, payload: IndexPayload): Promise<void> {
    const [vec] = await embedIndex([payload.title]);
    const norm = Math.hypot(...vec);
    const hash = await hashString(`${CONFIG.MODEL_ID}:${payload.title}`);
    await vectors.getOrPut(hash, vec, norm, CONFIG.MODEL_ID);
    const now = Date.now();
    const row: Omit<Item, 'canonicalUrl' | 'domain'> = {
      id: payload.id,
      source,
      url: payload.url,
      title: payload.title,
      folderPath: payload.folderPath,
      createdAt: payload.createdAt ?? now,
      lastVisitAt: payload.lastVisitAt,
      visitCount: payload.visitCount ?? 0,
      vectorHash: hash,
      byteSize: (payload.title.length + payload.url.length) * 2 + 1024,
    };
    await items.upsert(row);
  }

  export const handlers: Record<JobType, (payload: unknown) => Promise<void>> = {
    'index-bookmark': (p) => indexItem('bookmark', p as IndexPayload),
    'index-history': (p) => indexItem('history', p as IndexPayload),
    'index-tab': (p) => indexItem('tab', p as IndexPayload),
    'delete-item': async (p) => { await items.delete((p as { id: string }).id); },
    'lru-sweep': async () => { await budget.sweep({}); },
    'snippet-opportunistic': async () => { throw new NotImplementedError('Phase 3+'); },
    'autotag': async () => { throw new NotImplementedError('Phase 3+'); },
    'reembed': async () => { throw new NotImplementedError('Phase 3+'); },
  };
  ```

- [ ] **Step 3: Implement `src/indexer/worker-loop.ts`**

  ```ts
  import { jobs } from '../storage/jobs.js';
  import { log } from '../shared/log.js';
  import { handlers } from './handlers.js';

  const BACKOFF_MS = [1_000, 5_000, 30_000, 300_000];
  const LEASE_MS = 30_000;
  const RENEWAL_MS = 10_000;

  export type LoopOptions = { leaseHolder?: string };

  let running = false;
  let stopFlag = false;

  export async function runOnce(opts: LoopOptions = {}): Promise<boolean> {
    const holder = opts.leaseHolder ?? `holder-${crypto.randomUUID()}`;
    const job = await jobs.claimNext(holder);
    if (!job) return false;
    const renewer = setInterval(() => {
      jobs.renewLease(job.id, holder, Date.now(), LEASE_MS).catch(() => {});
    }, RENEWAL_MS);
    try {
      const handler = handlers[job.type];
      if (!handler) throw new Error(`unknown job type: ${job.type}`);
      await handler(job.payload);
      await jobs.complete(job.id);
    } catch (err) {
      const idx = Math.min(job.attempts, BACKOFF_MS.length - 1);
      const backoff = BACKOFF_MS[idx];
      const message = err instanceof Error ? err.message : String(err);
      log.warn(`job ${job.id} (${job.type}) failed: ${message}; backoff ${backoff}ms`);
      await jobs.fail(job.id, message, backoff);
    } finally {
      clearInterval(renewer);
    }
    return true;
  }

  export function startIndexerLoop(opts: LoopOptions = {}): void {
    if (running) return;
    running = true;
    stopFlag = false;
    void (async () => {
      while (!stopFlag) {
        const worked = await runOnce(opts);
        if (!worked) await new Promise((r) => setTimeout(r, 1_000));
        else await new Promise((r) => queueMicrotask(() => r(undefined)));
      }
      running = false;
    })();
  }

  export function stopIndexerLoop(): void {
    stopFlag = true;
  }
  ```

- [ ] **Step 4: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 5: Commit**

  ```
  feat(indexer): single-writer worker loop with lease renewal and dispatch table

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 14: `src/indexer/producers/bookmarks.ts`

**Files:**
- Create: `src/indexer/producers/bookmarks.ts`, `test/unit/indexer/bookmarks.test.ts`

**Interfaces:**
- Consumes: `browser` (from `src/platform`), `canonicalize` (Task 3), `items.getByCanonicalUrl` (Task 6), `jobs.enqueue` (Task 8).
- Produces: `installBookmarksListeners(b?)` — optional browser override for tests.
- Depends on: Tasks 3, 6, 8.

- [ ] **Step 1: Failing test at `test/unit/indexer/bookmarks.test.ts`**

  ```ts
  import { describe, it, expect, vi } from 'vitest';
  import { installBookmarksListeners } from '../../../src/indexer/producers/bookmarks.js';
  import { jobs } from '../../../src/storage/jobs.js';

  function fakeBrowser() {
    const created: Array<(id: string, node: unknown) => Promise<void> | void> = [];
    const removed: Array<(id: string) => Promise<void> | void> = [];
    return {
      _fire: {
        created: (id: string, node: unknown) => Promise.all(created.map((f) => f(id, node))),
        removed: (id: string) => Promise.all(removed.map((f) => f(id))),
      },
      bookmarks: {
        onCreated: { addListener: (f: (id: string, node: unknown) => void) => created.push(f) },
        onChanged: { addListener: vi.fn() },
        onRemoved: { addListener: (f: (id: string) => void) => removed.push(f) },
        onMoved: { addListener: vi.fn() },
        get: vi.fn(async (id: string) => {
          if (id === 'root') return [{ id: 'root', title: '' }];
          if (id === 'folder1') return [{ id: 'folder1', title: 'Work', parentId: 'root' }];
          return [];
        }),
      },
    };
  }

  describe('bookmarks producer', () => {
    it('enqueues index-bookmark on create with folder path', async () => {
      const b = fakeBrowser();
      installBookmarksListeners(b as unknown as Parameters<typeof installBookmarksListeners>[0]);
      await b._fire.created('bm1', { id: 'bm1', url: 'https://example.com/', title: 'Ex', parentId: 'folder1' });
      const pending = await jobs.pending();
      expect(pending[0].type).toBe('index-bookmark');
      expect((pending[0].payload as { folderPath: string[] }).folderPath).toEqual(['Work']);
    });

    it('enqueues delete-item on remove', async () => {
      const b = fakeBrowser();
      installBookmarksListeners(b as unknown as Parameters<typeof installBookmarksListeners>[0]);
      await b._fire.removed('bm1');
      const pending = await jobs.pending();
      expect(pending.some((p) => p.type === 'delete-item')).toBe(true);
    });
  });
  ```

- [ ] **Step 2: Implement `src/indexer/producers/bookmarks.ts`**

  ```ts
  import { browser as defaultBrowser } from '../../platform/index.js';
  import { jobs } from '../../storage/jobs.js';
  import { items } from '../../storage/items.js';
  import { canonicalize } from '../canonicalize.js';
  import { log } from '../../shared/log.js';

  type Browser = typeof defaultBrowser;
  type BookmarkNode = { id: string; url?: string; title: string; parentId?: string };

  async function resolveFolderPath(b: Browser, parentId?: string): Promise<string[]> {
    const path: string[] = [];
    let cur = parentId;
    while (cur) {
      const [node] = await b.bookmarks.get(cur) as unknown as BookmarkNode[];
      if (!node) break;
      if (node.title) path.unshift(node.title);
      cur = node.parentId;
    }
    return path;
  }

  export function installBookmarksListeners(b: Browser = defaultBrowser): void {
    const onUpsert = async (id: string, node: BookmarkNode) => {
      if (!node.url) return; // folder, not a bookmark
      const { canonicalUrl } = canonicalize(node.url);
      const existing = await items.getByCanonicalUrl(canonicalUrl);
      const folderPath = await resolveFolderPath(b, node.parentId);
      await jobs.enqueue({
        type: 'index-bookmark',
        payload: {
          id: existing?.id ?? `bookmark-${id}`,
          url: node.url,
          title: node.title,
          folderPath,
          createdAt: existing?.createdAt ?? Date.now(),
          visitCount: existing?.visitCount ?? 0,
        },
      });
    };

    b.bookmarks.onCreated.addListener((id, node) => { void onUpsert(id, node as BookmarkNode); });
    b.bookmarks.onChanged.addListener(async (id) => {
      const [node] = await b.bookmarks.get(id) as unknown as BookmarkNode[];
      if (node) await onUpsert(id, node);
    });
    b.bookmarks.onMoved.addListener(async (id) => {
      const [node] = await b.bookmarks.get(id) as unknown as BookmarkNode[];
      if (node) await onUpsert(id, node);
    });
    b.bookmarks.onRemoved.addListener(async (id) => {
      await jobs.enqueue({ type: 'delete-item', payload: { id: `bookmark-${id}` } });
    });

    log.info('bookmarks listeners installed');
  }
  ```

- [ ] **Step 3: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 4: Commit**

  ```
  feat(indexer): bookmarks producer resolves folder path and enqueues index/delete jobs

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 15: `src/indexer/producers/history.ts` — 5-minute debounce + coalesce

**Files:**
- Create: `src/indexer/producers/history.ts`, `test/unit/indexer/history.test.ts`
- Modify: `src/shared/config.ts` (add `HISTORY_DEBOUNCE_MS = 5 * 60 * 1000`)

**Interfaces:**
- Consumes: `browser` (platform), `canonicalize` (Task 3), `items` (Task 6), `jobs` (Task 8).
- Produces: `installHistoryListeners(b?, now?)`. Internal `flushHistoryDebounce()` for tests.
- Depends on: Tasks 3, 6, 8.

**Coalesce policy:** on `history.onVisited`, if `items.getByCanonicalUrl` already exists → `items.upsert` with `visitCount += 1`, `lastVisitAt = Date.now()`. **Do NOT enqueue an embedding job.** New URLs: debounce for 5 minutes per canonicalUrl, then enqueue exactly one `index-history` job.

- [ ] **Step 1: Failing test at `test/unit/indexer/history.test.ts`**

  ```ts
  import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
  import { installHistoryListeners } from '../../../src/indexer/producers/history.js';
  import { items } from '../../../src/storage/items.js';
  import { jobs } from '../../../src/storage/jobs.js';

  function fakeBrowser() {
    const visited: Array<(item: { url: string; title: string }) => void> = [];
    return {
      _fire: (item: { url: string; title: string }) => visited.forEach((f) => f(item)),
      history: {
        onVisited: { addListener: (f: (i: { url: string; title: string }) => void) => visited.push(f) },
      },
    };
  }

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  describe('history producer', () => {
    it('coalesces multiple visits to the same URL within the debounce window', async () => {
      const b = fakeBrowser();
      installHistoryListeners(b as unknown as Parameters<typeof installHistoryListeners>[0]);
      b._fire({ url: 'https://a.com/', title: 'A' });
      b._fire({ url: 'https://a.com/', title: 'A' });
      b._fire({ url: 'https://a.com/', title: 'A' });
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 10);
      const pending = await jobs.pending();
      const idxJobs = pending.filter((p) => p.type === 'index-history');
      expect(idxJobs.length).toBe(1);
    });

    it('increments visitCount for existing canonical URLs and does not enqueue', async () => {
      await items.upsert({
        id: 'history-x', source: 'history', url: 'https://a.com/', title: 'A',
        createdAt: 1, lastVisitAt: 1, visitCount: 1,
      });
      const b = fakeBrowser();
      installHistoryListeners(b as unknown as Parameters<typeof installHistoryListeners>[0]);
      b._fire({ url: 'https://a.com/', title: 'A' });
      await vi.advanceTimersByTimeAsync(0);
      const row = await items.getByCanonicalUrl('https://a.com/');
      expect(row?.visitCount).toBe(2);
      const pending = await jobs.pending();
      expect(pending.filter((p) => p.type === 'index-history').length).toBe(0);
    });
  });
  ```

- [ ] **Step 2: Add config**

  Append to `src/shared/config.ts`:

  ```ts
  export const HISTORY_DEBOUNCE_MS = 5 * 60 * 1000;
  ```

- [ ] **Step 3: Implement `src/indexer/producers/history.ts`**

  ```ts
  import { browser as defaultBrowser } from '../../platform/index.js';
  import { HISTORY_DEBOUNCE_MS } from '../../shared/config.js';
  import { items } from '../../storage/items.js';
  import { jobs } from '../../storage/jobs.js';
  import { canonicalize } from '../canonicalize.js';
  import { log } from '../../shared/log.js';

  type Browser = typeof defaultBrowser;

  const pending = new Map<string, { title: string; url: string; timer: ReturnType<typeof setTimeout> }>();

  export function installHistoryListeners(b: Browser = defaultBrowser): void {
    b.history.onVisited.addListener(async (item) => {
      const url = item.url ?? '';
      const title = item.title ?? url;
      if (!url) return;
      const { canonicalUrl } = canonicalize(url);
      const existing = await items.getByCanonicalUrl(canonicalUrl);
      if (existing) {
        await items.upsert({
          ...existing,
          visitCount: (existing.visitCount ?? 0) + 1,
          lastVisitAt: Date.now(),
        });
        return;
      }
      const prev = pending.get(canonicalUrl);
      if (prev) clearTimeout(prev.timer);
      const timer = setTimeout(async () => {
        pending.delete(canonicalUrl);
        // Recheck existence — a bookmark producer may have upserted in between.
        const again = await items.getByCanonicalUrl(canonicalUrl);
        if (again) return;
        await jobs.enqueue({
          type: 'index-history',
          payload: {
            id: `history-${canonicalUrl}`,
            url,
            title,
            createdAt: Date.now(),
            lastVisitAt: Date.now(),
            visitCount: 1,
          },
        });
      }, HISTORY_DEBOUNCE_MS);
      pending.set(canonicalUrl, { title, url, timer });
    });

    log.info('history listeners installed');
  }
  ```

- [ ] **Step 4: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 5: Commit**

  ```
  feat(indexer): history producer with 5m debounce and visit-count coalescing

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 16: `src/indexer/producers/tabs.ts` — session-scoped tab cache

**Files:**
- Create: `src/indexer/producers/tabs.ts`, `test/unit/indexer/tabs.test.ts`

**Interfaces:**
- Consumes: `browser` (platform), `canonicalize` (Task 3), `jobs.enqueue` (Task 8).
- Produces: `installTabsListeners(b?)`.
- Depends on: Tasks 3, 8.

**Reminder:** tab items are persisted like other items via the worker loop, but their vector caches live in `browser.storage.session` keyed by `${tabId}:${titleHash}` and are invalidated on updates. Actual `storage.session` use is a runtime optimization; the mandatory Phase 1 behavior is: enqueue `index-tab` on complete, drop the cache key on `onRemoved`.

- [ ] **Step 1: Failing test at `test/unit/indexer/tabs.test.ts`**

  ```ts
  import { describe, it, expect, vi } from 'vitest';
  import { installTabsListeners } from '../../../src/indexer/producers/tabs.js';
  import { jobs } from '../../../src/storage/jobs.js';

  function fakeBrowser() {
    const upd: Array<(tabId: number, changeInfo: { status?: string }, tab: { url?: string; title?: string }) => void> = [];
    const rem: Array<(tabId: number) => void> = [];
    const sessionStore = new Map<string, unknown>();
    return {
      _fireUpdate: (tabId: number, ci: { status?: string }, tab: { url?: string; title?: string }) => upd.forEach((f) => f(tabId, ci, tab)),
      _fireRemove: (tabId: number) => rem.forEach((f) => f(tabId)),
      _sessionStore: sessionStore,
      tabs: {
        onUpdated: { addListener: (f: (t: number, c: { status?: string }, tb: { url?: string; title?: string }) => void) => upd.push(f) },
        onRemoved: { addListener: (f: (t: number) => void) => rem.push(f) },
      },
      storage: {
        session: {
          remove: vi.fn(async (keys: string[] | string) => {
            for (const k of Array.isArray(keys) ? keys : [keys]) sessionStore.delete(k);
          }),
        },
      },
    };
  }

  describe('tabs producer', () => {
    it('enqueues index-tab only when status === complete', async () => {
      const b = fakeBrowser();
      installTabsListeners(b as unknown as Parameters<typeof installTabsListeners>[0]);
      b._fireUpdate(1, { status: 'loading' }, { url: 'https://a.com/', title: 'A' });
      let pending = await jobs.pending();
      expect(pending.length).toBe(0);
      b._fireUpdate(1, { status: 'complete' }, { url: 'https://a.com/', title: 'A' });
      pending = await jobs.pending();
      expect(pending[0].type).toBe('index-tab');
    });

    it('drops session cache entries on tab removal', async () => {
      const b = fakeBrowser();
      installTabsListeners(b as unknown as Parameters<typeof installTabsListeners>[0]);
      b._fireRemove(1);
      expect(b.storage.session.remove).toHaveBeenCalled();
    });
  });
  ```

- [ ] **Step 2: Implement `src/indexer/producers/tabs.ts`**

  ```ts
  import { browser as defaultBrowser } from '../../platform/index.js';
  import { jobs } from '../../storage/jobs.js';
  import { canonicalize } from '../canonicalize.js';
  import { log } from '../../shared/log.js';

  type Browser = typeof defaultBrowser;

  export function installTabsListeners(b: Browser = defaultBrowser): void {
    b.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
      if (changeInfo.status !== 'complete') return;
      const url = tab.url ?? '';
      const title = tab.title ?? url;
      if (!url || !/^https?:/i.test(url)) return;
      const { canonicalUrl } = canonicalize(url);
      await jobs.enqueue({
        type: 'index-tab',
        payload: {
          id: `tab-${tabId}-${canonicalUrl}`,
          url,
          title,
          createdAt: Date.now(),
          visitCount: 0,
        },
      });
    });

    b.tabs.onRemoved.addListener(async (tabId) => {
      const session = (b.storage as unknown as { session?: { remove: (keys: string[]) => Promise<void> } }).session;
      if (!session) return;
      await session.remove([`tab:${tabId}`]);
    });

    log.info('tabs listeners installed');
  }
  ```

- [ ] **Step 3: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 4: Commit**

  ```
  feat(indexer): tabs producer enqueues index-tab and clears session cache on removal

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 17: `src/indexer/bulk-pass.ts` — one-shot install/startup enumeration

**Files:**
- Create: `src/indexer/bulk-pass.ts`, `test/unit/indexer/bulk-pass.test.ts`

**Interfaces:**
- Consumes: `browser` (platform), `canonicalize` (Task 3), `items.getByCanonicalUrl` (Task 6), `jobs.enqueue` (Task 8), `meta` (Task 4).
- Produces: `runBulkPassIfNeeded(b?)` — idempotent; writes `META_KEYS.LAST_BULK_PASS_AT` on success.
- Depends on: Tasks 3, 4, 6, 8.

- [ ] **Step 1: Failing test at `test/unit/indexer/bulk-pass.test.ts`**

  ```ts
  import { describe, it, expect } from 'vitest';
  import { runBulkPassIfNeeded } from '../../../src/indexer/bulk-pass.js';
  import { jobs } from '../../../src/storage/jobs.js';
  import { meta, META_KEYS } from '../../../src/storage/meta.js';

  function fakeBrowser() {
    return {
      bookmarks: {
        getTree: async () => [{
          id: 'root', title: '', children: [
            { id: 'b1', url: 'https://a.com/', title: 'A' },
            { id: 'b2', url: 'https://b.com/', title: 'B', children: undefined },
          ],
        }],
      },
      history: { search: async () => [{ url: 'https://c.com/', title: 'C', lastVisitTime: 1 }] },
      tabs: { query: async () => [{ id: 1, url: 'https://d.com/', title: 'D' }] },
    };
  }

  describe('bulk pass', () => {
    it('enqueues jobs for every source and stamps LAST_BULK_PASS_AT', async () => {
      await runBulkPassIfNeeded(fakeBrowser() as unknown as Parameters<typeof runBulkPassIfNeeded>[0]);
      const pending = await jobs.pending();
      const types = pending.map((p) => p.type).sort();
      expect(types).toContain('index-bookmark');
      expect(types).toContain('index-history');
      expect(types).toContain('index-tab');
      expect(await meta.get(META_KEYS.LAST_BULK_PASS_AT)).toBeDefined();
    });

    it('is a no-op on subsequent calls', async () => {
      await runBulkPassIfNeeded(fakeBrowser() as unknown as Parameters<typeof runBulkPassIfNeeded>[0]);
      const first = (await jobs.pending()).length;
      await runBulkPassIfNeeded(fakeBrowser() as unknown as Parameters<typeof runBulkPassIfNeeded>[0]);
      const second = (await jobs.pending()).length;
      expect(second).toBe(first);
    });
  });
  ```

- [ ] **Step 2: Implement `src/indexer/bulk-pass.ts`**

  ```ts
  import { browser as defaultBrowser } from '../platform/index.js';
  import { canonicalize } from './canonicalize.js';
  import { items } from '../storage/items.js';
  import { jobs } from '../storage/jobs.js';
  import { meta, META_KEYS } from '../storage/meta.js';
  import { log } from '../shared/log.js';

  type Browser = typeof defaultBrowser;
  type Node = { id: string; url?: string; title?: string; children?: Node[]; parentId?: string };

  function walk(nodes: Node[], parents: string[], out: Array<{ node: Node; folderPath: string[] }>): void {
    for (const n of nodes) {
      if (n.url) out.push({ node: n, folderPath: parents });
      if (n.children) walk(n.children, n.title ? [...parents, n.title] : parents, out);
    }
  }

  export async function runBulkPassIfNeeded(b: Browser = defaultBrowser): Promise<void> {
    const last = await meta.get<number>(META_KEYS.LAST_BULK_PASS_AT);
    if (last) { log.info('bulk pass already ran, skipping'); return; }

    const tree = await b.bookmarks.getTree() as unknown as Node[];
    const flat: Array<{ node: Node; folderPath: string[] }> = [];
    walk(tree, [], flat);
    let bookmarksEnqueued = 0;
    for (const { node, folderPath } of flat) {
      if (!node.url) continue;
      const { canonicalUrl } = canonicalize(node.url);
      if (await items.getByCanonicalUrl(canonicalUrl)) continue;
      await jobs.enqueue({
        type: 'index-bookmark',
        payload: { id: `bookmark-${node.id}`, url: node.url, title: node.title ?? '', folderPath, createdAt: Date.now(), visitCount: 0 },
      });
      bookmarksEnqueued += 1;
    }

    const hist = await b.history.search({ text: '', maxResults: 5000, startTime: 0 });
    let historyEnqueued = 0;
    for (const h of hist as Array<{ url?: string; title?: string; lastVisitTime?: number }>) {
      if (!h.url) continue;
      const { canonicalUrl } = canonicalize(h.url);
      if (await items.getByCanonicalUrl(canonicalUrl)) continue;
      await jobs.enqueue({
        type: 'index-history',
        payload: { id: `history-${canonicalUrl}`, url: h.url, title: h.title ?? h.url, createdAt: h.lastVisitTime ?? Date.now(), lastVisitAt: h.lastVisitTime ?? Date.now(), visitCount: 1 },
      });
      historyEnqueued += 1;
    }

    const tabs = await b.tabs.query({});
    let tabsEnqueued = 0;
    for (const t of tabs as Array<{ id?: number; url?: string; title?: string }>) {
      if (!t.url || !/^https?:/i.test(t.url)) continue;
      await jobs.enqueue({
        type: 'index-tab',
        payload: { id: `tab-${t.id}-${t.url}`, url: t.url, title: t.title ?? t.url, createdAt: Date.now(), visitCount: 0 },
      });
      tabsEnqueued += 1;
    }

    await meta.set(META_KEYS.LAST_BULK_PASS_AT, Date.now());
    log.info(`bulk pass enqueued: ${bookmarksEnqueued} bookmarks, ${historyEnqueued} history, ${tabsEnqueued} tabs`);
  }
  ```

- [ ] **Step 3: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 4: Commit**

  ```
  feat(indexer): one-shot bulk pass over bookmarks/history/tabs on first install

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 18: `src/indexer/alarms.ts` — nightly LRU sweep alarm

**Files:**
- Create: `src/indexer/alarms.ts`, `test/unit/indexer/alarms.test.ts`

**Interfaces:**
- Consumes: `browser.alarms` (platform), `jobs.enqueue` (Task 8).
- Produces: `installAlarms(b?)`. Alarm name constant `LRU_SWEEP_ALARM = 'lru-sweep'`.
- Depends on: Task 8.

- [ ] **Step 1: Failing test at `test/unit/indexer/alarms.test.ts`**

  ```ts
  import { describe, it, expect, vi } from 'vitest';
  import { installAlarms, LRU_SWEEP_ALARM } from '../../../src/indexer/alarms.js';
  import { jobs } from '../../../src/storage/jobs.js';

  function fakeBrowser() {
    const listeners: Array<(a: { name: string }) => void> = [];
    return {
      _fire: (name: string) => listeners.forEach((f) => f({ name })),
      alarms: {
        create: vi.fn(),
        get: vi.fn(async (_name: string) => undefined),
        onAlarm: { addListener: (f: (a: { name: string }) => void) => listeners.push(f) },
      },
    };
  }

  describe('alarms', () => {
    it('creates lru-sweep alarm exactly once', async () => {
      const b = fakeBrowser();
      await installAlarms(b as unknown as Parameters<typeof installAlarms>[0]);
      await installAlarms(b as unknown as Parameters<typeof installAlarms>[0]);
      expect(b.alarms.create).toHaveBeenCalledTimes(1);
      expect(b.alarms.create).toHaveBeenCalledWith(LRU_SWEEP_ALARM, { periodInMinutes: 24 * 60 });
    });

    it('enqueues lru-sweep job on alarm', async () => {
      const b = fakeBrowser();
      await installAlarms(b as unknown as Parameters<typeof installAlarms>[0]);
      b._fire(LRU_SWEEP_ALARM);
      await new Promise((r) => queueMicrotask(() => r(undefined)));
      const pending = await jobs.pending();
      expect(pending[0].type).toBe('lru-sweep');
    });
  });
  ```

- [ ] **Step 2: Implement `src/indexer/alarms.ts`**

  ```ts
  import { browser as defaultBrowser } from '../platform/index.js';
  import { jobs } from '../storage/jobs.js';
  import { log } from '../shared/log.js';

  type Browser = typeof defaultBrowser;

  export const LRU_SWEEP_ALARM = 'lru-sweep';

  let installed = false;

  export async function installAlarms(b: Browser = defaultBrowser): Promise<void> {
    if (installed) return;
    installed = true;
    const existing = await b.alarms.get(LRU_SWEEP_ALARM);
    if (!existing) b.alarms.create(LRU_SWEEP_ALARM, { periodInMinutes: 24 * 60 });
    b.alarms.onAlarm.addListener(async (alarm) => {
      if (alarm.name !== LRU_SWEEP_ALARM) return;
      await jobs.enqueue({ type: 'lru-sweep', payload: {} });
    });
    log.info('alarms installed');
  }
  ```

- [ ] **Step 3: Run tests, lint, typecheck**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck
  ```

- [ ] **Step 4: Commit**

  ```
  feat(indexer): nightly LRU sweep alarm enqueues lru-sweep jobs

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 19: Debug RPC `debug:getAllItems` + popup dump

**Files:**
- Create: `src/background/debug-rpc.ts`, `test/unit/background/debug-rpc.test.ts`
- Modify: `src/ui/popup/main.ts`, `src/ui/popup/index.html`, `src/ui/popup/styles.css`

**Interfaces:**
- Consumes: `registerHandler` (Phase 0 `src/background/rpc.ts`), `items` (Task 6), `rpc` (Phase 0 `src/ui/shared/rpc.ts`).
- Produces: `registerDebugHandlers()` on background side; popup renders per-source counts + first 5 titles.
- Depends on: Task 6.

**Reminder:** keep the existing `ping` handler — size-gate smoke tests depend on it.

- [ ] **Step 1: Failing test at `test/unit/background/debug-rpc.test.ts`**

  ```ts
  import { describe, it, expect, vi } from 'vitest';

  vi.mock('../../../src/platform/index.js', () => ({
    browser: {
      runtime: { onMessage: { addListener: vi.fn() } },
    },
  }));

  import { registerDebugHandlers, DEBUG_GET_ALL_ITEMS } from '../../../src/background/debug-rpc.js';
  import { items } from '../../../src/storage/items.js';

  describe('debug:getAllItems', () => {
    it('returns first 20 items + per-source counts', async () => {
      await items.upsert({ id: 'a', source: 'bookmark', url: 'https://a.com/', title: 'A', createdAt: 1, visitCount: 0 });
      await items.upsert({ id: 'b', source: 'history', url: 'https://b.com/', title: 'B', createdAt: 1, visitCount: 0 });
      await items.upsert({ id: 'c', source: 'tab', url: 'https://c.com/', title: 'C', createdAt: 1, visitCount: 0 });
      const handlers = new Map<string, (...a: unknown[]) => Promise<unknown>>();
      registerDebugHandlers((name, fn) => { handlers.set(name, fn); });
      const result = await handlers.get(DEBUG_GET_ALL_ITEMS)!() as { items: unknown[]; counts: Record<string, number> };
      expect(result.items.length).toBe(3);
      expect(result.counts).toEqual({ bookmark: 1, history: 1, tab: 1 });
    });
  });
  ```

- [ ] **Step 2: Implement `src/background/debug-rpc.ts`**

  ```ts
  import { items } from '../storage/items.js';

  export const DEBUG_GET_ALL_ITEMS = 'debug:getAllItems';

  export type DebugDump = {
    items: Array<{ id: string; source: string; title: string; canonicalUrl: string }>;
    counts: { bookmark: number; history: number; tab: number };
  };

  type RegisterFn = (method: string, handler: (...args: unknown[]) => Promise<unknown>) => void;

  export function registerDebugHandlers(register: RegisterFn): void {
    register(DEBUG_GET_ALL_ITEMS, async (): Promise<DebugDump> => {
      const [bookmark, history, tab, all] = await Promise.all([
        items.count('bookmark'), items.count('history'), items.count('tab'),
        items.query({ limit: 20 }),
      ]);
      return {
        items: all.map((r) => ({ id: r.id, source: r.source, title: r.title, canonicalUrl: r.canonicalUrl })),
        counts: { bookmark, history, tab },
      };
    });
  }
  ```

- [ ] **Step 3: Update `src/ui/popup/index.html`**

  Add inside `<main id="app">` after the existing status paragraph:

  ```html
  <section id="debug">
    <p id="counts">…</p>
    <ul id="titles"></ul>
  </section>
  ```

- [ ] **Step 4: Update `src/ui/popup/main.ts`**

  ```ts
  import { rpc } from '../shared/rpc.js';
  import type { DebugDump } from '../../background/debug-rpc.js';

  async function boot() {
    const status = document.getElementById('status');
    const counts = document.getElementById('counts');
    const titles = document.getElementById('titles');
    if (!status || !counts || !titles) return;
    try {
      const reply = await rpc<string>('ping');
      status.textContent = reply;
      const dump = await rpc<DebugDump>('debug:getAllItems');
      counts.textContent = `bookmarks: ${dump.counts.bookmark}  history: ${dump.counts.history}  tabs: ${dump.counts.tab}`;
      titles.innerHTML = '';
      for (const item of dump.items.slice(0, 5)) {
        const li = document.createElement('li');
        li.textContent = `[${item.source}] ${item.title}`;
        titles.appendChild(li);
      }
    } catch (err) {
      status.textContent = `error: ${(err as Error).message}`;
    }
  }

  void boot();
  ```

- [ ] **Step 5: Update `src/ui/popup/styles.css`** — append minimal styling:

  ```css
  #debug { margin-top: 0.75rem; font-size: 0.85rem; }
  #titles { padding-left: 1.25rem; margin: 0.25rem 0 0; }
  #titles li { line-height: 1.3; }
  ```

- [ ] **Step 6: Run tests, lint, typecheck, build, check:size**

  ```bash
  pnpm test && pnpm lint && pnpm typecheck && pnpm build && pnpm check:size
  ```

- [ ] **Step 7: Commit**

  ```
  feat(background): debug:getAllItems RPC + popup dump of counts and first five titles

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 20: Wire everything into `src/background/index.ts`

**Files:**
- Modify: `src/background/index.ts`
- Create: `test/unit/background/wiring.test.ts`

**Interfaces:**
- Consumes: `installBookmarksListeners` (Task 14), `installHistoryListeners` (Task 15), `installTabsListeners` (Task 16), `runBulkPassIfNeeded` (Task 17), `installAlarms` (Task 18), `startIndexerLoop` (Task 13), `registerDebugHandlers` (Task 19), Phase 0 `registerHandler`/`startRpcServer`.
- Produces: single guarded `bootstrap()` that runs all installers exactly once per module load.
- Depends on: Tasks 13, 14, 15, 16, 17, 18, 19.

- [ ] **Step 1: Failing wiring test at `test/unit/background/wiring.test.ts`**

  ```ts
  import { describe, it, expect, vi } from 'vitest';

  const install = {
    bookmarks: vi.fn(), history: vi.fn(), tabs: vi.fn(),
    alarms: vi.fn(async () => {}), bulk: vi.fn(async () => {}),
    loop: vi.fn(), debug: vi.fn(),
  };

  vi.mock('../../../src/indexer/producers/bookmarks.js', () => ({ installBookmarksListeners: install.bookmarks }));
  vi.mock('../../../src/indexer/producers/history.js', () => ({ installHistoryListeners: install.history }));
  vi.mock('../../../src/indexer/producers/tabs.js', () => ({ installTabsListeners: install.tabs }));
  vi.mock('../../../src/indexer/alarms.js', () => ({ installAlarms: install.alarms, LRU_SWEEP_ALARM: 'lru-sweep' }));
  vi.mock('../../../src/indexer/bulk-pass.js', () => ({ runBulkPassIfNeeded: install.bulk }));
  vi.mock('../../../src/indexer/worker-loop.js', () => ({ startIndexerLoop: install.loop }));
  vi.mock('../../../src/background/debug-rpc.js', () => ({ registerDebugHandlers: install.debug, DEBUG_GET_ALL_ITEMS: 'debug:getAllItems' }));
  vi.mock('../../../src/platform/index.js', () => ({
    browser: {
      runtime: { onInstalled: { addListener: vi.fn() }, onStartup: { addListener: vi.fn() }, onMessage: { addListener: vi.fn() } },
    },
  }));

  describe('background bootstrap', () => {
    it('installs each subsystem exactly once', async () => {
      await import('../../../src/background/index.js');
      expect(install.bookmarks).toHaveBeenCalledTimes(1);
      expect(install.history).toHaveBeenCalledTimes(1);
      expect(install.tabs).toHaveBeenCalledTimes(1);
      expect(install.alarms).toHaveBeenCalledTimes(1);
      expect(install.loop).toHaveBeenCalledTimes(1);
      expect(install.debug).toHaveBeenCalledTimes(1);
    });
  });
  ```

- [ ] **Step 2: Rewrite `src/background/index.ts`**

  ```ts
  import { browser } from '../platform/index.js';
  import { log } from '../shared/log.js';
  import { registerHandler, startRpcServer } from './rpc.js';
  import { installBookmarksListeners } from '../indexer/producers/bookmarks.js';
  import { installHistoryListeners } from '../indexer/producers/history.js';
  import { installTabsListeners } from '../indexer/producers/tabs.js';
  import { installAlarms } from '../indexer/alarms.js';
  import { runBulkPassIfNeeded } from '../indexer/bulk-pass.js';
  import { startIndexerLoop } from '../indexer/worker-loop.js';
  import { registerDebugHandlers } from './debug-rpc.js';

  let started = false;

  function bootstrap(): void {
    if (started) return;
    started = true;

    registerHandler('ping', async () => 'pong');
    registerDebugHandlers(registerHandler);
    startRpcServer();

    installBookmarksListeners();
    installHistoryListeners();
    installTabsListeners();
    void installAlarms();

    startIndexerLoop();

    log.info('background bootstrapped');
  }

  browser.runtime.onInstalled.addListener(() => {
    log.info('installed');
    void runBulkPassIfNeeded();
  });
  browser.runtime.onStartup?.addListener?.(() => {
    log.info('startup');
    void runBulkPassIfNeeded();
  });

  bootstrap();
  ```

- [ ] **Step 3: Full CI pipeline**

  ```bash
  pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm package && pnpm check:size
  ```

- [ ] **Step 4: Commit**

  ```
  feat(background): wire producers, alarms, bulk pass, indexer loop, and debug RPC on load

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Phase 1 Acceptance (verify before declaring Phase 1 done)

- [ ] `pnpm install && pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm package && pnpm check:size` succeeds on a fresh clone — **all `pnpm` scripts green on CI**.
- [ ] Fresh install triggers the initial title-only bulk pass over bookmarks + recent history + open tabs; progress logged via `log.info`.
- [ ] `bookmarks.onCreated/Changed/Removed/Moved`, `history.onVisited`, `tabs.onUpdated/Removed` produce the expected IDB changes (verified by integration tests with `fake-indexeddb` and a deterministic fake model).
- [ ] Killing the service worker mid-job (Chromium DevTools "Stop") and re-triggering: the job resumes with a new lease, no duplicate writes, no lease deadlock.
- [ ] Nightly LRU sweep alarm registers exactly once and enqueues `lru-sweep` jobs that prune orphan vectors.
- [ ] `snippet-opportunistic`, `autotag`, and `reembed` job types remain **NotImplemented('Phase 3+')** — no accidental Phase 3+ scope.
- [ ] Popup debug dump shows the three source counts and the first five titles.
- [ ] **Manual browser load-unpacked shows a non-empty popup debug dump after ≤ 30 s** on a profile with existing bookmarks / history / open tabs — both `dist/chromium/` (Chromium) and `dist/firefox/` (Firefox).
- [ ] CI green on the branch.

