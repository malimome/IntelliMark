# IntelliMark v2 Phase 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Land snippet capture (opportunistic + bulk crawl), full storage introspection, export/import, and the side panel. Ship as `v2.1.0`.

**Architecture:** Snippets flow through a new set of indexer jobs (`snippet-extract`) driven by two producers — opportunistic (tabs.onUpdated) and bulk-crawl (throttled 1/1.5s with a resume cursor). Extraction runs in a file-based content script (Readability wrapper) so strict-CSP sites don't break. Each snippet is chunked into ~512-token windows, embedded, and the best-scoring window's vector replaces the item's representative. Storage tab gains per-source byte charts, rebuild buttons, and Export/Import. Side panel is a new surface abstracted per platform (`chrome.sidePanel` / `browser.sidebarAction`) showing top-5 semantically similar items on tab dwell.

**Tech Stack:** TypeScript strict · esbuild · fake-indexeddb + Vitest · happy-dom · MiniSearch (already in) · Mozilla Readability (new; `@mozilla/readability`) · webextension-polyfill.

## Global Constraints

- All browser API access via `src/platform/`. No `chrome.*`/`browser.*` outside.
- Optional `<all_urls>` permission is requested only when the user enables snippet capture, and revoked when they disable it or clear all data.
- Snippet capture is off by default.
- Content scripts are file-based (`chrome.scripting.executeScript({files})`), never inline (`func`), so CSP-strict sites accept them.
- Bulk crawl rate limit: **max 1 URL per 1.5 s**, backoff on 429/5xx with jitter, permanent failure marks `snippetStatus: 'unfetchable'`.
- Per-item snippet text capped at **8 KB** raw text (post-extraction, post-cleanup).
- Chunk window: **~512 tokens**, approximated by 2000 characters (fast, no tokenizer round-trip).
- Bundle budgets unchanged: background < 100 KB gz, popup < 50, options < 60. New sidepanel bundle: < 40 KB gz.
- Zero new runtime deps except `@mozilla/readability` (~30 KB gz — content-script only, does NOT count against background budget because it's injected into the page).
- Commit trailer: `Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>`
- `SCHEMA_VERSION` bumps ONLY if we add a new store; migrations must be integration-tested.

## File structure

New:
- `src/platform/permissions.ts` — `requestAllUrls()`, `removeAllUrls()`, `hasAllUrls()`.
- `src/platform/sidebar.ts` — `openSidebar()`, `setContext(url)`, `onOpenListener()`. Chromium: `chrome.sidePanel`. Firefox: `browser.sidebarAction`.
- `src/indexer/extract.ts` — pure function wrapping Readability output → `{title, text, byline?, excerpt?, siteName?}`.
- `src/indexer/chunker.ts` — `chunkText(text, {maxChars=2000, overlap=200}) → string[]`.
- `src/indexer/content-script/readability.js` — bundled Mozilla Readability + our shim that posts `{type:'extract-result', payload}` to background.
- `src/indexer/content-script/snippet.js` — the injected shim (just calls readability.js's global and posts).
- `src/indexer/producers/opportunistic-snippet.ts` — on `tabs.onUpdated(complete)` if URL matches an un-snippeted bookmark AND snippet-capture is enabled, injects the CS and enqueues `snippet-extract`.
- `src/indexer/producers/bulk-crawl.ts` — throttled offline fetcher; resume cursor in `meta`.
- `src/indexer/snippet-handler.ts` — handles `snippet-extract` jobs: cleans, chunks, embeds each chunk, writes best chunk vector + 8 KB raw text to `snippets` store, sets `snippetStatus: 'ok'`.
- `src/background/export.ts` — `dumpProfile()` and `loadProfile(bundle)`.
- `src/ui/sidepanel/{index.html, main.ts, styles.css}` — 5-similar-items view.
- `src/ui/options/sections/snippet-capture.ts` — new options section (opportunistic toggle, bulk button, progress).
- Tests under `test/unit/{platform, indexer, ui/options, ui/sidepanel, background}/…`

Modified:
- `manifests/chromium.json` — add `"optional_host_permissions": ["<all_urls>"]`, `"side_panel": {"default_path": "ui/sidepanel/index.html"}`.
- `manifests/firefox.json` — add `"optional_permissions": ["<all_urls>"]`, `"sidebar_action": {"default_panel": "ui/sidepanel/index.html", "default_title": "IntelliMark"}`.
- `src/storage/db.ts` — add `snippets` store index `by-status`; add `crawl-cursor` meta key. Bump `SCHEMA_VERSION` if we add stores. (Current schema already has `snippets` — verify before bumping.)
- `src/storage/snippets.ts` — extend with `count()` (already added T15), `getByItemId(id)`, `upsert({itemId, text, chunkCount, bestVectorHash, extractedAt, status})`.
- `src/storage/meta.ts` — new keys: `SNIPPET_ENABLED`, `SNIPPET_OPPORTUNISTIC_ENABLED`, `CRAWL_CURSOR`, `CRAWL_PROGRESS` (json blob).
- `src/shared/rpc-protocol.ts` — new RPCs: `snippet-set-enabled`, `snippet-get-status`, `crawl-start`, `crawl-pause`, `crawl-cancel`, `crawl-progress`, `rebuild-lex`, `rebuild-vectors`, `clear-history-index`, `export-profile`, `import-profile`, `sidebar-context`.
- `src/background/index.ts` — bootstrap: register new handlers, wire opportunistic snippet producer, expose sidebar context updates.
- `src/background/settings.ts` — `clearAll` also calls `permissions.removeAllUrls()`.
- `src/ui/options/main.ts` — mount snippet-capture section, mount extended storage section.
- `src/ui/options/sections/storage.ts` — extend to add per-source byte bars and 4 rebuild/export/import buttons.
- `build/esbuild.config.mjs` — bundle content scripts + sidepanel entry; copy Readability into content-script bundle; add sidepanel to STATIC_COPIES.
- `package.json` — add `@mozilla/readability` runtime dep, `test:eval` unchanged; version left at `2.0.0-beta.1` (bumped in T15).

---

## Task list (15 tasks)

### Task 1 — Permissions wrapper

**Files:** create `src/platform/permissions.ts`, `test/unit/platform/permissions.test.ts`.

**Interfaces produced:**
```ts
export async function hasAllUrls(): Promise<boolean>;
export async function requestAllUrls(): Promise<boolean>; // returns granted
export async function removeAllUrls(): Promise<boolean>;
```

**Behaviour:** Thin wrapper over `browser.permissions.contains/request/remove` with `origins: ['<all_urls>']`. Handle rejected user prompt → returns `false`, does NOT throw. Chromium quirk: `request` MUST be called from a user-gesture handler; document via jsdoc — this constraint is enforced by the caller (Options page click handler).

**Manifest changes:** chromium `optional_host_permissions: ["<all_urls>"]`; firefox `optional_permissions: ["<all_urls>"]`.

**Tests:** contains true → hasAllUrls true; request granted; request denied; remove path. Mock `browser.permissions.*`.

### Task 2 — Content extraction

**Files:** create `src/indexer/extract.ts`, `test/unit/indexer/extract.test.ts`. Add runtime dep `@mozilla/readability`.

**Interfaces produced:**
```ts
export type Extracted = { title: string; text: string; byline?: string; excerpt?: string; siteName?: string };
export function extractFromDocument(doc: Document, url: string): Extracted | null;
export function cleanExtractedText(raw: string, capBytes = 8 * 1024): string;
```

**Behaviour:** `extractFromDocument` runs `new Readability(doc).parse()`; returns null if Readability yields no article. `cleanExtractedText` collapses whitespace, drops nav/menu boilerplate patterns, trims to `capBytes` UTF-8 bytes on a word boundary.

**Tests:** happy-dom-seeded HTML with `<article>` extracts a title + text; nav-heavy shell returns null; cleanExtractedText trims and normalises; UTF-8 byte cap respects multi-byte boundaries.

### Task 3 — Chunker

**Files:** create `src/indexer/chunker.ts`, `test/unit/indexer/chunker.test.ts`.

**Interfaces produced:**
```ts
export type Chunk = { text: string; startOffset: number; endOffset: number };
export function chunkText(text: string, opts?: {maxChars?: number; overlap?: number}): Chunk[];
```

**Behaviour:** default `maxChars=2000`, `overlap=200`. Chunks are cut on sentence boundaries when possible (`.!?` followed by whitespace); if no boundary within `maxChars ± 200`, hard-cut. Overlap is character-count of trailing text carried into next chunk. Return `[]` for empty input.

**Tests:** short text → 1 chunk; long text splits at boundaries; overlap present between adjacent chunks; hard-cut for no-boundary text.

### Task 4 — Content-script bundle

**Files:** create `src/indexer/content-script/readability.js` (bundle wrapper), `src/indexer/content-script/snippet.js` (injection entrypoint). Modify `build/esbuild.config.mjs`.

**Behaviour:** `snippet.js` is the file passed to `chrome.scripting.executeScript({files:['content-script/snippet.js']})`. It imports Readability (bundled into a single file at build time), calls `extractFromDocument(document, location.href)` (using a copy of T2's function inlined into the CS bundle so the CS is self-contained), and posts `{type:'extract-result', payload: Extracted|null}` back via `chrome.runtime.sendMessage`. The `snippet-extract` job handler correlates the result to the pending job.

**esbuild:** add a separate build entry for `src/indexer/content-script/snippet.js` → `dist/*/content-script/snippet.js` as IIFE (no module type; content scripts are classic scripts). Do NOT include this bundle's size in background budget checks.

**Tests:** an integration test uses happy-dom to load the snippet.js output, mock `chrome.runtime.sendMessage`, seed a DOM, and verify the extract-result message shape.

### Task 5 — Snippet handler

**Files:** create `src/indexer/snippet-handler.ts`, `test/unit/indexer/snippet-handler.test.ts`. Modify `src/storage/snippets.ts`, `src/storage/meta.ts`, `src/indexer/handlers.ts`.

**Interfaces produced:**
```ts
export type SnippetJob = { itemId: string; url: string };
export async function handleSnippetExtract(job: SnippetJob, extracted: Extracted | null): Promise<{status:'ok'|'unfetchable'; chunkCount:number}>;
```

**Behaviour:** For `extracted === null` → snippets.upsert with `status:'unfetchable'`, return. Else clean text, chunk, embed each chunk via `router.embedIndex`, score each against a synthetic "self" query (or just use chunk length as a proxy) — actually keep it simple: pick the FIRST chunk's embedding as representative (Phase 4 can improve). Store `{itemId, text: cleaned, chunkCount, bestVectorHash, extractedAt: Date.now(), status:'ok'}`. Update the item's `vectorHash` to point to bestVectorHash. Add the cleaned text to the lex singleton via `lex.add({id: itemId, title: item.title, url: item.url, tags: item.tags})` — actually the lex only takes `title/url/tags`; extend `LexIndex` to accept an optional `text` field and index it under a new `text` field for phrase hits. Update T3-phase-2 lex signature accordingly (backward-compatible).

**Tests:** null-extracted → status `unfetchable`; happy path → chunks stored, vectorHash updated, snippet text in lex.

### Task 6 — Opportunistic snippet producer

**Files:** create `src/indexer/producers/opportunistic-snippet.ts`, `test/unit/indexer/producers/opportunistic-snippet.test.ts`.

**Interfaces produced:**
```ts
export function installOpportunisticSnippet(): void;
```

**Behaviour:** On `browser.tabs.onUpdated(status==='complete')`:
1. Check meta `SNIPPET_ENABLED === true` AND `SNIPPET_OPPORTUNISTIC_ENABLED === true`; else skip.
2. Check `hasAllUrls()`; else skip.
3. `items.getByCanonicalUrl(canonicalize(tab.url).canonicalUrl)`; skip if no matching bookmark OR item already has `snippetStatus === 'ok'`.
4. Execute `chrome.scripting.executeScript({target:{tabId}, files:['content-script/snippet.js']})`. Register a one-shot `runtime.onMessage` listener that resolves when the extract-result arrives; timeout at 5s.
5. Call `handleSnippetExtract`.

**Tests:** integration test with mocked platform+storage; enable + no permission → skip; enable + no matching item → skip; happy path → handler called with extracted result.

### Task 7 — Bulk crawl producer

**Files:** create `src/indexer/producers/bulk-crawl.ts`, `test/unit/indexer/producers/bulk-crawl.test.ts`.

**Interfaces produced:**
```ts
export type CrawlProgress = { done: number; total: number; currentUrl?: string; status: 'idle'|'running'|'paused'|'cancelling' };
export const bulkCrawl: {
  start(): Promise<void>;
  pause(): Promise<void>;
  cancel(): Promise<void>;
  getProgress(): Promise<CrawlProgress>;
};
```

**Behaviour:** On `start()`:
1. If already running → no-op.
2. Load resume cursor from meta `CRAWL_CURSOR` (an item id); build the queue by scanning `items` (bookmarks only, `snippetStatus !== 'ok' && !== 'unfetchable'`).
3. Loop: `await sleep(1500 - (elapsedSinceLast))` between fetches. For each item:
   - `fetch(item.url, {redirect:'follow', signal})`. Timeout 15s.
   - If 429/5xx → exponential backoff (2s, 5s, 12s) with ±20% jitter, max 3 tries.
   - On success: parse HTML via `new DOMParser`, `extractFromDocument`, `handleSnippetExtract`.
   - On permanent failure: `snippets.upsert({status:'unfetchable'})`.
   - Persist cursor after each item.
   - Broadcast progress via `runtime.sendMessage({type:'crawl-progress', progress})` for the Options page.
4. `pause()` / `cancel()` set flags; loop checks between items. `cancel()` clears the cursor.

**Tests:** mock fetch + timers; start on 3-item queue → all fetched; 429 → retry; cancel mid-run stops loop and clears cursor; pause resumes from correct index.

### Task 8 — Options: Snippet capture section + Delete-all revokes permission

**Files:** create `src/ui/options/sections/snippet-capture.ts`, `test/unit/ui/options/snippet-capture.test.ts`. Modify `src/ui/options/main.ts` (mount), `src/background/settings.ts` (clearAll calls removeAllUrls).

**Behaviour:** Two toggles + one button + progress bar.
- Main "Snippet capture" toggle: on-click → if OFF: setEnabled(true) → requestAllUrls; if granted, meta.set enabled=true; else revert. If ON: removeAllUrls + meta.set enabled=false.
- Sub-toggle "Opportunistic" (disabled when main is off).
- "Bulk crawl now" button → `rpc('crawl-start')`.
- Live progress via `runtime.onMessage({type:'crawl-progress'})` OR polling `crawl-progress` RPC every 1s while status ≠ idle.
- Pause/Cancel buttons appear while running.

**Tests:** enable flow triggers requestAllUrls; denial reverts toggle; disable revokes permission; crawl buttons call correct RPCs; progress updates render.

### Task 9 — Options: Storage section expansion

**Files:** modify `src/ui/options/sections/storage.ts`, `test/unit/ui/options/storage.test.ts`. Add RPCs to `src/background/settings.ts` + `src/shared/rpc-protocol.ts`.

**New RPCs:**
- `storage-usage-detailed` → `{bySource: Record<Source, {items:number; bytes:number}>; totalBytes:number; budgetBytes:number}`
- `rebuild-lex` — clears lex singleton and re-adds all items.
- `rebuild-vectors` — enqueues `re-embed` job per item.
- `clear-history-index` — deletes all items with `source==='history'` and their vectors/snippets.

**UI:** existing 3-bar chart replaced by a per-source stacked bar (bytes), with source labels. 4 buttons: "Rebuild lexical index" (immediate), "Rebuild all embeddings" (confirm), "Clear history index" (confirm), and a placeholder for "Export"/"Import" (wired in T10). Confirms use the double-click pattern from T15.

**Tests:** RPC handlers do the right store mutations; UI renders bars proportional to bytes; each button calls the correct RPC after confirm.

### Task 10 — Export / Import

**Files:** create `src/background/export.ts`, `test/unit/background/export.test.ts`. Extend Storage section with Export/Import controls (`src/ui/options/sections/storage.ts` + tests).

**Interfaces produced:**
```ts
export type ExportManifest = {
  version: 1;
  modelId: string;
  modelVersion: string;
  exportedAt: number;
  counts: { items:number; vectors:number; snippets:number };
};
export type ExportBundle = { manifest: ExportManifest; itemsJson: string; vectorsB64: string; snippetsJson: string };
export async function dumpProfile(): Promise<ExportBundle>;
export type ImportReport = { added:number; skipped:number; staleModel:boolean };
export async function loadProfile(bundle: ExportBundle): Promise<ImportReport>;
```

**Behaviour:** Dump = read all items, vectors (base64), snippets, embed model id from CONFIG. Load = parse manifest; if `modelId !== CONFIG.MODEL_ID` set `staleModel:true` and enqueue one `re-embed` job per item. Idempotent per-id (skip existing).

**UI:** "Export" button downloads a single `.json` blob (bundle is one JSON with `vectorsB64` inline — plan says "base64 in JSON acceptable at this scale"). "Import" opens a file picker, reads JSON, calls `loadProfile`, shows counts + stale-model warning.

**Tests:** dump then load into a fresh IDB reproduces item counts; model mismatch flag surfaces; skip on existing id.

### Task 11 — Sidebar platform abstraction + UI shell

**Files:** create `src/platform/sidebar.ts`, `src/ui/sidepanel/{index.html, main.ts, styles.css}`, `test/unit/platform/sidebar.test.ts`, `test/unit/ui/sidepanel/main.test.ts`. Modify manifests.

**Interfaces produced (`src/platform/sidebar.ts`):**
```ts
export function isSidebarAvailable(): boolean;
export async function openSidebar(): Promise<void>;
```

**Manifests:** chromium adds `side_panel: {default_path: "ui/sidepanel/index.html"}`; firefox adds `sidebar_action: {default_panel: "ui/sidepanel/index.html", default_title: "IntelliMark"}`.

**Sidepanel UI:** minimal — a heading "Related to this page" and a `<ul>` that shows up to 5 items. Fed by a new RPC `sidebar-similar(url) → RankedResult[]`.

**Tests:** sidebar-similar RPC handler: for a URL, `items.getByCanonicalUrl`, use its vector as the query vector, call `scoreCandidates` against a scan of other items, return top-5 excluding the input item. UI test: mocks RPC, renders list.

### Task 12 — Sidebar context updates (5s dwell debounce)

**Files:** create `src/background/sidebar-context.ts`, `test/unit/background/sidebar-context.test.ts`. Wire in bootstrap.

**Behaviour:** On `tabs.onUpdated(complete)` or `tabs.onActivated`, start a 5s debounce; if the active tab's URL is stable for 5s, `sidebar.setContext(url)` broadcasts a message the sidepanel picks up to re-fetch similar items. Feature-gated on `SIDEBAR_ENABLED` meta key (default false).

**Tests:** fake-timer test: onUpdated → wait 4s → new update resets debounce; wait full 5s → context message sent.

### Task 13 — Schema migration (only if needed)

**Files:** modify `src/storage/db.ts` if a new store or index is added; `test/integration/schema-migration.test.ts` (new).

**Behaviour:** If Phase 3 adds a new IDB store (e.g. `sidebar-cache`) or a new index (`snippets.by-status`), bump `SCHEMA_VERSION` from N → N+1 and add the `onupgradeneeded` branch. Otherwise this task is a no-op — verify by comparing the store list before/after.

**Tests:** open a fake-idb at version N with dummy data → re-open at N+1 → assert new indexes exist and old data is intact.

### Task 14 — Recall improvement check (eval extension)

**Files:** extend `test/eval/seed.ts`, `test/eval/golden.json` with ~20 snippet-sensitive queries; update `test/eval/baseline.json`.

**Behaviour:** Add 20 pairs where the answer is only findable via snippet text (e.g. query "PostgreSQL SERIALIZABLE isolation" matches an item whose title is just "postgres docs" but snippet contains SERIALIZABLE). Seed helper pre-populates snippets store with hand-authored text for those items. Confirm baseline recall stays ≥ prior — this is the beta acceptance for snippets.

**Tests:** `pnpm test:eval` runs; baseline updated.

### Task 15 — Release v2.1.0

**Files:** modify `package.json`, `manifests/chromium.json`, `manifests/firefox.json`. Create `docs/release-notes/v2.1.0.md`.

**Behaviour:** Bump `2.0.0-beta.1` → `2.1.0-beta.1` in package.json; chromium manifest `version: 2.1.0` + `version_name: 2.1.0-beta.1`; firefox `version: 2.1.0`. Release notes cover Phase 3 features.

---

## Phase 3 Acceptance

- `pnpm lint && pnpm typecheck && pnpm test && pnpm test:eval && pnpm build && pnpm package && pnpm check:size` green on both targets.
- Snippet capture enabled + 100 seeded bookmarks → recall@5 measurably improves on the snippet-sensitive slice.
- Snippet capture OFF → zero outbound fetches from bookmark URLs (verified via a spy).
- Optional permission prompt only appears on user click; denial keeps toggle off.
- Bulk crawl survives simulated browser restart (cursor persistence integration test).
- Export → clearAll → Import restores counts.
- clearAll revokes `<all_urls>`.
- Sidebar renders top-5 similar items after 5 s dwell.

## Self-review

1. **Spec coverage:** Every Phase 3 deliverable in the master plan §3 maps to a task (permissions T1; extract/chunker T2+T3; content-script T4; opportunistic + bulk producers T5+T6+T7; snippet handler T5; Options snippet section + Delete-all revoke T8; Options storage expansion T9; export/import T10; sidebar T11+T12; schema migration T13; recall check T14; release T15).
2. **Type consistency:** `Extracted`, `Chunk`, `CrawlProgress`, `ExportBundle`, `ImportReport`, `SnippetJob` names used identically across tasks.
3. **Ordering:** T1 → T8. T2+T3 → T4 → T5 → T6/T7. T5 → T9 (snippet counts). T10 → T15. T11 → T12. T14 depends on T5/T6.
4. **Constraint check:** background gains ~15 KB (bulk crawl, sidebar-context, export) — comfortable at 36→~55 KB. Content-script bundle is separate. Sidepanel new bundle target < 40 KB.
5. **Placeholder scan:** every task lists exact files + interfaces + tests. No TBDs.
