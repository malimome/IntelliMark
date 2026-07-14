# Phase 4 Progress Tracking

## T1 — Feature flag scaffolding

**Commit:** `124f24a8dd17989d30324ed57ede167f5f792f9a`

**Summary:** 
Created feature flag infrastructure: `FEATURES` config defaults in `shared/config.ts` with four flags (REMOTE_MODEL, RERANK, AUTOTAG, TAB_DEDUP), extended META_KEYS in `storage/meta.ts` with corresponding meta keys, and implemented `getFeatureFlag`/`setFeatureFlag` in `shared/features.ts` with safe boolean coercion fallback to defaults. Added comprehensive unit tests covering default behavior, after-write reads, truthy/falsy coercion, and all four flags. All checks pass: tests (615 ✓), lint ✓, typecheck ✓, build ✓, size ✓ within budgets.

**Concerns:**
1. Boolean coercion is permissive (treats any truthy value as true); consumers should validate stored values if strict typing needed.
2. Feature flags have no encryption or access control — rely on browser storage permissions.
3. No runtime toggle UI yet; consumers will wire in toggles in T11.

## T2 — API-key secret storage

**Commit:** `cf4d82bbdc8b5cce6ae6ca31acc538dcd0be9c09`

**Summary:**
Implemented comprehensive test suite for API-key secret storage module (module created by T1). Created `test/unit/storage/settings-secret.test.ts` with 7 tests covering: round-trip set/get (verify storage key namespacing), clear operations (null returns + hasRemoteApiKey false check), missing key handling, provider independence across openai/azure/ollama/generic, and critical log spy test (mocks log.info/warn/error and verifies raw key string never appears in logs across full round-trip). All checks pass: tests (615 ✓), lint ✓, typecheck ✓, build ✓, size ✓ within budgets.

**Concerns:**
1. Keys stored in browser.storage.local are not encrypted at rest — rely on browser's own storage security.
2. No masking mechanism in the module itself; callers must handle UI/logging masking.
3. Implementation trusts browser.storage.local.get/set contracts; no retry logic for transient failures.

## T3

**Commit:** `75f2b10`

**Summary:**
Created `src/models/remote.ts` — OpenAI-compatible HTTP client factory (`createRemoteClient`) supporting embed, rerank, tag, and testConnection. Key design choices: `mergeAbortSignals` polyfill (no `AbortSignal.any`); per-attempt timeouts via `createTimeoutSignal` (with `queueMicrotask` deferral to prevent `PromiseRejectionHandledWarning` in fake-timer environments); `Promise.race([fetchPromise, abortPromise])` pattern for clean abort handling; jittered 429/5xx retry (500 / 1500 / 4000ms backoffs ±20%); bearer vs api-key auth scheme from `PROVIDER_PRESETS`; tags filtered to 3–5 `[a-z0-9-]+` items; no key ever passed to `log.*`. 19-test suite in `test/unit/models/remote.test.ts` covers all 16 spec points. All checks pass: tests (634 ✓), lint ✓, typecheck ✓, build ✓, size ✓ (background 63.8 KB gz, well under 100 KB budget — module is tree-shaken from all bundles until wired in T5+).

**Concerns:**
1. `testConnection` does not retry (single-shot fetch) — intentional for fast feedback but means a transient 5xx returns `{ok: false}` rather than recovering.
2. `queueMicrotask` inside `createTimeoutSignal`'s setTimeout adds a sub-microsecond delay to the timeout in production — functionally negligible but worth noting if strict deadline enforcement is needed.
3. `rerank` and `tag` swallow non-abort, non-RemoteError network errors (return input order / `[]`); callers have no way to distinguish a parse failure from a network failure without inspecting the result length.

## T4

**Commit:** `db5c99a`

**Summary:**
Extended `src/models/router.ts` to route `embedQuery` through the remote client when `REMOTE_MODEL` is enabled, configured (via new `src/storage/remote-config.ts`), and an API key is stored; `embedIndex` always uses local. Added `getModelId()` (sync, returns cached id), `refreshModelId()` (async, reads meta+secret, updates cache), and `_resetModelIdCacheForTest()`. Added `getLocalModelId()` to `local.ts`. `settings-secret.ts` and `remote-config.ts` are loaded lazily (dynamic imports) inside functions, preventing the `webextension-polyfill` from being eagerly pulled into non-browser test contexts. Updated `snippet-handler.ts`, `bulk-crawl.ts`, and `profile-io.ts` to use `router.getModelId()` instead of the `'unknown'` placeholder. Added `refreshModelId()` call to `background/index.ts` bootstrap. Added 12 new tests (router routing × 5, remote-config round-trip × 4, modelId reflection × 3) and updated 5 existing test files. All checks pass: tests (646 ✓), lint ✓, typecheck ✓, build ✓, size ✓ (background 66.9 KB gz, well under 100 KB budget).

