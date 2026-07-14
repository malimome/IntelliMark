# IntelliMark v2 — Phase 4 Implementation Plan (Intelligence)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Add remote-model support, LLM re-rank, autotagging, and semantic tab dedup. Release `v2.2.0-beta.1`.

**Architecture:** Introduce a `remote` model backend behind the existing `router` seam. Query-time features (re-rank, tab dedup) run in the popup path with strict UX gates; index-time features (autotag) run in the worker/producer path. All new features are behind default-off feature flags in `shared/config.ts`.

**Tech Stack:** TypeScript, existing IndexedDB / MiniSearch / worker infra. New runtime dep: `p-queue` (rate-limit) OR hand-rolled. Prefer no new deps.

## Global Constraints

- Cross-browser (Chromium + Firefox) parity for every feature.
- All new features **default OFF** until explicitly enabled in Options.
- Remote calls always AbortController-cancellable; timeouts default 8s embed / 20s rerank / 12s autotag.
- API keys stored in `storage.local`, masked in UI, never logged.
- Never close a tab without explicit user confirmation.
- Never silently reorder results after the user's cursor has moved.
- Bundle budgets: background < 100 KB gz, popup < 50 KB gz, options < 60 KB gz.
- No new runtime deps unless justified in the task.
- All work on branch `malimome-v2-phase-4` (base commit `efed638`).
- Commit trailer on every commit: `Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>`.
- One commit per task with message prefix `feat(...)`, `fix(...)`, `test(...)`, `chore(...)` as appropriate.

## File Structure

- `src/models/remote.ts` — OpenAI-compatible HTTP client (embed, rerank, tag). Provider presets.
- `src/models/router.ts` — extend to route `embedQuery` between local/remote; add `embedIndex` (already exists) and `getModelId()`.
- `src/shared/config.ts` — feature flags: `RERANK_ENABLED`, `AUTOTAG_ENABLED`, `TAB_DEDUP_ENABLED`, `REMOTE_MODEL_ENABLED`.
- `src/storage/settings-secret.ts` — masked read/write of API keys in `storage.local`.
- `src/query/rerank.ts` — session-cached top-20 re-rank orchestration.
- `src/query/engine.ts` — extend to consult re-rank asynchronously without silent reorder.
- `src/indexer/autotag.ts` — job handler that populates `items.tags` via `remote.tag`.
- `src/indexer/producers/autotag-producer.ts` — enqueues `autotag` jobs on new bookmarks.
- `src/query/tab-dedup.ts` — cosine-cluster detection over open-tabs group.
- `src/ui/popup/dedup-banner.ts` — the "⚠ N similar tabs open" affordance and preview.
- `src/ui/options/sections/model.ts` — expanded remote-model UI (already exists; extend).
- `src/ui/options/sections/intelligence.ts` — new section for re-rank / autotag / tab-dedup toggles.
- `test/eval/rerank-slice.json` — new golden slice sensitive to re-rank.

---

## Task 1 — Feature flag scaffolding

**Files:**
- Create/extend `src/shared/config.ts` with `FEATURES` const:
  - `REMOTE_MODEL: false`
  - `RERANK: false`
  - `AUTOTAG: false`
  - `TAB_DEDUP: false`
- Values are compile-time defaults; runtime override via meta keys `META_KEYS.REMOTE_MODEL_ENABLED` etc.

**Interfaces produced:**
- `getFeatureFlag(name: 'REMOTE_MODEL' | 'RERANK' | 'AUTOTAG' | 'TAB_DEDUP'): Promise<boolean>` — reads meta, falls back to config default.
- `setFeatureFlag(name, enabled): Promise<void>` — writes meta.

**Acceptance:**
- Unit test: `getFeatureFlag` returns false by default; after `setFeatureFlag(true)`, returns true.
- No behavioral change elsewhere yet.

---

## Task 2 — API-key secret storage

**Files:**
- Create `src/storage/settings-secret.ts`:
  - `setRemoteApiKey(provider, key): Promise<void>` — writes to `storage.local` under a namespaced key.
  - `getRemoteApiKey(provider): Promise<string | null>`.
  - `clearRemoteApiKey(provider): Promise<void>`.
- Keys namespaced by provider name (`openai`, `azure`, `ollama`, `generic`).

**Interfaces produced:** listed above.

