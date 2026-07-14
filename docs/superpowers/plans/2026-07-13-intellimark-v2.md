# IntelliMark v2 Implementation Plan (Light)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan phase-by-phase. This is a **light** plan — each phase names deliverables, interfaces, and acceptance criteria. Executing subagents are expected to decompose each phase into TDD-sized tasks themselves, guided by the design spec at `docs/superpowers/specs/2026-07-12-intellimark-v2-design.md`.

**Goal:** Rewrite IntelliMark as a cross-browser (Chromium + Firefox) semantic search extension over bookmarks, open tabs, and recent history — with hybrid local/remote embeddings, IndexedDB storage under an LRU budget, a keyboard-driven popup, and a phased rollout that ships value each phase.

**Architecture:** TypeScript source tree, esbuild → `dist/chromium/` and `dist/firefox/`. `webextension-polyfill` + a strict `platform/` boundary contain browser differences. Background (SW / event page) orchestrates a single-writer indexing worker and a query engine; a dedicated Web Worker hosts the local embedding model (transformers.js MiniLM, quantized). IndexedDB stores items, deduped vectors and snippets, the job queue, and a MiniSearch BM25 index. UI = popup (primary), omnibox (`bts`), options, side panel, hidden about page.

**Tech Stack:** TypeScript, esbuild, pnpm, webextension-polyfill, transformers.js (WASM SIMD, quantized MiniLM), @mozilla/readability, MiniSearch, vitest + fake-indexeddb, Playwright (Chromium E2E), web-ext (Firefox E2E and signing).

## Global Constraints

Copied verbatim from the design spec — every phase must respect these.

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

## Phase 0: Repository foundation

**Goal:** A buildable, testable, dual-browser-loadable skeleton with the strict `platform/` boundary in place. No features yet.

**Deliverables:**
- `package.json` (pnpm, TS, esbuild, vitest, ESLint, Playwright, web-ext), `.nvmrc`, `tsconfig.json`, `.eslintrc` with the `no-restricted-imports` rule enforcing the `platform/` boundary.
- `build/esbuild.config.mjs` + `build/package.mjs` producing `dist/chromium/` and `dist/firefox/` zips. Injects `BROWSER`, `BUILD_ID`, `MODEL_ID` defines.
- `manifests/chromium.json` and `manifests/firefox.json` with baseline permissions only, CSP allowing `wasm-unsafe-eval`, `browser_specific_settings.gecko.id` on Firefox, empty `commands` block.
- `src/platform/index.ts` re-exports `webextension-polyfill`; ESLint rule enforced.
- Skeleton `src/background/index.ts` (logs "hello" on install), skeleton `src/ui/popup/` (loads, RPCs "ping" to background, displays "pong").
- CI (GitHub Actions): lint, typecheck, unit tests, build both zips as artifacts, bundle-size check.
- `README.md` for developers: build, load-unpacked into Chromium and Firefox, run tests.

**Interfaces produced:**
- `platform` module (thin re-export layer — additions come later).
- `rpc(method, args)` typed message-passing wrapper on both client (`ui/shared/rpc.ts`) and server (`background/rpc.ts`) sides.

**Acceptance:**
- `pnpm build` produces two loadable zips.
- Loading either into its target browser shows the popup with "pong".
- CI green on a fresh clone.
- Attempting to `import 'webextension-polyfill'` outside `src/platform/` fails lint.

---

## Phase 1: Storage layer + indexing pipeline (titles only)

**Goal:** Bookmarks, open tabs, and history titles get indexed continuously into IndexedDB, survive service-worker restarts, and are queryable directly. No UI yet beyond a debug dump.

**Deliverables:**
- `src/storage/`: `db.ts` (open + migrations + versioning), `items.ts`, `vectors.ts` (fp16 codec + norm), `snippets.ts` (skeleton — used in Phase 3), `jobs.ts` (lease pattern), `meta.ts`, `budget.ts` (LRU + mark-and-sweep, wired to a nightly `alarms` job).
- `src/indexer/canonicalize.ts` implementing the exact rules in the Global Constraints.
- `src/indexer/worker-loop.ts` — single-writer loop with lease claim and 10 s renewal.
- `src/indexer/producers/{bookmarks,history,tabs}.ts` — event listeners feeding the queue. `history.ts` coalesces `history.onVisited` with a 5-minute debounce and increments `visitCount`/`lastVisitAt` for known canonical URLs instead of re-enqueuing.
- `src/indexer/producers/bookmarks.ts` resolves ancestor folder path via `bookmarks.get`.
- `src/models/worker.ts` (loads transformers.js MiniLM quantized, batched embedding), `src/models/local.ts` (main-thread facade using `Comlink` or plain `postMessage`), `src/models/router.ts` (always returns local this phase).
- Tab embeddings cached in `storage.session` keyed by `tabId + titleHash`, invalidated on `tabs.onUpdated`.
- Debug RPC `getAllItems()` returning first 20 items with per-source counts, wired to a temporary popup dump.