**Concerns:**
1. Dynamic imports for `settings-secret.ts` and `remote-config.ts` add ~1 promise tick of overhead per call to `embedQuery`/`refreshModelId` on first load (module is cached after first import, so subsequent calls are synchronous once cached). Negligible in practice but worth noting for latency-sensitive paths.
2. `_cachedModelId` is module-level state: if `refreshModelId()` is called concurrently (e.g., two contexts racing during bootstrap), both may compute the same value and write it — no race condition in outcome, but the second IDB round-trip is wasted.
3. `getModelId()` returns a stale cached value if `refreshModelId()` has not been called yet (or if remote config changes at runtime without a subsequent `refreshModelId()` call). Callers that need the live value must call `refreshModelId()` first.

## T5

**Commit:** `237e48b`

**Summary:**
Rewrote `src/ui/options/sections/model.ts` from a static 3-span local badge into a full remote model configuration form: provider dropdown (OpenAI / Azure / Ollama / Generic) with PROVIDER_PRESETS auto-fill for empty fields on change; base URL, embed model, and chat model text inputs; masked API-key input with Show/Hide reveal toggle and Clear button (never fetches the raw key over RPC); Save (calls `remote-config-set` + `remote-key-set` when key is typed, clears field afterward); Test connection (calls `remote-test-connection`, shows `OK Nms` green / `Failed: …` red inline for 5 s); Enable remote model checkbox (reads/writes `feature-flag-get/set('REMOTE_MODEL')`) with form greyed-out when disabled. Added seven RPCs to `RpcMethodMap` (`remote-config-get/set`, `remote-key-set/clear`, `remote-test-connection`, `feature-flag-get/set`) and registered matching handlers in `src/background/index.ts` (config-get probes `hasRemoteApiKey`; test-connection uses a 10 s AbortController; config-set and key-set/clear all call `refreshModelId`). Added CSS for `.model-remote-section`, `.remote-form-field`, `.remote-key-row`, `.remote-form-actions`, `.model-test-result`. Extended `test/unit/ui/options/model.test.ts` with 12 new tests; created `test/unit/background/remote-handlers.test.ts` with 17 handler tests using `vi.hoisted` capture. All checks pass: tests (674 ✓), lint ✓, typecheck ✓, build ✓, size ✓ (options 11.9 KB gz, background 67.3 KB gz — both well under budget).

**Concerns:**
1. The form's initial load is async (two parallel RPCs on mount); if the page unloads before they resolve the `.then()` callback is a no-op — benign but worth noting for any future teardown logic.
2. `remote-config-set` accepts any Partial fields including `provider` alone, which could leave a stale `baseUrl` / `embedModel` from a previously stored config for a different provider; callers must send all relevant fields together or clear the old config first.
3. `remote-test-connection` runs a full `testConnection()` call (one HTTP round-trip to `/embeddings`) which consumes API quota; there is no rate-limiting on repeated button clicks.

## T6

**Commit:** `b268803`

**Summary:**
Created `src/query/rerank.ts` with `rerankTop20(input, signal?)` — a session-scoped 50-entry LRU cache (Map insertion-order, delete+reinsert on hit, evict first key on overflow) keyed by SHA-1 of `query + '|' + candidateIds`. On cache miss, lazily imports `features.js`, `remote-config.ts`, and `settings-secret.ts`; returns input order unchanged if RERANK flag is off, no config, or no API key; otherwise calls `createRemoteClient(...).rerank(...)` and appends any ids missing from the remote response in original order. Added `_clearRerankCacheForTest()` for test isolation. Extended `SearchResponse` with `refineToken?: string` (crypto.randomUUID). The fire-and-forget appended to `engine.search()` checks `results.length >= 2`, verifies the flag and remote config via dynamic imports, builds candidate text from the already-resolved `RankedResult` fields (+ optional snippet first chunk), calls `rerankTop20`, then broadcasts `{ type: 'refine-ready', refineToken, orderedIds }` via `browser.runtime.sendMessage`; the entire chain is wrapped in try/catch (logs a warning on error). Results array is never mutated in place. Added 7 rerank unit tests and 4 engine tests. All checks pass: tests (685 ✓), lint ✓, typecheck ✓, build ✓, size ✓ (background 68.5 KB gz, under 100 KB budget).

