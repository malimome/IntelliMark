# IntelliMark v2 — Design

**Status:** Draft for review
**Date:** 2026-07-12
**Scope:** Full redesign of the IntelliMark browser extension, adding open-tab and history search, a real popup UI, hybrid local/remote embeddings, and Firefox support alongside all Chromium-based browsers.

---

## 1. Goals and non-goals

### Goals

- **Fast, private, keyboard-driven semantic search** across the user's bookmarks, open tabs, and recent history — with optional page-content snippets for bookmarks.
- **Hybrid ML:** a bundled local embedding model as the always-on default, with an optional user-provided remote model for query embedding and result re-ranking.
- **Single source tree, two builds** — Chromium (Chrome, Edge, Brave, Opera, Arc, Vivaldi) and Firefox — with minimal per-browser divergence.
- **Predictable storage footprint** with a user-adjustable budget (default 50 MB) and honest eviction behavior.
- **A trustworthy privacy story** — zero telemetry, opt-in host permissions, plain-language options page, exportable/importable local data.

### Non-goals (v1)

- Chat-with-your-history / full RAG. IntelliMark stays a retrieval tool; users who want conversational Q&A over their browsing history are better served by dedicated products.
- Cross-device sync of the embedding index. Explicitly deferred.
- Safari support. Different extension model, different store, different value/effort ratio.
- Custom-trained models. We use off-the-shelf transformers.js models and OpenAI-compatible remote APIs.

### v1 feature set

- **A** Unified popup UI (results grouped by source).
- **B** Switch-to-tab on Enter when a result is already open.
- **C** Semantic tab dedup with preview + confirmation.
- **D** Natural-language queries via local rules-based rewrite; optional remote LLM re-rank.
- **E** LLM auto-tagging of bookmarks at index time, searchable via `tag:`.
- **F** "Related pages" side panel.
- **H** Time-decay ranking.
- **I** Filter DSL: `site:`, `in:`, `before:`, `after:`, `@tabs`, `tag:`.
- **J** Export / import of the index.

Deferred: cross-device sync (G).

---

## 2. Architecture overview

```mermaid
flowchart TB
    subgraph UI["UI layer"]
        Popup["Popup"]
        Omnibox["Omnibox (bts)"]
        SidePanel["Related-pages side panel"]
        Options["Options page"]
        About["about:intellimark debug page"]
    end

    subgraph Core["Background (SW / event page)"]
        Query["Query engine"]
        Indexer["Indexer (single-writer worker + queue)"]
        Sources["Source event listeners"]
        Alarms["Alarms (LRU sweep, reembed)"]
    end

    subgraph MLW["Model Web Worker"]
        Local["Local model (transformers.js MiniLM, quantized)"]
    end

    Remote["Remote model (optional, user-provided key)"]

    subgraph Storage
        IDB[("IndexedDB: items, vectors, snippets, jobs, lex, meta")]
        Meta[("storage.local: settings, cursors")]
        Session[("storage.session: tab vectors, popup state")]
    end

    Platform["platform.js + webextension-polyfill"]

    UI --> Core
    Core --> MLW
    Core --> Remote
    Core --> IDB
    Core --> Meta
    UI --> Session
    Core --> Session
    Core --> Platform
    UI --> Platform
```

Key architectural rules:

- **IndexedDB is the source of truth.** `storage.local` holds only small config; `storage.session` caches ephemeral per-session data (tab vectors, popup state).
- **All ML runs in a dedicated Web Worker**, never on the background thread. On Chromium, the worker is hosted in an offscreen document so it can outlive service-worker suspensions during active use.
- **All writes to IndexedDB flow through a single-writer worker loop** with lease-based job coordination.
- **`platform/` is the only directory allowed to import browser APIs directly.** ESLint enforces this. Everywhere else uses feature-oriented modules that internally call `platform/*`.
- **Modules are small and single-purpose.** Each has a documented interface; internals can change without breaking consumers.

---

## 3. Storage schema and cap strategy

### 3.1 Assumptions

- **Vector size:** quantized MiniLM at fp16 = ~768 B per vector; plus norm and overhead, budget **~1 KB per vector** in practice. Do not assume int8-output quantization.
- **Snippet size:** target 2 KB per snippet after Readability extraction; keep up to ~8 KB of extracted text per bookmark for preview and lexical fallback.
- **Total target:** ≤ 50 MB at p95 (user-adjustable 10–500 MB).

### 3.2 IndexedDB stores

Database `intellimark`, single version stream with migrations recorded in `meta`.