**Interfaces produced:**
- Storage: `items.upsert`, `items.getById`, `items.getByCanonicalUrl`, `items.query({source?, folderPath?, domain?, timeRange?, prefix?})`, `items.delete`, `vectors.getOrPut(hash, bytes, model)`, `jobs.claimNext`, `jobs.renewLease`, `jobs.complete`, `jobs.fail`, `budget.sweep()`.
- Indexer: `enqueue(job)`, event listeners installed on `runtime.onInstalled` and `runtime.onStartup`.
- Model: `embed(texts: string[]) → Float16Array[]`, `getModelInfo() → {id, version}`.
- Canonicalize: `canonicalize(url) → {canonicalUrl, domain}`.

**Acceptance:**
- Fresh install triggers the initial title-only bulk pass over bookmarks + recent history + open tabs; progress logged.
- `bookmarks.onCreated/Changed/Removed/Moved`, `history.onVisited`, `tabs.onUpdated/Removed` produce the expected IDB changes (integration tests with `fake-indexeddb` and a deterministic fake model).
- Killing the service worker mid-job (Chromium DevTools "Stop") and re-triggering: the job resumes, no duplicate writes, no lease deadlock.
- Nightly LRU sweep runs and prunes orphan vectors/snippets. Manual invocation via debug RPC.
- Popup debug dump shows the three sources counted correctly.

---

## Phase 2: Query engine + primary popup UI (v1-shippable)

**Goal:** A user can install the extension and search their bookmarks, tabs, and history with a real UI. This phase produces the first shippable release.

**Deliverables:**
- `src/query/`: `rewrite.ts` (filler-word stripping + optional model expansion stub), `filters.ts` (`site:`, `in:`, `before:`, `after:`, `@tabs`/`@bookmarks`/`@history`, `tag:`), `time.ts` (closed-set NL time: `today`, `yesterday`, `last N days/weeks/months`), `candidates.ts` (IDB pre-filter using indexes), `score.ts` (weighted hybrid with per-factor score tracking), `lex.ts` (MiniSearch runtime — background-only), `engine.ts` (orchestrator, `AbortController`-cancellable).
- `src/storage/lex.ts` — MiniSearch (de)serialization to the `lex` store; updated by the indexer worker on every write.
- WASM SIMD dot-product kernel loaded by `score.ts` for the semantic term; fallback to plain JS if unavailable.
- Post-hoc dedup by `canonicalUrl` and score floor (default 0.25 cosine) applied in `engine.ts`.
- `src/ui/popup/` full implementation:
  - Live search debounced 80 ms, `AbortController` cancellation.
  - Results grouped by source (Tabs, Bookmarks, History) with counts; dominant top-result break-out; empty state shows tabs-only zero-state.
  - Keyboard model: `↑`/`↓` cycle, `Tab` moves focus into results list (Space multi-select enabled only there), `Enter` = smart-open (switch-to-tab if `canonicalUrl` matches an open tab, else current tab), `Ctrl/Cmd+Enter` = new background tab (opens all if multi-selected), `Shift+Enter` = force-navigate, `?` opens shortcut cheat sheet.
  - Filter chips with inline autocomplete: `site:` (top-N domains from index), `in:` (top folders), `tag:` (top tags — populated in Phase 4 when tags exist; empty until then).
  - "Why this?" info icon showing top 3 contributing factors.
  - "Pin to tab" button that reopens the current query state in a full tab.