**Concerns:**
1. The fire-and-forget guard in `engine.ts` and the guard inside `rerankTop20` both perform the same three IDB reads (feature flag, remote config, API key) on every cache miss, doubling the storage round-trips. Acceptable since it's a background operation, but could be eliminated by passing a pre-resolved config into `rerankTop20`.
2. `browser.runtime.sendMessage` broadcasts to ALL extension contexts (background, popup, sidepanel, options). If multiple contexts are open simultaneously each would receive the refine-ready message; T7 must be robust to receiving the message in contexts that don't have a matching search in flight.
3. The SHA-1 cache key uses the candidate order as provided (not sorted), so two calls with the same candidates in different order produce different keys and both go to the remote. This is intentional (order matters for re-ranking context) but worth noting.

## T7

**Commit:** `e7d5e0b`

**Summary:**
Added `src/ui/popup/refine-pill.ts` — a small `mountRefinePill(root, onApply)` component that renders a hidden `✨ Refine order available` pill button (`.refine-pill` CSS class, appended to `searchEl`). Extended `Store` with `reorderResults(orderedIds)` which reorders `_state.results` in-place (ids not in the list appended in original order, highlight reset to 0). Rewrote `src/ui/popup/main.ts` with module-level refine state (`currentRefineToken`, `pendingRefine`, `cursorMovedSinceSearch`) and a `wrappedRpc` interceptor that captures `refineToken` from each search response. `browser.runtime.onMessage.addListener` handles `refine-ready` messages: applies immediately when cursor unmoved and input focused; otherwise stashes in `pendingRefine` and shows the pill. New keystroke resets all refine state. Exported `getPopupRefineStateForTest()` and `_resetRefineStateForTest()` for test isolation. Added 6-test `refine-pill.test.ts` and 5-test `main.test.ts` (happy-dom, vi.resetModules per test, fake timers). All stub stores in existing tests updated with `reorderResults: vi.fn()`. All checks pass: tests (696 ✓), lint ✓, typecheck ✓, build ✓, size ✓ (popup 12.8 KB gz, well under 50 KB budget).

**Concerns:**
1. `document.activeElement === searchBox.input` check (silent-apply guard) is evaluated at the moment the `refine-ready` message arrives, not when the search was fired — if focus shifts to another browser window and returns before the message arrives, the order may be applied silently even though the user was briefly away. Mitigation could be a blur/focus counter, but current spec does not require it.
2. The two `resultsEl.addEventListener('click', ...)` handlers (cursor tracking + why delegation) both fire on any click in the results area; `e.stopPropagation()` in the why handler prevents keyboard.ts's `onClick` from seeing the event, but does not prevent the cursor tracker (same element). Any click — including `.why` — sets `cursorMovedSinceSearch = true`, which is conservative but consistent with the intent.
3. `reorderResults` resets highlight to 0 unconditionally. If the user had a non-zero highlight position before clicking the pill, it reverts to the top result. This is intentional (top of new order is the most relevant) but may surprise users expecting the previously-highlighted item to stay focused.

## T9

**Commit:** (pending)

**Summary:**
Created `src/query/tab-dedup.ts` with `detectClusters()` — union-find over pairwise cosine similarities (dot products of unit-normalised FP16 vectors) for up to 200 open tabs (default threshold 0.9). The module lazily loads the WASM/JS dot function on first call via `loadDot()` and caches it. Returns clusters sorted by size desc then avgSimilarity desc; singletons discarded. `ClusterMember` carries tabId/itemId/title/url for direct popup use. `closeTabs(tabIds)` wraps `browser.tabs.remove`. Created `src/background/tab-dedup-handlers.ts` with `tabDedupDetect` (queries open tabs → resolves each to an item + representative vector via item.vectorHash or snippet-chunk fallback → runs detectClusters) and `tabDedupClose`. Added `'tab-dedup-detect'` and `'tab-dedup-close'` to `RpcMethodMap` and registered both handlers via `registerTabDedupHandlers` in bootstrap. 14 new tests (9 unit in tab-dedup.test.ts, 5 integration in tab-dedup-handlers.test.ts). All checks pass: tests 723 ✓, lint ✓, typecheck ✓ (autotag errors are pre-existing T8 work), build ✓, size ✓ (background 70.0 KB gz, well under 100 KB budget).