**`items`** — one row per addressable thing.

```
key:   id (string)
       "bm-<bookmarkId>" | "hi-<canonicalUrlHash>" | "tab-<tabId>-<canonicalUrlHash>"
value: {
  id,
  source: 'bookmark' | 'history' | 'tab',
  url,               // original URL
  canonicalUrl,      // fragment-stripped, trailing-slash-normalized, tracking-param-stripped, host-lowercased
  title,             // preserve original case for display
  folderPath?,       // bookmarks only, e.g. "work/rust"
  addedAt?,
  lastVisitAt?,
  visitCount?,
  tags?: string[],
  snippetHash?: string,        // → snippets store
  vectorHash: string,          // → vectors store
  vectorModelId: string,       // stamped for mixed-model tolerance
  snippetStatus?: 'ok' | 'unfetchable' | 'skipped',
  updatedAt
}
indexes: by-source, by-canonicalUrl, by-lastVisitAt, by-domain, by-folderPath
```

**`vectors`** — content-hashed, deduplicated.

```
key:   contentHash (sha256 of embedded text)
value: {
  hash,
  dim: 384,
  dtype: 'fp16',
  bytes: Uint8Array,
  norm: number,           // precomputed for cosine → dot-product reduction
  modelId, modelVersion,
  createdAt
}
```

**`snippets`** — content-hashed, deduplicated.

```
key:   contentHash (sha256 of extracted text)
value: { hash, text, extractedAt, sourceUrl }
```

**`jobs`** — the durable indexing work queue.

```
key:   id (uuid)
value: {
  id, type, payload,
  status: 'pending' | 'in_progress' | 'failed',
  attempts, nextRunAt,
  leaseHolder?: string, leaseExpiresAt?: number,
  lastError?: string
}
indexes: by-status, by-nextRunAt
```

**`lex`** — serialized MiniSearch index for BM25.

```
key:   'lex-index'
value: { serialized: string, docCount: number, updatedAt }
```

**`meta`** — schema version, indexing cursors, model info, tuning overrides, ring-buffer log flushes.

### 3.3 URL canonicalization

Applied on every ingest and every query result:

- Lowercase host.
- Drop fragment (`#...`).
- Drop trailing slash on path.
- Strip tracking params: `utm_*`, `fbclid`, `gclid`, `mc_eid`, `ref`, `ref_src`, `igshid`.
- Preserve original URL for navigation; canonical is used only for dedup/matching.

Realistic dedup savings post-canonicalization: 10–20%.

### 3.4 Cap strategy — three layers

1. **Per-source caps (soft, adjustable):**
   - Bookmarks: not hard-capped, but assigned high `source_priority` so they evict last. A 20 000-bookmark user under budget pressure loses their oldest bookmarks last.
   - History: last 10 000 unique canonical URLs, dedup keeping latest `lastVisitAt` and cumulative `visitCount`.
   - Tabs: never persisted; cached in `storage.session` keyed by `tabId + titleHash`, invalidated on `tabs.onUpdated`.

2. **Snippet length cap:** 2 KB representative + up to 8 KB full extracted text. Snippets are the first thing dropped under budget pressure.

3. **Global LRU eviction (mark-and-sweep):** nightly via `alarms`, plus opportunistic when a write pushes total size past budget. Ranking:

   ```
   evictScore = w_rec  · recencyDecay(lastVisitAt ?? addedAt ?? 0)
              + w_src  · sourcePriority(source)
              - w_size · byteSize(item + snippet + vector-share)
   ```

   `w_rec` dominant, `w_src` a tiebreaker, `w_size` a light penalty. Bookmarks with no `lastVisitAt` get a floor recency so pure age doesn't destroy them.

4. **Orphan cleanup via mark-and-sweep**, run in the same alarm as LRU eviction. No refcount fields — simpler and avoids IDB-transaction fragility.

### 3.5 Storage introspection

Options page shows a bar chart of MB per source and totals vs. budget, with buttons: "Rebuild lexical index", "Rebuild all embeddings", "Clear history index", "Clear everything", "Export", "Import".

---

## 4. Indexing pipeline

Single producer/consumer pipeline. Same queue for all job types.