**Acceptance:**
- Unit tests: round-trip, clear, missing returns null.
- Value never appears in any `log.info/warn` call (grep test).

---

## Task 3 — Remote model client

**Files:**
- Create `src/models/remote.ts`:
  - `RemoteProvider = 'openai' | 'azure' | 'ollama' | 'generic'`
  - `RemoteConfig = { provider; baseUrl; embedModel; chatModel; apiKey; }`
  - `createRemoteClient(config): { embed(texts, signal?), rerank(query, candidates, signal?), tag(title, url, snippet, signal?), testConnection(signal?) }`
- HTTP layer: `fetch` with `AbortController`, timeout (default 8s embed, 20s rerank, 12s tag).
- Retries: max 3, exp backoff 500ms / 1500ms / 4000ms with ±20% jitter on 429/5xx/network. Fail fast on 4xx (except 429).
- OpenAI wire format for all four operations; provider presets set only `baseUrl` + auth header shape.
- `rerank`: uses chat model with a fixed system prompt "Return only a JSON array of ids in relevance order, no prose." Parse strictly; on parse failure, return input order.
- `tag`: chat call returning JSON `{tags: string[]}` from a controlled vocab (max 5 tags, min 3, lowercase, `[a-z0-9-]+`).

**Interfaces produced:**
- `remote.embed(texts: string[], signal?): Promise<Float32Array[]>`
- `remote.rerank(query: string, candidates: Array<{id: string; text: string}>, signal?): Promise<string[]>`
- `remote.tag(title: string, url: string, snippet: string | null, signal?): Promise<string[]>`
- `remote.testConnection(signal?): Promise<{ok: boolean; latencyMs: number; error?: string}>`

**Acceptance:**
- Unit tests mock `fetch`: happy path each op, timeout aborts, 429 → retry with jitter, malformed JSON → safe fallback.
- No key leakage in errors.

---

## Task 4 — Router extension

**Files:**
- Modify `src/models/router.ts`:
  - Add `embedQuery(text: string, signal?): Promise<Float32Array>` — if remote enabled+configured, use `remote.embed([text])`; else use local worker.
  - Add `getModelId(): string` — returns e.g. `local:MiniLM-L6-v2` or `remote:text-embedding-3-small` based on current config. Update snippet-handler and bulk-crawl to use this instead of `'unknown'`.
  - Indexing (`embedIndex`) stays local by construction — never route to remote (cost/privacy).

**Acceptance:**
- Unit tests: routing decision per config; `getModelId` reflects current mode.
- Existing snippet-handler and bulk-crawl tests updated; `modelId: 'unknown'` occurrences removed.

> **NOTE (P4 review fix):** Remote embedding via `embedQuery` is deferred to Phase 5. Corpus vectors are 384-dim (local MiniLM); remote providers return mismatched dims (OpenAI 1536, Ollama 768) causing `dot()` length mismatch. `embedQuery` stays local for v2.2.0-beta.1. `REMOTE_MODEL` gates only re-rank and auto-tag.

---

## Task 5 — Options: Model section expansion

**Files:**
- Modify `src/ui/options/sections/model.ts`:
  - Provider dropdown (OpenAI / Azure / Ollama / Generic).
  - Base URL text input (prefilled per provider).
  - Embed-model and chat-model text inputs.
  - API key password input (masked; "Reveal" toggle; "Clear" button).
  - "Test connection" button → calls `remote.testConnection` via new RPC `remote-test-connection`. Shows OK + latency or error inline.
  - "Enable remote model" toggle — writes `FEATURES.REMOTE_MODEL` meta.

**Interfaces produced:**
- RPC `'remote-test-connection': { args: []; result: {ok: boolean; latencyMs: number; error?: string} }`
- RPC `'remote-config-get': { args: []; result: RemoteConfig & {hasKey: boolean} }` (never returns raw key)
- RPC `'remote-config-set': { args: [patch: Partial<Omit<RemoteConfig, 'apiKey'>>]; result: void }`
- RPC `'remote-key-set': { args: [key: string]; result: void }`
- RPC `'remote-key-clear': { args: []; result: void }`

**Acceptance:**
- UI test: filling form + test button issues expected RPC calls.
- Key input never renders raw value; storage never logged.