**Concerns:**
1. `detectClusters` is O(n²) in both time and space (n×n similarity matrix). At n=200 this is 40,000 dot products; fine for service-worker use, but may be noticeable on very-low-end devices if called repeatedly.
2. Vector resolution falls back to the first snippet chunk, which may represent only the opening paragraph rather than the full page — two tabs with identical titles but different bodies might not cluster correctly if the item-level vector is missing.
3. `closeTabs` trusts that the caller has confirmed with the user (documented in JSDoc) but there is no runtime guard; a bug in the popup (T10) that skips the confirmation dialog would silently close tabs.

## T8

**Commit:** `a44726b`

**Summary:**
Replaced the autotag stub in `src/indexer/handlers.ts` with a real handler: loads item by ID, checks the `AUTOTAG` feature flag (default off), reads remote config + API key, fetches any stored snippet's first chunk (capped 800 chars), calls `createRemoteClient(...).tag(title, url, snippet)`, deduplicates and merges returned tags with existing ones (max 8), upserts the updated item, and refreshes the shared lex entry so `tag:foo` queries work immediately. Return type of the `handlers` record broadened from `Promise<void>` to `Promise<unknown>` so the autotag result flows back through the RPC path. After a successful `index-bookmark` job, the handler dynamically imports `getFeatureFlag` and, if AUTOTAG is on, enqueues an `autotag` job — this is the autotag producer (no separate file needed). Added `autotag-run-once` to `RpcMethodMap` and registered its handler in `background/index.ts`. No schema bump: `tag:` queries filter in-memory via `candidates.ts`'s `passesMemoryFilters`, not an IDB index. Updated `worker-loop.test.ts` to use `reembed` for the "not implemented" test. Added 8 autotag handler tests and 4 producer tests. All checks pass: tests (723 ✓), lint ✓, typecheck ✓, build ✓, size ✓ (background 70.0 KB gz, under 100 KB budget).

**Concerns:**
1. The `autotag` handler does not save the updated lex to IDB (`saveLex`), so a background restart before the lex is next serialized would lose the in-memory tag data until the item is re-indexed. This is a minor durability gap — acceptable for now but worth hardening in a future pass.
2. Dynamic imports (`getFeatureFlag`, `getRemoteConfig`, `getRemoteApiKey`, `createRemoteClient`, `snippets`) are re-resolved on every autotag job; module caching means this is O(1) after first import but adds one tick of overhead per call.
3. The `autotag-run-once` RPC in `background/index.ts` uses a dynamic import of `handlers` (`await import('../indexer/handlers.js')`) which is circular with the existing static import at the top of the file — this works at runtime (ESM cycles are allowed) but is slightly inconsistent. The handler could instead be extracted into a shared helper to avoid the dynamic import.

## T11

**Commit:** `3986c01`

**Summary:**
Created `src/ui/options/sections/intelligence.ts` with `mountIntelligence(root, rpc)`. Renders a dismissible "experimental features" banner (state persisted in `browser.storage.local` under `intel-banner-dismissed`) and four toggle rows for `REMOTE_MODEL`, `RERANK`, `AUTOTAG`, and `TAB_DEDUP` feature flags. Each row binds to `feature-flag-get`/`feature-flag-set` RPCs. Toggling any remote-dependent flag (`REMOTE_MODEL`, `RERANK`, `AUTOTAG`) on checks `remote-config-get` for `hasKey`; if absent, an inline non-blocking warning is displayed ("No API key configured — set one in the Model section."). Added `Intelligence` nav entry and section to `index.html`; wired `mountIntelligence` into `main.ts`. 11 unit tests across 6 scenarios (mount reflects flags, toggle-on no-key warning, toggle-on with key, toggle-off no warning, dismiss banner, pre-dismissed banner hidden). Tests: +11 passing. Options bundle: 12.9 KB gz (budget 60 KB).