```mermaid
flowchart LR
    subgraph Producers
        BulkCrawl["'Full index now' bulk crawler"]
        BookmarkEvts["bookmarks.on* (Created / Changed / Removed / Moved)"]
        HistoryEvts["history.onVisited (coalesced 5 min)"]
        TabEvts["tabs.on* (Updated / Removed)"]
        Opportunistic["tabs.onUpdated (complete) → opportunistic snippet"]
        ModelChange["Model version change → reembed stale"]
    end

    Producers --> Queue[["Work queue (IDB-backed, resumable, lease-based)"]]
    Queue --> Worker["Single-writer worker (lease renewal every 10 s)"]
    Worker --> Pipeline

    subgraph Pipeline["Per-job pipeline"]
        direction TB
        Canon["Canonicalize URL"]
        Fetch["Fetch page (bulk-crawl only, throttled)"]
        Extract["Readability extract (in content script for opportunistic, in-worker for bulk-crawl)"]
        Chunk["Chunk into ~512-token windows"]
        Embed["Batched embed via model worker"]
        Score["Score chunks → keep best window's vector"]
        Write["IDB write (items + vectors + snippets + lex)"]
        Canon --> Fetch --> Extract --> Chunk --> Embed --> Score --> Write
    end
```

### 4.1 Job types

| Job | Producer | Work |
|---|---|---|
| `index-bookmark` | bulk crawl, `bookmarks.onCreated/Changed` | canonicalize → resolve ancestor folder path via `bookmarks.get` → (opt: fetch + Readability) → embed → write |
| `index-history` | `history.onVisited` (coalesced), bulk crawl of recent history | canonicalize → dedup by `canonicalUrl` → embed title → write |
| `index-tab` | `tabs.onUpdated` (status: complete) | canonicalize → embed title → cache in `storage.session` |
| `snippet-opportunistic` | `tabs.onUpdated` (complete) when URL matches un-snippeted bookmark | inject file-based Readability content script → receive `{title, byline, text}` → chunk → embed → write |
| `delete-item` | `bookmarks.onRemoved`, history clear | remove item row; leave vectors/snippets for mark-and-sweep |
| `reembed` | model version change | re-embed items whose `vectorModelId` is stale |
| `lru-sweep` | nightly `alarms` | evict low-score items; mark-and-sweep orphan vectors/snippets |
| `autotag` | after `index-bookmark` succeeds | LLM (remote if configured, else skip) assigns 3–5 tags; writes to `items.tags` |

### 4.2 Coordination

- **Queue lives in IDB**, not memory. Survives SW restarts, browser restarts, extension updates.
- **Single active worker.** Lease pattern: claim `pending` job, set `status=in_progress` with `leaseExpiresAt = now + 30 s`, renew every 10 s during a long job. Expired leases are reclaimable by any worker.
- **Throttling.** `maxConcurrentEmbeds` = 1 (CPU-bound). `minMillisBetweenFetches` = 1500 for bulk crawl.
- **Batched embedding.** Worker drains up to 8 same-type jobs, embeds them in one model forward pass, writes as a batch.
- **Retry policy.** Exponential backoff with jitter: 1 s → 5 s → 30 s → 5 min → drop. Distinguish transient (network, 5xx, 429) from permanent (404, 403, cert error). Permanent failures record `snippetStatus: 'unfetchable'` and don't retry.
- **Remote model never touches indexing.** By construction: only `models/local.ts` is wired into the indexer.

### 4.3 Snippet acquisition — two paths

- **Opportunistic (default, no host permission required at install):** when the user navigates to a bookmarked URL, a file-based content script (`readability.js` + `snippet.js`) runs Readability against `document.cloneNode(true)` and returns structured `{title, byline, text}`. Uses the user's real session — bypasses auth walls, paywalls, SPAs, anti-bot. Requires optional `<all_urls>` (or `activeTab`) — see 4.4.
- **Bulk crawl (opt-in, on-demand):** "Full index now" in options triggers a background fetcher that iterates un-snippeted bookmarks, `fetch()`es each, runs Readability in the model worker, writes. Throttled, progress-visible, pause/cancel/resume-safe. Requires optional `<all_urls>`.

### 4.4 Permissions

- **Baseline permissions** (granted at install): `bookmarks`, `tabs`, `history`, `storage`, `alarms`, `omnibox`, `scripting`. No host permissions.
- **Optional permission `<all_urls>`**: requested via `permissions.request()` at the moment the user enables "Snippet capture" in options. Explicit prompt, plain-language explanation.
- **Options page "Delete all data"** also calls `permissions.remove(['<all_urls>'])` so a fresh install isn't silently privileged.

---

## 5. Query engine and ranking

Target: **first useful results in < 100 ms** on the hot path; cold-path 200–500 ms after a model warm-up.