> **NOTE (P4 review fix):** The Intelligence section description for REMOTE_MODEL is updated to clarify that embeddings remain local for this release; only re-rank and auto-tag route through the remote provider.

---

## Task 6 — Re-rank engine

**Files:**
- Create `src/query/rerank.ts`:
  - `rerankTop20(query, hits, {signal, cacheKey}): Promise<string[]>` — takes current top-20 hits, calls `remote.rerank`, returns ordered ids.
  - Session cache: `Map<queryHash+topIdsHash, orderedIds>` capped at 50 entries LRU.
- Modify `src/query/engine.ts`:
  - After the initial ordered results are produced, kick off re-rank in the background (no await) if `RERANK` flag is on and remote configured.
  - Do NOT reorder the already-displayed list. Instead, expose the re-ranked order via a callback / event: engine emits `refineAvailable(orderedIds)`.
  - Popup consumes the event and shows a "Refine" pill.

**Interfaces produced:**
- `SearchResponse` gains an optional `refineToken?: string` used by the popup to match up incoming refine events with the current search.
- Engine emits `runtime.sendMessage({type: 'refine-ready', refineToken, orderedIds})` (only within the popup channel; use a dedicated port).

**Acceptance:**
- Unit tests: cached second call skips the network; refine event only fires when flag is on.
- Engine's core order is never mutated by re-rank.

---

## Task 7 — Re-rank UX in popup

**Files:**
- Modify `src/ui/popup/main.ts`:
  - Subscribe to `refine-ready` events.
  - Only apply the refined order if the user has NOT typed a new character since the search started AND the cursor is still on the input.
  - If user has moved on: display "Refine" pill under the input; clicking (or next keystroke) applies the refined order.
- Add `src/ui/popup/refine-pill.ts` — small component.

**Acceptance:**
- E2E-style test (jsdom): type "react" → refine arrives → order applied immediately since cursor untouched.
- Type "react", then arrow-down to select first hit → refine arrives → pill appears, order NOT changed.

---

## Task 8 — Autotag handler and producer

**Files:**
- Create `src/indexer/autotag.ts`:
  - `handleAutotagJob(itemId): Promise<{tags: string[]}>` — loads item + snippet, calls `remote.tag`, updates `items.tags`, saves to `items` store, re-adds to lex with tags.
- Create `src/indexer/producers/autotag-producer.ts`:
  - Listens for `bookmark-indexed` events (extend existing bookmark producer to emit one, or hook `items.upsert` for source='bookmark').
  - Enqueues an `autotag` job (existing `jobs` store) if `AUTOTAG` flag on and remote configured.

**Interfaces produced:**
- Extends `items.tags?: string[]` (already in type; ensure the `by-tags` multi-entry IndexedDB index exists — bump SCHEMA_VERSION to 3 if not).
- Extends lex `add()` to include tags in indexed fields (already does per T5 of Phase 3 verification).
- RPC `'autotag-run-once': { args: [itemId: string]; result: {tags: string[]} }` (for testing/manual trigger).

**Acceptance:**
- Unit tests: happy path assigns tags; disabled flag skips enqueue.
- Query `tag:react` returns tagged items (extend `parser.ts` if needed to recognise `tag:` — verify it already does).

---

## Task 9 — Tab dedup detection

**Files:**
- Create `src/query/tab-dedup.ts`:
  - `detectClusters(openTabItems: Array<{id, vectorHash}>): Promise<Cluster[]>`
  - `Cluster = {representativeId: string; memberIds: string[]; avgSimilarity: number}`
- Algorithm: pairwise cosine on all open-tab vectors; union-find with edge threshold ≥ 0.9. Clusters of size ≥ 2 returned.
- Cap open-tab count at 200 for perf.

**Interfaces produced:**
- `detectClusters(items) → Cluster[]`.
- `tabDedup.close(ids[]): Promise<{closed: number}>` — calls `browser.tabs.remove(ids)`; caller must have already confirmed.

**Acceptance:**
- Unit test with synthetic vectors: two near-identical vectors + one far vector → one cluster of size 2.

---

## Task 10 — Popup dedup banner + preview

**Files:**
- Create `src/ui/popup/dedup-banner.ts`:
  - Runs on popup open when `TAB_DEDUP` flag on.
  - Fetches open tabs via RPC `open-tabs-with-vectors`.
  - Calls `detectClusters`.
  - If any cluster: renders "⚠ N similar tabs open — review" banner above the input.
  - Click → inline preview list per cluster: radio-per-row for "keep", explicit "Close others" button. Cancel closes nothing.

