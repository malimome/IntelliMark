# IntelliMark v2 — Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to execute this plan task-by-task.
> This is a **light plan** — task briefs give file paths, interfaces, test summary, and acceptance. Implementer subagents pick the exact TDD steps via their skill.

**Goal:** Ship v2.0.0-beta.1 — user installs the extension, runs onboarding, searches bookmarks/tabs/history via popup, and gets ranked results in < 100 ms hot path with correct switch-to-tab and filter DSL behavior.

**Architecture:** Layered query pipeline (rewrite → filters → candidates → embed → score → dedup → floor) inside the background service worker, exposed via RPCs to a live-search popup. IndexedDB `lex` store holds a serialized MiniSearch index kept in sync by the indexer worker loop. WASM SIMD dot-product for the semantic term with JS fallback. Popup, onboarding, and options ship as separate esbuild entries under budget. Eval harness + Playwright + web-ext E2E gate CI.

**Tech Stack:** TypeScript · IndexedDB · MiniSearch · @xenova/transformers (already wired) · WASM SIMD (hand-rolled or `wasm-feature-detect` + tiny custom kernel) · esbuild · Vitest · fake-indexeddb · Playwright (chromium) · web-ext (firefox) · MV3 service worker · Manifest v2 for firefox (already scaffolded by Phase 0)

## Global Constraints

Every task's brief implicitly includes these (verbatim from master plan):

- TypeScript everywhere; no direct `chrome.*`/`browser.*` outside `src/platform/`.
- All ML runs in `src/models/worker.ts`; other modules use `src/models/local.ts`.
- All IDB writes flow through the single-writer indexer worker loop with the 30 s lease / 10 s renewal pattern. **Query-side reads are direct** (no lease).
- `src/shared/config.ts` is the single source of truth for tunables.
- URL canonicalization on every ingest AND every query result.
- Baseline permissions unchanged from Phase 1 (`bookmarks`, `tabs`, `history`, `storage`, `alarms`, `omnibox`, `scripting`) — Phase 2 adds no host permissions.
- Remote model is never used for indexing. Phase 2 uses local model only (no remote query embedding until Phase 4).
- Zero telemetry. Local ring-buffer logger only.
- **Hot query path budget < 100 ms; cold path 200–500 ms.** Enforce via `performance.mark`.
- Eval harness gates CI. Regression > 5 % in recall@5 fails the build.
- Minor releases MUST NOT change IDB schema or embedding model.
- Bundle budgets (gz): popup < 50 KB, options < 60 KB, background < 100 KB.
- Default keyboard shortcut: unset; first-run wizard prompts. Never claim `Alt+Space`, `Ctrl+Shift+K`, `Ctrl+Shift+L`, `Cmd+Space`.
- Commit trailer: `Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>`

## Phase-2-specific settings (add to `src/shared/config.ts`)

```ts
export const QUERY_DEBOUNCE_MS = 80;
export const SCORE_FLOOR = 0.25;              // cosine
export const TIME_DECAY_HALFLIFE_DAYS = 30;
export const DEDUP_KEY: 'canonicalUrl' = 'canonicalUrl';
export const SCORE_WEIGHTS = Object.freeze({
  semantic: 1.00,
  lex: 0.60,
  title_prefix: 0.20,
  source: { bookmark: 0.15, tab: 0.10, history: 0.05 },
  recency: 0.20,
  domain_boost: 0.05,
});
export const TOP_DOMAINS_N = 8;
export const TOP_FOLDERS_N = 6;
export const GOLDEN_RECALL_TOLERANCE = 0.05;  // 5%
```

## File structure

New files (create):