```mermaid
flowchart TB
    Input["User query"]
    Rewrite["Query rewrite (rules; optional model expansion)"]
    Filters["Filter extraction"]
    QVec["Embed query (local model, ~15 ms hot)"]
    Prefilter["IDB pre-filter (indexes)"]
    Semantic["Semantic scoring (WASM SIMD dot product)"]
    Lex["Lexical scoring (MiniSearch BM25)"]
    Prefix["Prefix boost"]
    Score["Weighted sum (per-factor scores retained)"]
    Dedup["Post-hoc dedup by canonicalUrl"]
    Floor["Score floor filter"]
    Render["Render, grouped by source"]
    Rerank{"Smart re-rank enabled?"}
    LLMRerank["LLM re-rank (top 20) — progressive"]

    Input --> Rewrite --> Filters
    Filters --> QVec
    Filters --> Prefilter
    Prefilter --> Semantic
    Prefilter --> Lex
    Prefilter --> Prefix
    Semantic --> Score
    Lex --> Score
    Prefix --> Score
    Score --> Dedup --> Floor --> Render
    Render --> Rerank
    Rerank -- yes --> LLMRerank --> Render
```

### 5.1 Query rewrite (local, always on)

Rules first — deliver value without ML:

1. **Structured filters** parsed and removed from the query:
   - `site:<domain>` → `domain` filter.
   - `in:<folder/subfolder>` → `folderPath startsWith`.
   - `before:<date>`, `after:<date>` → time range (ISO or shorthand: `yesterday`, `today`).
   - `@tabs` / `@bookmarks` / `@history` → source filter.
   - `tag:<name>` → tags filter.
2. **Scoped NL time parser** — closed set only: `today`, `yesterday`, `last N days/weeks/months`. Anything outside falls through to plain semantic search. Explicitly documented.
3. **Filler-word stripping**: "that", "the one about", "I read", "the article where".
4. **Optional model expansion** (opt-in): local instruction-tuned model generates 1–2 phrasings; query embeddings are averaged. Cheap recall win.

### 5.2 Pre-filter

IDB indexes reduce the candidate set before scoring:

- Structured filters → index reads via `getAll`.
- **Prefix match on title or canonicalUrl** — often finds the perfect result in <5 ms.
- No-filter fallback = "all items"; still fast with WASM SIMD on ~15 000 vectors.

### 5.3 Scoring

Hybrid, weighted, per-factor scores retained for the "Why this?" explainer:

```
finalScore = w_sem  · cosine(qVec, itemVec)
           + w_lex  · normalizedBM25(query, title + snippet)   // via MiniSearch
           + w_pref · prefixMatchBoost(query, title)
           + w_rec  · timeDecay(item.lastVisitAt)              // exp(-Δdays / 30)
           + w_src  · sourcePriority(item.source)              // no magic active-tab boost
```

- **Weights** live in `shared/config.ts`, overridable at runtime via the about page and `meta` store.
- **No implicit active-tab boost.** Users type `@tabs` (or press the chip) if they want tab-only.
- **Dedup is post-hoc**, not inline: after all candidates are scored, keep the top-scoring item per `canonicalUrl`, drop the rest.
- **Score floor** (default 0.25 cosine): below floor, results are hidden and the popup shows "No confident matches for **query**" with filter hints and a "search anyway" affordance.

### 5.4 Optional LLM re-rank (remote only, opt-in)

- Triggered if the user has a remote key and toggled "Smart re-rank" on.
- Send top-20 `(title, url, snippet preview)` + original NL query; expect reordered indices.
- One remote call per search, ~300–500 ms.
- **UX: never silently reorder while the user is interacting.** Show initial results immediately; if re-rank returns before the user has moved the cursor, apply. If the cursor has moved, only display a subtle "Refine" pill; apply on the next keystroke.
- Cached per (query, top-20 ids) for the session.

### 5.5 Performance budget

| Stage | Hot budget | Cold budget |
|---|---|---|
| Query rewrite | < 5 ms | < 5 ms |
| Query embedding | < 20 ms | 200–500 ms (model warm-up) |
| Pre-filter | < 20 ms | < 20 ms |
| Scoring (2 000 candidates) | < 30 ms | < 30 ms |
| Render top 10 | < 15 ms | < 15 ms |
| **Total** | **< 100 ms** | **200–500 ms** |
| Optional re-rank | +300–500 ms (progressive) | same |

Model is warmed on `runtime.onStartup` and on first user interaction (popup open, omnibox focus).