- `src/ui/onboarding/` first-run wizard (4 steps per spec §6.6). Step 3 shows an estimated indexing time based on bookmark count. Snippet capture step is skipped for now (returns in Phase 3) — that step becomes a "you can enable this later in Options" note.
- `src/ui/options/` minimum viable: Model (local info only), Sources toggles, Storage bar chart + budget slider + "Clear everything" (which also revokes optional permissions, currently a no-op), Search behavior (score floor slider, time-decay half-life, "history in zero-state" toggle), Privacy summary.
- `src/background/alarms.ts`: nightly LRU sweep + a "warm model on `runtime.onStartup`" hook.
- Omnibox handler rewired to use the query engine. `bts` keyword retained. No `init()` on selection (the current bug is gone by construction).
- V1 migration banner: on first v2 run, if the legacy `storage.local` bookmark-id blob is detected, show a one-time popup banner ("IntelliMark upgraded — click Rebuild to re-index your bookmarks with the new model"). On confirm, discard the blob and enqueue a bulk-index job.
- Eval harness scaffolding: `test/eval/golden.json` (30–50 curated pairs), `test/eval/run.ts` (CLI + about-page runner), CI job with the 5% recall@5 tolerance rule.
- E2E: Chromium via Playwright (install → wizard → seeded 20 bookmarks → popup → type → Enter → correct tab opens). Firefox via `web-ext run` + a small harness for the same golden flow.
- **First shippable release** (`v2.0.0-beta.1`) — signed artifacts uploaded to CWS/AMO as an unlisted beta for internal testing.

**Interfaces produced:**
- Query: `engine.search(rawQuery, {abortSignal}) → {results: RankedResult[], factors: PerFactorScores[], trace: QueryTrace}`.
- `RankedResult = {id, source, title, url, canonicalUrl, score, matchedFactors[]}`.
- Popup ↔ background RPCs: `search`, `smartOpen(id)`, `openInBackground(ids[])`, `getTopDomains(n)`, `getTopFolders(n)`.
- Onboarding: `wizard.getBookmarkCount()`, `wizard.startInitialIndex()`.

**Acceptance:**
- Hot search returns first results in < 100 ms on a 5 000-bookmark seed profile (measured via performance marks; visible in about page in Phase 4, but assertable in the E2E harness now).
- `switch-to-tab` behavior verified in E2E: pressing Enter on a result whose `canonicalUrl` matches an open tab focuses that tab/window instead of opening a duplicate.
- Filter DSL parsed correctly (unit tests exhaustively cover the grammar).
- Score floor: gibberish queries return the "No confident matches" empty state.
- CI eval passes on a seeded golden set; regression gating works (deliberately break scoring, watch CI fail).
- Beta release loadable and functional in Chrome, Edge, Brave, Firefox on macOS, Windows, Linux (smoke-tested manually — this phase produces the checklist doc for it).

---

## Phase 3: Snippets, side panel, storage introspection, export/import

**Goal:** Recall-improving snippets, ambient discovery via side panel, and full storage transparency. End-of-phase = `v2.1.0`.