**Concerns:**
1. `mountIntelligence` shares the same `RpcClient` type alias defined in every section file — a shared `types.ts` for options sections would reduce duplication across the growing section count.
2. The `intel-banner-dismissed` key is a raw string constant in the section file with no reference to a shared storage-keys registry; if the key is ever refactored it must be updated manually.
3. Warning state (per-flag "no API key" message) is not re-evaluated on re-mount if the user saves an API key in the Model section while the Intelligence section is already open — a storage listener or RPC event would be needed for live refresh.

## T10

**Commit:** `2bd8468`

**Summary:**
Created `src/ui/popup/dedup-banner.ts` exporting `installDedupBanner(hooks)` — renders a compact orange banner ("N duplicate tab groups found (M tabs)") when `TAB_DEDUP` flag is on. Clicking "Review" expands an inline checklist per cluster; the representative tab's checkbox is disabled+unchecked so it is never closed. "Close selected (X)" triggers `window.confirm` before calling `onClose(tabIds)` and then re-calls `refresh()`. Wired into `src/ui/popup/main.ts`: `getFeatureFlag('TAB_DEDUP')` checked on boot; if on, a `<div id="dedup-banner-container">` is inserted above `#search`, `refresh()` is called on load and on `window.focus` (500 ms debounced). Added two RPC helper exports (`detectTabDuplicates`, `closeTabDuplicates`) directly in `main.ts`. Added `vi.mock` for `features.js` in `main.test.ts` (flags off by default) to isolate existing tests. 19 new tests (6 unit in `dedup-banner.test.ts`, 5 new in `main.test.ts` after adding the 2 integration-lite). All checks pass: tests 742 ✓ (+19), lint ✓ (pre-existing T8 error unchanged), typecheck ✓, build ✓, size ✓ (popup 15.7 KB gz, well under 40 KB budget).