### 5.6 Eval harness

- `test/eval/golden.json` — hand-curated `(query, expectedItemId)` pairs. Start at 30–50, grow with triaged bugs.
- Runnable from CLI (`pnpm eval`) and from the about page against the user's real index.
- CI runs it against a seeded profile. **Regression > 5% in recall@5 fails the build.** Updating the baseline requires an explicit commit.

---

## 6. UI

### 6.1 Popup — primary UI

Opens on toolbar-icon click or a keyboard shortcut. Default binding: **unset**. The first-run wizard prompts the user to bind a shortcut in the browser's Extensions → Keyboard Shortcuts UI, and suggests `Ctrl+Shift+Period` (Chromium) or `Ctrl+Shift+Period` (Firefox) as a safe default. Never claim `Alt+Space` (Windows OS menu), `Ctrl+Shift+K` (Firefox Web Console, Chrome tab-search), `Ctrl+Shift+L` (Firefox address-bar shortcut), or `Cmd+Space` (macOS Spotlight).

**Layout (sketch):**

```
┌──────────────────────────────────────────────────────────┐
│  🔍  react hooks _                                       │
│      @tabs  site:  in:  before:  after:  tag:      (esc) │
├──────────────────────────────────────────────────────────┤
│  OPEN TABS                                         (3)   │
│  ▸ React Hooks – Docs                          github… ✱ │
│    Cheatsheet: useEffect cleanup                 dev.to  │
│                                                          │
│  BOOKMARKS                                         (5)   │
│  ▸ A Complete Guide to useEffect               overr…    │
│    …                                                     │
│                                                          │
│  HISTORY                                           (4)   │
│    Testing hooks with RTL                       (2d ago) │
│    …                                                     │
├──────────────────────────────────────────────────────────┤
│  ↵ smart open   ⇧↵ current tab   ⌘↵ new bg tab   ⌥↵ tag │
└──────────────────────────────────────────────────────────┘
```

**Behavior:**

- **Live search:** debounced 80 ms, cancels in-flight queries with `AbortController`. Hot render < 100 ms; cold shows a subtle "warming…" pill.
- **Groups** shown only when non-empty and above score floor. Dominant top result breaks out above groups.
- **Keyboard model:**
  - `↑` / `↓` cycle within the results list (input still has focus).
  - `Tab` moves focus from input to results list; enables Space to multi-select.
  - `Enter` = smart open — if `canonicalUrl` matches an open tab, switch to that tab/window; otherwise open in current tab.
  - `Ctrl/Cmd+Enter` = open in new background tab (opens all if multi-selected).
  - `Shift+Enter` = force-navigate current tab.
  - `Alt+Enter` = edit tags for selected result.
  - `?` opens shortcut cheat sheet.
- **Filter chips:** clicking `site:` opens an inline autocomplete of the user's top-N domains; `in:` opens top folders; `tag:` opens top tags. Chips light up when their filter is active in the query.
- **"Why this?"** — info icon on hover shows top three factors ("title matched 'react'", "recently visited (2d ago)", "matched tag: react").
- **Zero state (empty query):** shows top 5 recent tabs only, by default. History in the zero state is opt-in via options (privacy default).
- **Semantic tab dedup (Feature C):** when the open-tabs group has one or more cosine-≥0.9 clusters, show `⚠ 3 similar tabs open — review`. Click opens an inline preview with a "keep this" radio per row and an explicit confirm button. Never closes tabs without a confirmed selection.
- **Pin to tab:** small pin button reopens the current query state in a full tab so results survive blur (extension popups auto-close otherwise).

**Implementation:**

- Plain DOM + template cloning. No framework. Target < 50 KB gz for popup bundle (MiniSearch stays in background — popup RPCs into it).
- Typed `rpc(method, args)` wrapper over `runtime.sendMessage`; cancellation via `AbortController`.
- Popup state (last query, cursor position, "smart re-rank" toggle) round-trips through `storage.session`.

### 6.2 Omnibox

Keeps the `bts` keyword.

- Suggestions include source glyph (▶ tab, ★ bookmark, ⏱ history).
- On selection: smart-open (switch-to-tab if match, else navigate current tab).
- **No `init()` on selection** (removes the current bug).
- Shares the query engine's session cache with the popup.

### 6.3 Side panel — "Related pages" (Feature F)

`chrome.sidePanel` (Chromium) / `browser.sidebarAction` (Firefox), abstracted in `platform/sidebar.ts`.