- `src/query/rewrite.ts` — filler-word stripping, optional model expansion stub.
- `src/query/filters.ts` — parse `site:`, `in:`, `before:`, `after:`, `@tabs`/`@bookmarks`/`@history`, `tag:` from raw query.
- `src/query/time.ts` — parse `today`, `yesterday`, `last N days/weeks/months` into `{from, to}` ms.
- `src/query/candidates.ts` — IDB pre-filter via `items` indexes given parsed filters, returns candidate `Item[]`.
- `src/query/score.ts` — weighted hybrid scorer + per-factor tracing.
- `src/query/lex.ts` — MiniSearch runtime wrapper (build / search / serialize / deserialize).
- `src/query/engine.ts` — orchestrator; `search()` and `AbortController` cancellation.
- `src/query/dot-wasm.ts` — dot-product kernel loader (WASM SIMD + JS fallback).
- `src/query/assets/dot-simd.wasm` — checked in binary; generated once by `scripts/build-dot-wasm.mjs` (also new).
- `src/storage/lex.ts` — read/write serialized MiniSearch bytes to the `lex` store.
- `src/background/warm.ts` — model warm-up on `runtime.onStartup`.
- `src/background/omnibox.ts` — rewired handler using the engine.
- `src/background/migration.ts` — v1 legacy blob detection + rebuild banner state.
- `src/ui/popup/` — expanded: `search-box.ts`, `result-list.ts`, `filter-chips.ts`, `keyboard.ts`, `why-panel.ts`, `state.ts`. Existing `main.ts` becomes the composition root.
- `src/ui/onboarding/` — `index.html`, `main.ts`, `steps/{welcome,permissions,index,shortcut}.ts`, `styles.css`.
- `src/ui/options/` — `index.html`, `main.ts`, `sections/{model,sources,storage,search,privacy}.ts`, `styles.css`.
- `test/eval/golden.json` — 30 curated `{query, expectedIds[]}` pairs against a fixed seed profile.
- `test/eval/run.ts` — CLI that seeds a profile, runs queries, reports recall@5.
- `test/eval/seed.ts` — deterministic seeding helper (used by run.ts + E2E).
- `test/e2e/chromium/*.spec.ts` — Playwright specs.
- `test/e2e/firefox/run.mjs` — `web-ext run` harness that drives the same golden flow.
- `.github/workflows/eval.yml` — CI job for eval + E2E.
- `docs/release-notes/v2.0.0-beta.1.md` — release notes.

Modify:

- `build/esbuild.config.mjs` — add `src/ui/onboarding/main.ts` and `src/ui/options/main.ts` entries; wire `assets/` copy for `dot-simd.wasm` and `Xenova/all-MiniLM-L6-v2` (already lazy-loaded).
- `build/check-sizes.mjs` — add budgets: `ui/options/*.js` < 60 KB gz; onboarding uncapped (dev-only surface).
- `manifest.chromium.json` + `manifest.firefox.json` — add `options_ui`, `web_accessible_resources` for wasm, `omnibox` keyword `bts` (already present — verify).
- `src/background/index.ts` — wire `startRpcServer()`, register new RPC handlers, install omnibox + startup warm, run migration check.
- `src/indexer/handlers.ts` — after every `items.upsert`, also update MiniSearch index and persist via `storage/lex.ts` (piggyback on the same transaction).
- `src/shared/rpc-protocol.ts` — extend with `search`, `smart-open`, `open-in-background`, `top-domains`, `top-folders`, `migrate-rebuild`, `dismiss-banner`.
- `package.json` — add `minisearch`, `@playwright/test`, `web-ext`, `wasm-feature-detect`; add `test:eval`, `test:e2e:chromium`, `test:e2e:firefox` scripts; bump version to `2.0.0-beta.1` in Task 19.
- `README.md` — link to release notes.

---

## Task list (19 tasks)

Each task is one SDD dispatch. Tasks 1–7 are query-engine backend; 8 is background wiring; 9–13 are popup UI; 14 is onboarding; 15 is options; 16 is eval; 17–18 are E2E; 19 is release prep.

---

### Task 1 — Query rewrite

**Files:** create `src/query/rewrite.ts`, `test/unit/query/rewrite.test.ts`.

**Interfaces produced:**
```ts
export type RewrittenQuery = { normalized: string; expanded?: string };
export function rewriteQuery(raw: string): RewrittenQuery;
```

**Behaviour:** trim, collapse whitespace, lowercase for matching (preserve original for filter parsing later), strip fillers (`the`, `a`, `an`, `of`, `to`, `for`, `in`, `on`, `at`, `is`, `are`, `and`) as **standalone words only**. Never strip inside `site:` values or quoted phrases. `expanded` is left `undefined` this phase (stub for Phase 4 model expansion).

**Tests:** empty input → `{normalized: ''}`; multi-space collapse; filler stripping; filler substrings preserved (`android` keeps `and`); quoted phrases preserved verbatim.

---

### Task 2 — Filter DSL + time parser

**Files:** create `src/query/filters.ts`, `src/query/time.ts`, `test/unit/query/filters.test.ts`, `test/unit/query/time.test.ts`.