**Deliverables:**
- `src/platform/permissions.ts` — optional-permission request/remove wrappers with UX-friendly rejection handling.
- `src/indexer/extract.ts` (Readability wrapper) + `src/indexer/chunker.ts` (~512-token windows).
- `src/indexer/content-script/{readability.js, snippet.js}` — bundled files (file-based injection, not inline, so strict-CSP sites don't break the injection).
- `src/indexer/producers/opportunistic-snippet.ts` — on `tabs.onUpdated` (status: complete), if URL matches an un-snippeted bookmark, inject the content script and enqueue a snippet job. Uses the user's real session.
- `src/indexer/producers/bulk-crawl.ts` — throttled fetcher (1 URL / 1.5 s), resume cursor in `meta`, progress broadcast to Options page. Retry policy with exponential backoff and jitter; permanent failures record `snippetStatus: 'unfetchable'`.
- Chunk-and-embed strategy: embed each chunk, keep the best-scoring window's vector as the item's representative; keep up to 8 KB of extracted text for previews and BM25.
- Options page "Snippet capture" section: off by default, toggle triggers `permissions.request(['<all_urls>'])` with the plain-language explanation panel. Sub-controls: "opportunistic" toggle and "Bulk crawl now" button with progress bar + pause/cancel/resume.
- Options page "Delete all data" now also calls `permissions.remove(['<all_urls>'])`.
- Options page Storage section: full bar chart per source (bytes), buttons for "Rebuild lexical index", "Rebuild all embeddings", "Clear history index", "Export", "Import".
- `src/ui/sidepanel/` — Chromium (`chrome.sidePanel`) and Firefox (`browser.sidebarAction`) surfaces, abstracted in `src/platform/sidebar.ts`. Embeds current page on `tabs.onUpdated` (5 s dwell debounce), shows top 5 semantically similar items, off by default.
- Export/import: versioned JSON manifest + companion binary blob (base64 in JSON is acceptable at this scale). Includes `modelId + modelVersion`. On import mismatch, prompts to re-embed lazily (adds `reembed` jobs).
- Increment `SCHEMA_VERSION` if schema changes; migrations covered by integration tests.
- **Release `v2.1.0`.**

**Interfaces produced:**
- `permissions.requestAllUrls() → Promise<boolean>`, `permissions.removeAllUrls() → Promise<boolean>`, `permissions.hasAllUrls() → Promise<boolean>`.
- `bulkCrawl.start()`, `bulkCrawl.pause()`, `bulkCrawl.cancel()`, `bulkCrawl.getProgress() → {done, total, currentUrl?}`.
- `export.dump() → {manifest, vectorsBlob}`, `import.load({manifest, vectorsBlob}) → {added, skipped, staleModel}`.
- Sidebar: `sidebar.setContext(currentUrl)` — abstracted per platform.

**Acceptance:**
- With snippet capture enabled and 100 seeded bookmarks with real content, recall@5 improves measurably on a snippet-sensitive slice of the golden set (add ~20 such pairs).
- Snippet capture off = zero fetches to bookmark URLs, verified via a network-request spy in E2E.
- Optional permission prompt appears exactly when the toggle is enabled; declined permission surfaces a clear "capture disabled" message with a retry link.
- Bulk crawl resumes cleanly after browser restart mid-crawl.
- Export → wipe → import restores the index (integration test).
- Delete-all-data revokes `<all_urls>` (E2E).

---

## Phase 4: Intelligence — remote model, re-rank, autotag, tab dedup

**Goal:** The "intelligent" features that lift IntelliMark from a fast retriever to a smart one. End of phase = `v2.2.0`.

**Deliverables:**
- `src/models/remote.ts` — fetch wrapper for OpenAI-compatible APIs with provider presets (OpenAI, Azure OpenAI, Ollama-local, generic OpenAI-compatible). `AbortController`-cancellable. Bounded rate-limit-aware retries.
- `src/models/router.ts` extended: query embedding uses remote when configured, otherwise local. Indexing still local by construction.
- Options page "Model" section fully expanded: remote endpoint, key (masked, stored in `storage.local`), provider preset dropdown, test-connection button.
- `src/query/rerank.ts` — top-20 re-rank via remote LLM, single call, cached per `(query, top-20-ids)` for the session. UX rule enforced in `engine.ts`: never reorder silently after the user has moved the cursor; instead show a subtle "Refine" pill and apply on next keystroke.
- `src/indexer/autotag.ts` — after `index-bookmark` completes and remote is configured, enqueue an `autotag` job. Assigns 3–5 tags from a controlled vocabulary via a single remote call. Tags stored in `items.tags` (indexed). Off by default; enable in Options.
- Semantic tab dedup (Feature C) surfaced in popup:
  - Detect cosine-≥0.9 clusters within the open-tabs group.
  - `⚠ N similar tabs open — review` affordance opens an inline preview with a "keep this" radio per row and an explicit "Close others" button. Never closes without confirmation.
- Options page: "Smart re-rank" toggle, "Auto-tagging" toggle, "Tab dedup" toggle (all default off pending beta feedback).
- Feature flags in `shared/config.ts` control all four features (re-rank, autotag, tab dedup, side panel) — flip individually per release.
- **Release `v2.2.0`.**

**Interfaces produced:**
- `remote.embed(texts) → Vector[]`, `remote.rerank(query, candidates) → string[] /* ordered ids */`, `remote.tag(title, url, snippet) → string[]`.
- `router.embedQuery(text) → Vector` (local or remote based on config).
- Tab dedup: `tabDedup.detectClusters(openTabItems) → Cluster[]`, `tabDedup.close(ids[])`.

**Acceptance:**
- With a configured remote key and re-rank on, top-1 changes on ambiguous queries in the golden eval (add a re-rank-sensitive slice).
- Re-rank UX rule holds in E2E: type "react", wait for re-rank to arrive, verify no silent reorder; type another character, verify the refined order appears.
- Autotag on: after seeding 20 bookmarks, `items.tags` are populated within N seconds; searching `tag:react` returns tagged items.
- Tab dedup requires explicit user confirmation to close; canceling closes nothing (E2E).
- Removing all remote config gracefully degrades: features that require remote become disabled with an inline "requires remote model" hint.

---

## Phase 5: About page, observability, accessibility, release prep

**Goal:** Ship-ready polish. End of phase = `v2.3.0` and the first **listed** (non-beta) release on both stores.

**Deliverables:**
- `src/ui/about/` — hidden `about:intellimark` page linked from Options footer. Contents: live weight sliders (persisted in `meta`), eval harness runner against the user's real index, job queue inspector (pending / in-progress / failed with retry / clear buttons), IDB stats (rows and bytes per store), "Print current query trace" (JSON dump).
- Observability:
  - Structured logger in `src/shared/log.ts` with 500-event in-memory ring buffer, flushed to `meta` on threshold and `beforeunload`.
  - Performance marks around every pipeline stage; About page shows last N query timings and p50/p95 per stage.
  - "Download logs" button producing scrubbed JSON (no URLs, no queries, only stage timings and error types).
  - Worker error proxy: errors in `models/worker.ts` are serialized to the background, logged, and re-thrown.
- Accessibility pass:
  - `role="listbox"` on results container with `role="group"` for source groupings; `aria-activedescendant` on the input; consistent semantic (no mixing with `role="tree"`).
  - `prefers-color-scheme` and `prefers-reduced-motion` respected in `theme.css`.
  - Single `aria-live="polite"` region for status announcements.
  - Focus outline solid, always visible, never removed.
  - Automated axe-core pass in Playwright.
- Security/dep review:
  - Dependabot or Renovate enabled with a weekly digest; major bumps require manual approval.
  - README section documenting the review process.
- Release engineering:
  - Bundle-size gates finalized and enforced (popup < 50 KB gz, options < 60 KB gz, background < 100 KB gz).
  - Signed artifacts on tag push. Manual promotion checklist for CWS, AMO, Edge Add-ons.
  - Release notes template and CHANGELOG generation.
- Store listings: privacy policy, screenshots, description; drafts committed under `docs/store/`.
- **Release `v2.3.0`** as the first public listed version on all target stores.

**Interfaces produced:**
- `about` page RPCs: `getStats()`, `getWeights()`, `setWeight(name, value)`, `runEval()`, `getRecentQueryTraces()`, `retryJob(id)`, `clearJob(id)`, `downloadLogs()`.

**Acceptance:**
- Weight tuning in the about page updates search behavior live (no reload).
- Eval harness in-app matches CLI results on the same golden set.
- Log ring buffer survives a Chromium SW restart (flush verified in integration test).
- axe-core reports zero critical or serious accessibility violations on popup, options, side panel, about, onboarding.
- CI bundle-size gates fail the build when exceeded (deliberately bloat, watch fail).
- All three stores accept the submission (may require reviewer round-trips per §9.3 timelines in the spec — plan for 4–6 weeks total).

---

## Deferred (post-v2.3)

Explicitly not in this plan:

- **Cross-device sync (Feature G)** — needs its own spec covering conflict resolution, encryption of vectors at rest, and either `storage.sync` limits or a user-provided backend.
- **Local LLM for autotag / re-rank** — currently remote-only. Revisit when a suitable small instruction-tuned model has an acceptable download size.
- **Safari support** — different extension model, different store, different value/effort ratio.
- **Custom-trained embedding model.**

---

## Execution notes for driving subagents

- Each phase's executing subagent MUST:
  1. Read the spec (`docs/superpowers/specs/2026-07-12-intellimark-v2-design.md`) end to end before starting.
  2. Read this plan's Global Constraints section and treat it as always-on.
  3. Decompose the phase into TDD-sized tasks (typically 10–30 per phase for a phase this size) using superpowers:test-driven-development.
  4. Commit frequently with the required trailer.
  5. Run `pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm eval` before declaring the phase complete.
  6. Verify acceptance criteria explicitly, one by one, with linked evidence (commit SHA, test output, screenshot).
- Between phases, run superpowers:requesting-code-review before proceeding.
- Phase boundaries are also natural release boundaries — tag and cut a beta/release at the end of each.