**Interfaces produced:**
- RPC `'open-tabs-with-vectors': { args: []; result: Array<{tabId: number; itemId: string; title: string; url: string; vectorHash: string}> }`
- RPC `'tab-dedup-close': { args: [tabIds: number[]]; result: {closed: number} }` — background side calls `browser.tabs.remove` after popup confirms.

**Acceptance:**
- E2E (jsdom + mocks): 3 clusters detected → banner shows "3"; click banner → preview list; select "keep A" + "Close others" → RPC called with B and C; cancel → no RPC.

---

## Task 11 — Options: Intelligence section

**Files:**
- Create `src/ui/options/sections/intelligence.ts`:
  - Master info: "These features require a configured remote model."
  - Toggles: "Smart re-rank", "Auto-tagging", "Semantic tab dedup".
  - Each toggle disabled with tooltip "Requires remote model" when `REMOTE_MODEL` flag off or no key present.
  - Wires to `getFeatureFlag`/`setFeatureFlag` from T1.
- Modify `src/ui/options/main.ts` + `index.html` to mount the new section.

**Acceptance:**
- UI test: toggles reflect and mutate flag state; disabled-when-no-remote logic holds.

---

## Task 12 — Eval extension: rerank slice

**Files:**
- Create `test/eval/rerank-slice.json` — 10 ambiguous queries where the base ranking gets the top-1 "wrong" but a good reranker could correct it. Requires a mock `remote.rerank` in the test that reads the ideal order from the golden entry.
- Extend `test/eval/run.ts` to run the slice with a mock rerank and compute "top-1 lift after rerank" (expect ≥ +30% improvement).

**Acceptance:**
- `pnpm test:eval` reports `rerankSliceTop1Lift` in baseline JSON and holds it as a floor.

---

## Task 13 — Release cut v2.2.0-beta.1

**Files:**
- `package.json`: `2.1.0-beta.1` → `2.2.0-beta.1`.
- `manifests/chromium.json`: `version` → `2.2.0`, `version_name` → `2.2.0-beta.1`.
- `manifests/firefox.json`: `version` → `2.2.0`.
- Create `docs/release-notes/v2.2.0-beta.1.md` covering: remote model + presets, re-rank, autotag, tab dedup, feature flag matrix, known limitations (no fine-tuning of tag vocab yet; dedup capped at 200 tabs; re-rank cache lost on service-worker restart).
- Update `docs/release/checklist.md`.

**Verify:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:eval`, `pnpm build`, `pnpm check:size`.

**Acceptance:** all green, bundle budgets honored, notes complete.

---

## Whole-branch acceptance (final review before push)

- With remote off: no behavioral change; all Phase-3 tests still pass.
- With remote on + all features on: no silent tab closes; no silent result reorder; keys never logged.
- Bundle sizes within budgets.
- 583 → ~640+ tests passing.
- Golden eval maintained; rerank slice shows measurable top-1 lift with mock rerank.

## Self-Review

1. **Spec coverage** — Phase 4 spec deliverables: remote.ts ✓ T3, router ext ✓ T4, options model section ✓ T5, rerank ✓ T6/T7, autotag ✓ T8, tab dedup ✓ T9/T10, feature flags ✓ T1, `v2.2.0` release ✓ T13. All covered.
2. **Placeholder scan** — none. Every task has concrete interfaces and acceptance criteria; implementers apply the same right-sized TDD flow used across Phases 1-3.
3. **Type consistency** — `RemoteConfig`, `Cluster`, `getFeatureFlag`, `getModelId` names used consistently across tasks. `refine-ready` message type consistent between engine and popup.

### Deferred to Phase 5

- **Remote embedding (`embedQuery` via remote provider):** Deferred due to embedding dimension mismatch — local corpus is 384-dim (MiniLM-L6-v2); remote providers return 1536-dim (OpenAI) or 768-dim (Ollama), causing `dot()` to throw a length mismatch on every query. Landing requires a `reembed` pass to re-vectorise the entire corpus after switching providers. `REMOTE_MODEL` gates only re-rank and auto-tag in v2.2.0-beta.1.