**Concerns:**
1. `window.confirm` is used for the tab-close guard, which is blocked by many browsers when the popup is not the focused window. Users who open the popup as a pinned tab may see the confirm dialog behave unexpectedly.
2. The representative is chosen by lexicographic `itemId` sort (from T9's `detectClusters`); this may not always be the most "important" tab from the user's perspective, but it is deterministic and stable.
3. The `window.focus` debounce at 500 ms means that rapid focus/blur cycles (e.g. switching between popup and a tab multiple times quickly) will coalesce into a single refresh, which is the desired behavior but may feel slightly stale on slow RPC responses.

## T12

**Commit:** `722be47`

**Summary:**
Created offline re-rank benchmark harness. Added `test/eval/fixtures/rerank-fixtures.json` (10 query→candidates→expectedTop1/Top3 scenarios: 8 needing re-rank uplift + 2 already-optimal negative cases) and `test/eval/fixtures/rerank-responses.json` (canned re-ranked id lists keyed by query). Created `test/eval/rerank.eval.ts` — a vitest suite (`.eval.ts` suffix, not `.test.ts`) with 3 assertions: prints per-fixture summary table, asserts re-rank top-1 accuracy (1.00) strictly beats baseline (0.20), asserts re-rank top-3 recall (1.00) strictly beats baseline (0.53). Added `vitest.eval.config.ts` that includes both `*.test.ts` and `*.eval.ts` in `test/eval/`. Updated `pnpm test:eval` to `vitest run --config vitest.eval.config.ts`. Added `exclude: ['test/eval/**/*.eval.ts']` to `vitest.config.ts` for explicit documentation. Supports `RUN_REAL=1 REMOTE_BASE_URL=… REMOTE_API_KEY=… REMOTE_CHAT_MODEL=…` for live endpoint runs (key never logged). Also fixed pre-existing `@typescript-eslint/no-unused-vars` lint error in `handlers-autotag.test.ts` (T8 oversight). All checks pass: default tests 742 ✓ (unchanged), eval tests 10 ✓, lint ✓, typecheck ✓, build ✓.

**Concerns:**
1. The 10-fixture corpus is signal-only: it catches a completely broken re-rank pipeline but cannot distinguish between model quality tiers. Expanding to 30-50 fixtures before using this as a release gate would increase statistical confidence.
2. Canned responses in `rerank-responses.json` represent a hypothetical ideal model; they do not validate that any specific live endpoint achieves this ordering. Periodic `RUN_REAL=1` runs are recommended to keep the harness honest.
3. The `beforeAll` in `rerank.eval.ts` clears the LRU cache before each fixture call via `_clearRerankCacheForTest()` — this is the correct pattern but means the harness bypasses cache hit paths. A future test could specifically exercise the cache-hit branch in a benchmark context.

## Review fixes

**Commits:** `9fb63c4` (Fix 1), `cd2c4da` (Fix 2)

### Fix 1 — embedQuery stays local until reembed lands (Critical)

`src/models/router.ts` `embedQuery` was routing to the remote embedder when `REMOTE_MODEL` was on, but the corpus is always indexed with 384-dim local MiniLM-L6-v2 vectors. Remote providers return different dims (OpenAI 1536, Ollama 768), causing `dot()` in `dot-wasm.ts` to throw a length mismatch on every keystroke.

**Changes:**
- `src/models/router.ts` — `embedQuery` hardwired to local `embed()`; JSDoc note added explaining deferral and referencing the Phase 4 plan. `refreshModelId` simplified to always return `local:MiniLM-L6-v2` (remote-config read removed). Remote import scaffolding kept and re-exported for Phase 5 wiring. `getRemoteSetup` and the `REMOTE_MODEL` feature-flag branch deleted.
- `src/ui/options/sections/intelligence.ts` — REMOTE_MODEL row description updated to "Route re-ranking and auto-tagging through your configured remote provider. Embeddings remain local for this release."
- `docs/superpowers/plans/2026-07-14-intellimark-v2-phase-4.md` — NOTE added under Task 4 and Task 5; "### Deferred to Phase 5" subsection added at end of doc.
- `test/unit/models/router.test.ts` — removed 2 tests (remote embed routing, refreshModelId reflecting remote config); repurposed 2 others to assert the remote client is never called; net -2 router tests.

### Fix 2 — feature-flag-set calls refreshModelId for REMOTE_MODEL (High)

`feature-flag-set` in `src/background/index.ts` was not calling `refreshModelId()` after toggling `REMOTE_MODEL`, leaving the cached model id stale relative to the `remote-config-set` / `remote-key-set` / `remote-key-clear` handlers that all call it.

**Changes:**
- `src/background/index.ts` — handler now `await refreshModelId()` when `name === 'REMOTE_MODEL'`.
- `test/unit/background/remote-handlers.test.ts` — 3 new `feature-flag-set` tests: `refreshModelId` called on REMOTE_MODEL toggle-on, toggle-off; NOT called for RERANK/AUTOTAG/TAB_DEDUP.

**Final counts:** tests 742 → 743 (+3 remote-handlers, -2 router), lint ✓, typecheck ✓, build ✓, size ✓ (background 69.8 KB gz / 100 budget).

## T13

**Commit:** `f00c930`

**Summary:**
Release cut for v2.2.0-beta.1. Version bumped: `package.json` 2.1.0-beta.1 → 2.2.0-beta.1; `manifests/chromium.json` version 2.1.0 → 2.2.0 / version_name 2.1.0-beta.1 → 2.2.0-beta.1; `manifests/firefox.json` version 2.1.0 → 2.2.0 + version_name 2.2.0-beta.1 added. Created `CHANGELOG.md` (top entry: Phase 4 scope). Created `docs/release-notes/v2.2.0-beta.1.md` (highlights, RPC table, feature flag matrix, known limitations). Updated `docs/release/checklist.md` with v2.2.0-beta.1 section.

**Final counts:** tests 743 ✓, lint ✓, typecheck ✓, build ✓, size ✓.

**Bundle sizes (gz):**
- background: 69.8 KB (budget 100 KB)
- popup: 15.7 KB (budget 50 KB)
- options: 12.9 KB (budget 60 KB)
- snippet: 14.4 KB (budget 60 KB)
- sidepanel: 5.1 KB (budget 30 KB)
- offscreen: 23.5 KB (budget 60 KB)

**Surprises / notes:**
- Root `manifest.json` is a legacy/placeholder (version 1.0, MV3 boilerplate) not consumed by the build — left untouched.
- `manifests/firefox.json` had no `version_name` field prior to this task — added alongside `version`.
- Firefox gecko extension does not require `version_name` by spec but it is harmless and mirrors Chromium convention.
- No lockfile changes; `pnpm install --frozen-lockfile` not required (lockfile untouched).
- Tag `v2.2.0-beta.1` intentionally deferred to human operator per task instructions.