- On `tabs.onUpdated` (status: complete), debounced 5 s dwell, embed the current page's title (+ opportunistic snippet if permitted), show top 5 semantically similar items.
- Passive: never navigates or fetches on its own. Click = smart-open in a background tab.
- Off by default; opt-in per user.

### 6.4 Options page — trust surface

Sections:

1. **Model** — local model info (footprint, warm-up). Remote model config: endpoint, key, provider preset (OpenAI, Azure, Ollama-local, OpenAI-compatible), test-connection button. Note that remote is used only for query embedding and opt-in re-rank / autotag.
2. **Sources** — bookmarks / tabs / history toggles; per-source caps with sane defaults.
3. **Snippet capture** — off by default. Enabling triggers `permissions.request(['<all_urls>'])` with in-page explanation. Sub-toggles: "opportunistic", "bulk crawl now" (progress bar, pause/cancel/resume).
4. **Storage** — bar chart of MB per source, total vs. budget, adjustable budget slider (10–500 MB). Buttons: rebuild lex, rebuild embeddings, clear history index, clear all (revokes optional permissions too).
5. **Search behavior** — score floor slider, time-decay half-life, "smart re-rank" toggle, "history in zero-state" toggle.
6. **Import / export** — versioned JSON manifest + companion binary vector blob. Includes `modelId`. Mismatched model on import triggers a "re-embed lazily" flow.
7. **Privacy** — plain-language summary of what's stored, where, what leaves the device (nothing unless remote is configured). "Delete all data" nuclear button.

### 6.5 About / debug page (`about:intellimark`)

Hidden link in options footer.

- Live weight sliders (persisted in `meta`).
- Eval harness against the user's real index.
- Job queue inspector: pending / in-progress / failed counts, retry / clear.
- IDB stats: rows and bytes per store.
- "Print current query trace" — dumps the last query's stages as JSON.

### 6.6 First-run wizard

Single onboarding tab, four steps:

1. **What IntelliMark does** (3 sentences, 1 screenshot).
2. **What it stores** (plain language, no telemetry, links to Privacy).
3. **Index your bookmarks?** — single big button, shows estimated time based on bookmark count, indexing continues if user closes the tab.
4. **(Optional) Enable snippet capture?** — explains the tradeoff, not preselected, grants `<all_urls>` on click.

### 6.7 Accessibility

- Full keyboard operation; mouse works but is never required.
- Groups implemented via `role="group"` inside a `role="listbox"` with `aria-owns`, and `aria-activedescendant` on the input; single, coherent semantic. (No mixing of `listbox` and `tree`.)
- Respects `prefers-color-scheme` and `prefers-reduced-motion`.
- Actions announced via a single `aria-live="polite"` region.
- Focus outline solid and always visible.

---

## 7. Cross-browser strategy

Single source tree; two build outputs. **Chromium build ships to Chrome Web Store and Edge Add-ons; Firefox build ships to AMO.** All Chromium-based browsers (Chrome, Edge, Brave, Opera, Arc, Vivaldi) run the Chromium build unchanged.

### 7.1 What differs, and where it's handled

| Concern | Chromium | Firefox | Handled in |
|---|---|---|---|
| API surface | `chrome.*` (callback or promise) | `browser.*` (promise) | `webextension-polyfill` — all code uses `browser.*` |
| Manifest key for background | `background.service_worker` | `background.scripts` | Two manifest files: `manifests/chromium.json`, `manifests/firefox.json` |
| Sidebar API | `chrome.sidePanel` | `browser.sidebarAction` | `platform/sidebar.ts` |
| Optional `<all_urls>` prompt | Native prompt | Native prompt (stricter reviewer scrutiny) | Same code, different review expectation |
| `storage.session` | Yes | Yes (FF 115+) | Same code |
| WASM (transformers.js, WASM SIMD) | Yes | Yes | Same code; CSP allows `wasm-unsafe-eval` in both manifests |
| Web Worker for model | Yes | Yes | Same code |
| SW / event-page lifecycle | Ephemeral SW | Longer-lived event page | Same code; Chromium is the stress test |
| Default keyboard shortcut | Unset (user binds) | Unset (user binds) | `manifest.commands` in both, no default |
| Add-on ID | Not needed | Required (`browser_specific_settings.gecko.id`) | Firefox manifest |
| Signing / distribution | CWS, Edge | AMO (`web-ext sign`) | See §9 |

### 7.2 Build-time constant

`BROWSER: 'chromium' | 'firefox'` injected via esbuild `define`. Escape hatch for the rare divergence not worth abstracting.