**Interfaces produced:**
```ts
export type ParsedFilters = {
  text: string;                   // query with filter tokens removed
  site?: string[];                // canonical domains
  folder?: string[];              // in: values (lowercased)
  before?: number;                // ms epoch
  after?: number;
  sources?: Array<'bookmark'|'tab'|'history'>;
  tags?: string[];
  timePhrase?: string;            // raw NL time phrase if parsed
};
export function parseFilters(rewritten: string, now?: number): ParsedFilters;
export function parseTimePhrase(text: string, now: number): {from: number; to: number; consumed: string} | null;
```

**Grammar:** whitespace-separated tokens. Token `site:foo.com` → adds to `site`; multiple `site:` unions. `in:folder/sub` → adds to `folder`. `before:2025-01-01`, `after:2025-01-01` (YYYY-MM-DD). `@tabs`/`@bookmarks`/`@history` → sources. `tag:tagname` → tags. `parseTimePhrase` recognises exactly: `today`, `yesterday`, `last N day(s)`, `last N week(s)`, `last N month(s)`; `N` is 1–999. First match wins; `consumed` returned so `parseFilters` can strip it. Unknown tokens stay in `text`.

**Tests:** each filter kind alone, combined, unknown tokens preserved, `site:` case-normalised, malformed dates return no filter and stay in text, NL time phrase parsed and stripped, `today` = start-of-local-day to now.

---

### Task 3 — Storage lex + indexer hook

**Files:** create `src/query/lex.ts`, `src/storage/lex.ts`, `test/unit/query/lex.test.ts`, `test/unit/storage/lex.test.ts`. Modify `src/indexer/handlers.ts`.

**Interfaces produced:**
```ts
// src/query/lex.ts
export type LexHit = { id: string; score: number };
export function createLex(): LexIndex;
export interface LexIndex {
  add(item: {id: string; title: string; url: string; tags?: string[]}): void;
  remove(id: string): void;
  search(text: string, limit: number): LexHit[];
  serialize(): Uint8Array;
  deserialize(bytes: Uint8Array): void;
  size(): number;
}
// src/storage/lex.ts
export async function loadLex(): Promise<Uint8Array | undefined>;
export async function saveLex(bytes: Uint8Array): Promise<void>;
```

**Behaviour:** thin wrapper over `minisearch` (documents indexed on `title`, `url`, `tags`); `serialize` uses `JSON.stringify(MiniSearch.toJSON())` then `TextEncoder`. Storage: single row in `lex` store, `key: 'main'`, `value: Uint8Array`.

**Indexer hook:** in `handlers.indexItem` (bookmark/history/tab), **after** `items.upsert`, add to a background-scoped `LexIndex` singleton and persist via `saveLex` **inside the same handler**. Load-on-boot happens in `background/index.ts` (Task 8). Because indexer is single-writer, no concurrency guard needed. In `handlers.deleteItem`, `remove(id)` and re-persist.

**Tests:** create → add → search → serialize → new instance → deserialize → same hits; `handlers.indexItem` end-to-end test verifies lex persisted after job runs; `deleteItem` removes from lex.

---

### Task 4 — Candidates

**Files:** create `src/query/candidates.ts`, `test/unit/query/candidates.test.ts`.

**Interfaces produced:**
```ts
export type CandidateSet = { items: Item[]; source: 'index' | 'scan' };
export async function getCandidates(f: ParsedFilters, opts: {limit: number; lex: LexIndex}): Promise<CandidateSet>;
```

**Behaviour:** if `f.text` non-empty → run `lex.search(f.text, limit*4)`, load matching items by id in one IDB txn, apply `f.sources`/`f.site`/`f.folder`/`f.tags`/time-range filters in memory (`source: 'index'`). Else → cursor-scan `items` store, filter server-side by any single fastest applicable index (e.g. `by-domain` if `site:` sole; `by-source`; `by-lastVisitAt` range for time-only), cap at `limit*4` (`source: 'scan'`).

**Tests:** text query hits both bookmarks and history via lex; `site:foo.com` alone uses domain index and returns only matching; empty query + `@tabs` returns all tabs; combined text + filters intersect correctly; empty query with no filters returns first `limit*4` scan-order items.

---

### Task 5 — WASM SIMD dot-product + fallback