---

## 8. Project layout

```
intellimark/
├── src/
│   ├── platform/            # only place that imports browser APIs
│   │   ├── index.ts         # re-exports; imports webextension-polyfill
│   │   ├── sidebar.ts       # sidePanel (Chromium) vs sidebarAction (Firefox)
│   │   └── permissions.ts   # optional-permission request wrappers
│   ├── storage/
│   │   ├── db.ts            # IDB open, migrations, versioning
│   │   ├── items.ts
│   │   ├── vectors.ts       # fp16 codec here
│   │   ├── snippets.ts
│   │   ├── jobs.ts          # lease + renewal semantics
│   │   ├── lex.ts           # MiniSearch (de)serialization
│   │   ├── meta.ts
│   │   └── budget.ts        # LRU + mark-and-sweep
│   ├── models/
│   │   ├── worker.ts        # Web Worker entry — loads transformers.js
│   │   ├── local.ts         # main-thread facade → posts to worker
│   │   ├── remote.ts        # fetch wrapper for OpenAI-compatible APIs
│   │   └── router.ts        # picks local vs remote per call type
│   ├── indexer/
│   │   ├── canonicalize.ts
│   │   ├── extract.ts       # Readability (worker + content-script paths)
│   │   ├── chunker.ts
│   │   ├── pipeline.ts
│   │   ├── worker-loop.ts   # single-writer + lease renewal
│   │   ├── autotag.ts
│   │   ├── producers/
│   │   │   ├── bookmarks.ts
│   │   │   ├── history.ts   # 5-min coalescing
│   │   │   ├── tabs.ts
│   │   │   ├── bulk-crawl.ts
│   │   │   └── reembed.ts
│   │   └── content-script/
│   │       ├── readability.js  # bundled file
│   │       └── snippet.js      # bundled file
│   ├── query/
│   │   ├── rewrite.ts
│   │   ├── filters.ts
│   │   ├── time.ts          # closed-set NL time parser
│   │   ├── candidates.ts    # IDB pre-filter
│   │   ├── score.ts
│   │   ├── lex.ts           # MiniSearch runtime
│   │   ├── rerank.ts
│   │   └── engine.ts
│   ├── background/
│   │   ├── index.ts
│   │   ├── rpc.ts
│   │   └── alarms.ts
│   ├── ui/
│   │   ├── popup/
│   │   ├── sidepanel/
│   │   ├── options/
│   │   ├── about/
│   │   ├── onboarding/
│   │   └── shared/
│   │       ├── rpc.ts
│   │       └── theme.css
│   └── shared/
│       ├── types.ts
│       ├── config.ts        # weights, budgets, timeouts
│       └── log.ts           # ring buffer flushed to IDB meta
├── manifests/
│   ├── chromium.json
│   └── firefox.json
├── test/
│   ├── unit/                # vitest
│   ├── integration/         # fake-indexeddb + fake model
│   ├── eval/
│   │   ├── golden.json
│   │   └── run.ts
│   └── e2e/
│       ├── chromium/        # Playwright
│       └── firefox/         # web-ext run + harness
├── build/
│   ├── esbuild.config.mjs
│   └── package.mjs          # emits dist/chromium + dist/firefox zips
├── docs/superpowers/specs/
├── .nvmrc
├── package.json             # packageManager: pnpm@x
└── tsconfig.json
```

Rules:

- **TypeScript everywhere.** Enforced.
- **`platform/` is a strict import boundary**, enforced by ESLint (`no-restricted-imports` on `chrome`, `browser`, `webextension-polyfill` outside `platform/`).
- **Model runs only in `models/worker.ts`.** All other modules use `models/local.ts`.
- **`shared/config.ts` is the single source of truth for tunables.**

---

## 9. Build, testing, delivery

### 9.1 Build

- **esbuild.** Fast, minimal config, produces `dist/chromium/` and `dist/firefox/`, plus zips.
- **Build-time defines:** `BROWSER`, `BUILD_ID`, `MODEL_ID`.
- **CSP:** allows `wasm-unsafe-eval` (required for transformers.js).
- **Bundle budgets** (gzip, enforced in CI):
  - popup: < 50 KB
  - options: < 60 KB
  - background: < 100 KB (MiniSearch lives here, not popup)
  - model assets loaded lazily from `assets/` (not counted in bundle budgets).
- **Model shipped inside the extension** (~25 MB quantized MiniLM) for offline, reproducibility, and AMO review.
- **Pinned toolchain:** `.nvmrc` + `packageManager: pnpm@x` in `package.json`.

### 9.2 Testing

Three tiers:

1. **Unit (vitest)** — canonicalization, chunker, filters, time parser, scorer, LRU picker, config defaults. Fast, high coverage.
2. **Integration** — indexer pipeline and query engine against `fake-indexeddb` and a fake deterministic model. Covers lease semantics, dedup, model migration, mark-and-sweep. Node-only, < 5 s.
3. **E2E** —
   - **Chromium:** Playwright loads the built extension. Golden flows: install → wizard → seeded bookmarks index → popup → type → Enter → correct tab opens.
   - **Firefox:** `web-ext run` + a small headless harness (Playwright's Firefox extension support is unreliable — deliberately avoided).

Eval harness (§5.6) is CI-gated with a 5% recall@5 tolerance and explicit baseline updates.

### 9.3 Release

- **Semver via changesets or conventional commits + bumpp.** Version bumped in both manifests.
- **Signed release artifacts produced in CI** on tag push:
  - Chromium: unsigned zip (CWS signs on upload).
  - Firefox: `web-ext sign` produces signed `.xpi`.
- **Store promotion is manual.** CI does not hold store credentials. On release, a maintainer downloads the signed artifact and uploads it through the store UI. Trades ~5 minutes for materially better supply-chain safety.
- **Store review timelines (plan for):**
  - CWS: typically 3–14 days, up to 4–8 weeks for extensions with broad-permission stories.
  - AMO: 1–3 weeks with optional `<all_urls>`, expect human reviewer round-trips.
  - Edge Add-ons: usually within a week.
- **Release cadence:** monthly minor releases; patches as needed. **Hard rule: minor releases MUST NOT change IDB schema or embedding model.** Only major releases (< once/year) do; majors pair with mixed-model tolerance so users are not forced to reindex.
- **Feature flags** in `shared/config.ts` for risky features (re-rank, side panel, opportunistic capture, autotag). Default off until beta.
- **Dependency updates:** Dependabot or Renovate weekly digest; major bumps gated on manual review.

### 9.4 Observability

**No telemetry by default and by policy.** Local diagnostics only:

- Structured logger with 500-event in-memory ring buffer.
- **Ring buffer flushed to `meta` in IDB every N events and on `beforeunload`** so crash context survives SW restarts.
- Debug page: performance marks (`performance.mark`/`.measure`) per pipeline stage, last N query timings, p50/p95 per stage, "Download logs" button that emits scrubbed JSON (no URLs, no queries; only stage timings and error types) for user-submitted issues.
- Worker errors are proxied to the background with `Error.stack`, logged, and re-thrown.

### 9.5 Migration from v1

The v1 codebase is a 200-line reference, not a base. v2 is a clean rewrite.

- Keep the omnibox keyword `bts` for continuity.
- Keep the existing icons and HTML shell.
- On first v2 run, detect v1's `chrome.storage.local` blob (bookmark-id-keyed embeddings). Show a one-time in-popup banner: **"IntelliMark upgraded — click Rebuild to re-index your bookmarks with the new model."** On confirmation, discard the v1 blob and enqueue a bulk-index job. Do not silently discard.

---

## 10. Open questions

None blocking implementation. Items to revisit during implementation:

- Exact scoring weights (`w_sem`, `w_lex`, `w_pref`, `w_rec`, `w_src`) — tune with the eval harness once we have real seeded data.
- Whether to ship a second, larger local model as a downloadable upgrade (e.g. E5-small) for users on capable hardware. Design supports mixed models; adding a second model is an additive change.
- Whether autotag warrants a small **local** LLM (not just remote-only) — decide after Phase 2 based on user demand.

---

## 11. Rollout phases (suggested — refined in the implementation plan)

- **Phase 1 (foundation):** platform layer, storage schema, indexer for bookmarks + tabs + history (titles only), query engine (semantic + BM25 + prefix + recency + source), popup UI with switch-to-tab, filter DSL, omnibox rewire, options page (basic), first-run wizard, eval harness.
- **Phase 2 (snippets & side panel):** optional-permission flow, opportunistic snippet capture, bulk crawl, side panel, storage introspection, export/import.
- **Phase 3 (intelligence):** autotag, remote-model wiring for query embedding and re-rank, semantic tab dedup, time-decay tuning.
- **Phase 4 (polish):** about page, eval-in-app, performance profiling, accessibility audit, store submissions.

Each phase ships to users; nothing waits for a big-bang v2.0.