**Files:** create `src/query/dot-wasm.ts`, `src/query/assets/dot-simd.wasm`, `scripts/build-dot-wasm.mjs`, `test/unit/query/dot-wasm.test.ts`.

**Interfaces produced:**
```ts
export type DotFn = (a: Float32Array, b: Float32Array) => number;
export async function loadDot(): Promise<DotFn>;
```

**Behaviour:** `loadDot` uses `wasm-feature-detect.simd()`; if true, `fetch` the wasm binary via `new URL('./assets/dot-simd.wasm', import.meta.url)`, instantiate, return a wrapper that stages the two Float32Arrays into wasm memory and calls the exported `dot(len)` returning `f32`. Fallback: pure JS loop. Vectors here are **decoded fp32** (caller decodes fp16 via existing `vectors.ts` codec — not this task's concern).

**wasm source:** written in wat (checked into `scripts/build-dot-wasm.mjs` as a template) — 40-line kernel using `f32x4.mul` + `f32x4.add` + horizontal add tail. Script assembles via `wabt` (dev-dep) and writes the .wasm; documented in a comment so future rebuild is possible. **The .wasm binary is committed** — CI does not rebuild it.

**Tests:** JS fallback and (when SIMD available in Node ≥20) WASM path agree within 1e-4 on 384-dim random vectors; length mismatch throws.

---

### Task 6 — Scorer

**Files:** create `src/query/score.ts`, `test/unit/query/score.test.ts`.

**Interfaces produced:**
```ts
export type ScoreFactors = {
  semantic: number; lex: number; title_prefix: number;
  source: number; recency: number; domain_boost: number;
};
export type ScoredResult = { item: Item; score: number; factors: ScoreFactors };
export async function scoreCandidates(args: {
  candidates: Item[];
  queryVec: Float32Array;
  queryTextLower: string;
  lexHits: Map<string, number>;
  dot: DotFn;
  now: number;
  boostedDomains?: Set<string>;
}): Promise<ScoredResult[]>;
```

**Behaviour:** for each candidate, decode its stored fp16 vector via `vectors.get(hash)` (skip if none — semantic=0), compute `dot(queryVec, itemVec)` (already normalised), `lex = normalise(lexHits.get(id) ?? 0)` (divide by max hit score in the set), `title_prefix = 1 if item.title.toLowerCase().startsWith(queryTextLower) else 0` (only when query non-empty), `source = SCORE_WEIGHTS.source[item.source]` (already weighted), `recency = 0.5^((now - (lastVisitAt ?? createdAt)) / halflife_ms)`, `domain_boost = boostedDomains?.has(item.domain) ? SCORE_WEIGHTS.domain_boost : 0`. Total = Σ weight × factor with weights from `SCORE_WEIGHTS`; `factors` is the pre-weight values for the Why panel.

**Tests:** perfect semantic hit dominates; title-prefix bumps ties; recency decays; source weighting orders bookmarks over history at equal semantic score; vectorless items still score via lex+title+source.

---

### Task 7 — Engine orchestrator

**Files:** create `src/query/engine.ts`, `test/unit/query/engine.test.ts`.

**Interfaces produced:**
```ts
export type RankedResult = {
  id: string; source: Source; title: string; url: string; canonicalUrl: string;
  score: number; matchedFactors: string[]; // factor names above SCORE_FLOOR/2
};
export type SearchOptions = { limit?: number; signal?: AbortSignal; now?: number };
export type SearchResponse = { results: RankedResult[]; trace: QueryTrace };
export type QueryTrace = {
  rewrite: RewrittenQuery; filters: ParsedFilters;
  candidateCount: number; scored: number; kept: number; ms: number;
};
export async function search(raw: string, opts?: SearchOptions): Promise<SearchResponse>;
export function initEngine(deps: {lex: LexIndex; dot: DotFn}): void;
```

**Behaviour:** `performance.mark('q-start')`; rewrite → parse filters → parse time (merge into `before/after`) → candidates → embed query via `router.embedQuery(rewritten.normalized)` → score → sort desc → dedup by `DEDUP_KEY` (keep highest) → drop `< SCORE_FLOOR` → slice to `limit` (default 20). Check `signal.aborted` at every await boundary, throw `DOMException('aborted','AbortError')`. Empty results below floor → still return `{results: []}` (popup shows empty state).

**Tests:** end-to-end on a seeded fake-idb profile (5 bookmarks) returns expected ordering; abort mid-search throws AbortError; dedup keeps higher-scoring copy; below-floor gibberish returns empty.

---

### Task 8 — Background wiring (RPCs + omnibox + warm + migration)

**Files:** create `src/background/warm.ts`, `src/background/omnibox.ts`, `src/background/migration.ts`, `test/unit/background/{warm,omnibox,migration,rpc-search}.test.ts`. Modify `src/background/index.ts`, `src/shared/rpc-protocol.ts`, both manifests.

**Interfaces produced (RPCs — names, arg types, return types):**
```ts
'search'              (raw: string) => Promise<SearchResponse>;
'smart-open'          (id: string) => Promise<{action: 'switched'|'navigated'; tabId: number}>;
'open-in-background'  (ids: string[]) => Promise<{opened: number}>;
'top-domains'         (n: number) => Promise<string[]>;
'top-folders'         (n: number) => Promise<string[]>;
'migrate-rebuild'     () => Promise<{enqueued: number}>;
'dismiss-banner'      () => Promise<void>;
```

**Bootstrap additions to `background/index.ts` (in order, all before `startIndexerLoop`):**
1. `startRpcServer()`.
2. Load persisted lex via `loadLex()`; if empty, create fresh; call `initEngine({lex, dot: await loadDot()})`.
3. Register the 7 RPC handlers above; `smart-open` uses `chrome.tabs.query({url: canonicalUrl-pattern})` via `platform` abstraction to find an open tab, then `tabs.update({active:true})` + `windows.update({focused:true})`, else `tabs.update({url})` in the current tab.
4. `installOmnibox()` — registers `browser.omnibox.onInputChanged` (debounced 80 ms → `engine.search(text, {limit:6})` → suggestions) and `onInputEntered` (invokes `smart-open` on selected id).
5. `installStartupWarm()` — on `runtime.onStartup`, call `router.embedQuery('warm')` and discard.
6. `checkMigration()` — read legacy `browser.storage.local.get(['bookmarks_index'])`; if present, write `META_KEYS.MIGRATION_PENDING=true`; popup reads and shows banner. `migrate-rebuild` enqueues one `index-bookmark` job per legacy id, then `browser.storage.local.remove('bookmarks_index')`, clears the flag.

**`top-domains`/`top-folders`:** simple cursor scan over items counting `domain` / `folderPath[0]`, return top-N by count.

**Tests:** RPC round-trip for each method against fake-idb; smart-open switches when tab matches vs navigates when not; migration detects legacy blob → banner flag set; `migrate-rebuild` enqueues N jobs and clears the flag; startup warm calls `embedQuery` once.

**Manifest changes (`manifest.*.json`):** ensure `omnibox.keyword: 'bts'` present; add `web_accessible_resources` for `assets/dot-simd.wasm`; add `options_ui: { page: 'options/index.html' }` (Chromium) / `options_ui.page` (Firefox).

---

### Task 9 — Popup: search shell (input + debounce + abort + fetch)

**Files:** rewrite `src/ui/popup/main.ts`; create `src/ui/popup/search-box.ts`, `src/ui/popup/state.ts`, `test/unit/ui/popup/{search-box,state}.test.ts`. Keep `index.html` (add root nodes) and `styles.css` (extend).

**Interfaces produced:**
```ts
export type PopupState = { query: string; loading: boolean; results: RankedResult[]; trace?: QueryTrace; error?: string; banner?: 'migrate' };
export function createStore(rpc: RpcClient): {
  state: () => PopupState;
  subscribe(fn: () => void): () => void;
  setQuery(q: string): void;
  dismissBanner(): void;
};
```

**Behaviour:** on `setQuery`, debounce 80 ms; abort in-flight `AbortController`, create new one, `rpc.call('search', [q])`; on resolve, update `results`+`trace`; on `AbortError`, ignore; on other error, `state.error`. Emits to subscribers via a tiny signal. Banner state populated from `META_KEYS.MIGRATION_PENDING` fetched on mount.

**Tests:** rapid setQuery calls → only last one resolves (abort verified via mock RPC that spies on signals); error surfaces; debounce timing.

---

### Task 10 — Popup: grouped results view + empty states

**Files:** create `src/ui/popup/result-list.ts`, `test/unit/ui/popup/result-list.test.ts` (using happy-dom).

**Behaviour:** render three sections (Tabs / Bookmarks / History) with counts in headers; hide empty sections; **dominant-top rule:** if the top result's `score > 2×` the next, render it in a stand-alone card above the sections. Empty query → show "Type to search — @tabs, site:, in:, before:, after:" hint. Below-floor empty results → "No confident matches. Try fewer words or `@history`." Migration banner rendered above list when `state.banner==='migrate'` with "Rebuild now" button → `migrate-rebuild` RPC.

**Tests:** three-source render, dominant break-out threshold, empty states, banner render + button wired.

---

### Task 11 — Popup: keyboard model + smart-open

**Files:** create `src/ui/popup/keyboard.ts`, `test/unit/ui/popup/keyboard.test.ts`.

**Behaviour:** captured on the popup root. `↑`/`↓` move highlight (wrap). `Tab` moves focus into results list (enables Space multi-select — track a `Set<id>` in state). `Enter` = `smart-open(id)` on highlighted. `Ctrl/Cmd+Enter` = `open-in-background(selectedOrHighlighted)`. `Shift+Enter` = force-navigate current tab. `?` opens a cheat-sheet overlay (static markup). `Esc` closes overlay / clears selection / clears query in that priority.

**Tests:** each key mapped to the right RPC call (via mock); multi-select union works; overlay toggles; priority chain on Esc.

---

### Task 12 — Popup: filter chips + autocomplete

**Files:** create `src/ui/popup/filter-chips.ts`, `test/unit/ui/popup/filter-chips.test.ts`.

**Behaviour:** when user types `site:`, `in:`, or `tag:`, show inline autocomplete below the input, populated from `top-domains` / `top-folders` RPCs (cached for 60 s in state) / empty for `tag:` (Phase 4). Selecting an entry inserts the token into the query. Chips row above input shows currently-parsed filters (parsed client-side via a compact re-export of `parseFilters`); clicking × on a chip removes that token from the query string.

**Tests:** `site:` triggers domain fetch and suggestion render; chip removal edits the query string correctly; caches respected.

---

### Task 13 — Popup: Why panel + Pin-to-tab

**Files:** create `src/ui/popup/why-panel.ts`, `test/unit/ui/popup/why-panel.test.ts`. Add "Pin to tab" button to `main.ts`.

**Behaviour:** ⓘ button on each row toggles a small popover showing the top 3 pre-weight factors from `ScoredResult.factors`, one line each with the numeric value formatted to 2 sig figs. Pin-to-tab button → `browser.tabs.create({url: browser.runtime.getURL('popup/index.html?q=' + encodeURIComponent(state.query) + '&pinned=1')})`; when `?pinned=1` is present, popup CSS switches to a wider layout (via `body.dataset.pinned`).

**Tests:** top-3 factor selection sorts correctly; pin button constructs correct URL; pinned mode toggles layout.

---

### Task 14 — Onboarding wizard

**Files:** create `src/ui/onboarding/{index.html,main.ts,styles.css}`, `src/ui/onboarding/steps/{welcome,permissions,index,shortcut}.ts`, `test/unit/ui/onboarding/*.test.ts`. Modify manifests to open `onboarding/index.html` on install via a `runtime.onInstalled` handler (add to `background/index.ts`).

**Behaviour (4 steps per spec §6.6):**
1. **Welcome** — one paragraph on what IntelliMark does, Continue button.
2. **Permissions + model** — lists baseline permissions already granted, states that snippet capture is opt-in later, model runs locally (MODEL_ID from config), Continue.
3. **Index estimate + start** — calls `wizard.getBookmarkCount` (see interfaces), shows `~ceil(count/8*0.4)`s estimate, "Start indexing" button enqueues bulk pass (`background.bulkPassNow`) and streams progress via periodic `top-domains` calls (proxy: item count grows). Skip button available. **Snippet step is skipped** — a one-line note reads "Content capture available later in Options."
4. **Shortcut** — offers a set of default suggestions (`Alt+B`, `Alt+M`, `Ctrl+Shift+B`) excluding the forbidden ones; user picks one; call `browser.commands.update({name:'_execute_action', shortcut})` (Chromium; Firefox: same API). Finish button → close tab.

**Interfaces produced (RPCs added in this task):**
```ts
'wizard-bookmark-count' () => Promise<number>;
'wizard-start-index'    () => Promise<{enqueued: number}>;
```

**Tests:** unit-test each step's rendered content + handler wiring against happy-dom + mock RPC; forbidden shortcuts filtered from the suggestion list; skip flow reaches shortcut step.

---

### Task 15 — Options page (all sections)

**Files:** create `src/ui/options/{index.html,main.ts,styles.css}`, `src/ui/options/sections/{model,sources,storage,search,privacy}.ts`, `test/unit/ui/options/*.test.ts`. Modify manifests to point `options_ui.page` here.

**Interfaces produced (RPCs added in this task):**
```ts
'sources-toggle'    (source: Source, enabled: boolean) => Promise<void>;
'sources-get'       () => Promise<Record<Source, boolean>>;
'storage-usage'     () => Promise<{items: number; vectors: number; snippets: number; totalBytes: number; budgetBytes: number}>;
'storage-set-budget'(bytes: number) => Promise<void>;
'clear-all'         () => Promise<void>;
'search-settings-get' () => Promise<{scoreFloor: number; halflifeDays: number; historyInZeroState: boolean}>;
'search-settings-set' (patch: Partial<{scoreFloor: number; halflifeDays: number; historyInZeroState: boolean}>) => Promise<void>;
```

**Behaviour:**
- **Model** — read-only: local, MODEL_ID, "runs on your device."
- **Sources** — three toggles; when unchecked, producer stops enqueueing (respected in producers Task 1 additions: read a per-source enabled flag from `meta` on each event; default `true`).
- **Storage** — three-bar chart (items/vectors/snippets) rendered in CSS grid, budget slider (10–500 MB), "Clear everything" button (double-confirm) → `clear-all` deletes all IDB stores and reboots the engine.
- **Search behavior** — score floor 0.0–1.0 (step 0.05), half-life 1–365 d, history-in-zero-state toggle. All persisted to `meta` and read by engine on each `search` call (Task 7 accepts an override — extend `initEngine` deps to include a settings getter).
- **Privacy** — static text summarising Global Constraints §7.

**Producer changes (this task):** modify `src/indexer/producers/{bookmarks,history,tabs}.ts` to early-return when `meta.get('source-enabled.'+source) === false`.

**Tests:** each RPC round-trip; toggling a source stops the producer (verified by triggering an event with source disabled → 0 jobs enqueued); `clear-all` wipes IDB; search-settings persist and re-read.

---

### Task 16 — Eval harness + CI

**Files:** create `test/eval/{golden.json,seed.ts,run.ts}`, `.github/workflows/eval.yml`. Add `test:eval` script to `package.json`.

**Behaviour:**
- `seed.ts` builds a deterministic profile: 30 items across the three sources with hand-picked titles + URLs (all committed as data — no network).
- `golden.json`: 30 query/expectedIds pairs authored against that seed.
- `run.ts` (Node CLI, invoked as `pnpm test:eval`): wires fake-idb + real engine; seeds; runs each query via `engine.search`; computes recall@5 = mean fraction of `expectedIds` present in top-5. Baseline recall stored in `test/eval/baseline.json` (committed). Exit 1 if `recall < baseline - GOLDEN_RECALL_TOLERANCE`.
- CI job runs on PRs; failure blocks merge.

**Tests:** self-test — running against the seed with baseline reproduces baseline within 1e-6.

---

### Task 17 — E2E Chromium (Playwright)

**Files:** create `test/e2e/chromium/basic.spec.ts`, `playwright.config.ts`, add `test:e2e:chromium` script. Extend CI workflow to run it.

**Behaviour:** Playwright launches persistent Chromium with `--disable-extensions-except=./dist/chromium --load-extension=./dist/chromium`. Spec:
1. Wait for onboarding tab to open; click through wizard (skipping shortcut).
2. Programmatically seed 20 bookmarks via `chrome.bookmarks.create` calls run in the SW context (via `chrome.debugger` or a small test-only RPC — use a test-only RPC `'e2e-seed'` gated behind a `__E2E__` esbuild define, present only in `pnpm build --e2e`).
3. Wait for indexer to finish (poll `top-domains` until non-empty).
4. Open popup via `chrome.action.openPopup()` proxy (Playwright popup handling for MV3 uses `browser.newPage(popupUrl)`).
5. Type a query; press Enter; assert the correct URL is focused (`switch-to-tab` behaviour: if a tab is pre-opened at that URL, that tab activates).
6. Cleanup: `clear-all`.

**Tests:** the spec itself is the test. Hot search latency check via `performance.getEntriesByName('q-start')` — assert first result < 100 ms after debounce.

---

### Task 18 — E2E Firefox (web-ext)

**Files:** create `test/e2e/firefox/run.mjs`, add `test:e2e:firefox` script. Extend CI workflow (matrix chromium + firefox).

**Behaviour:** `web-ext run --source-dir=./dist/firefox --headless --pref=xpinstall.signatures.required=false`, drive via Marionette (`geckodriver` + `webdriverio`) through the same golden flow as Task 17. The seeding RPC is the same `'e2e-seed'` behind `__E2E__`.

**Tests:** as Task 17. Latency assertion identical.

---

### Task 19 — Beta release prep

**Files:** create `docs/release-notes/v2.0.0-beta.1.md`, `docs/release/checklist.md` (manual promotion steps). Modify `package.json` version to `2.0.0-beta.1`; both manifests likewise.

**Behaviour:** release notes summarise Phase 0+1+2 deliverables in user-facing language. Checklist covers: run full test + eval + E2E on both browsers, tag `v2.0.0-beta.1`, download CI artifacts (chromium.zip + firefox.zip), upload to CWS / AMO as unlisted beta. No automated store push (per Global Constraints — "manual store promotion, no store credentials in CI").

**Tests:** none — docs task. Reviewer verifies content coverage.

---

## Phase 2 Acceptance

Reviewer runs at end of phase:

- `pnpm install && pnpm lint && pnpm typecheck && pnpm test && pnpm test:eval && pnpm build && pnpm package && pnpm check:size` — all green on both browser targets.
- `pnpm test:e2e:chromium` — green.
- `pnpm test:e2e:firefox` — green.
- Bundle sizes: popup < 50 KB gz, options < 60 KB gz, background < 100 KB gz.
- Eval baseline recall@5 committed and CI failure gate wired (deliberately break scoring → CI fails).
- Hot query path < 100 ms on the E2E-seeded profile (asserted in Task 17).
- Filter DSL grammar tests exhaustive (each grammar production covered).
- Switch-to-tab verified in E2E.
- Onboarding renders and completes; shortcut binding persists.
- Options-page "Clear everything" wipes IDB and reboots engine cleanly.
- V1 migration banner appears when legacy blob present; rebuild enqueues jobs and clears the flag.
- Version bumped to `2.0.0-beta.1` in `package.json` and both manifests; release notes present.

## Self-review notes (author, before dispatch)

1. **Spec coverage:** every bullet in master-plan §"Phase 2 Deliverables" maps to a task (query engine → T1–T7; popup → T9–T13; onboarding → T14; options → T15; omnibox+warm+migration → T8; eval → T16; E2E → T17–T18; beta → T19). Snippet capture is explicitly deferred per master plan. Sidebar + export/import + all Phase 3 items are out of scope.
2. **Type consistency:** `RankedResult`, `SearchResponse`, `ScoreFactors`, `ParsedFilters`, `RewrittenQuery`, `LexIndex`, `DotFn`, `Item` names used identically across tasks. `smart-open`, `open-in-background`, `top-domains`, `top-folders`, `migrate-rebuild`, `dismiss-banner`, `search`, `wizard-*`, `sources-*`, `storage-*`, `search-settings-*`, `clear-all`, `e2e-seed` RPC names — all unique.
3. **Ordering:** T7 depends on T1–T6; T8 depends on T7; T9–T13 depend on T8 (RPCs); T14 depends on T8 (bulk pass + shortcut API); T15 depends on T8 (settings RPCs + producer flag reads); T16 depends on T7; T17–T18 depend on T14 (onboarding + `e2e-seed`); T19 depends on all.
4. **Constraint check:** background stays < 100 KB gz — engine, lex loader, RPC handlers should fit under budget alongside existing 11.3 KB gz; MiniSearch is loaded once at boot, index bytes not in background bundle (streamed from IDB). Popup independently budgeted 50 KB gz — new modules split via esbuild imports; result-list/filter-chips/why-panel/keyboard are pure DOM, no framework. Options 60 KB gz — plain DOM sections.
5. **Placeholder scan:** every task lists exact files, interfaces with types, and named tests. No "TBD"/"implement error handling"/"similar to Task N".
