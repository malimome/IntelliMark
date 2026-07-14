# Changelog

All notable changes to IntelliMark are documented here.

## v2.2.0-beta.1 — Phase 4

Experimental **remote model** support (default off, opt-in per feature).

### Added
- **Remote model config** (Options → Model): OpenAI / Azure / Ollama / generic presets, API key stored in `browser.storage.local` (never in logs, never over RPC), Test connection button.
- **Result re-rank** (feature flag `RERANK`): top-20 re-ranked by the chat model, with a "Refine" pill so results never silently reorder while you're typing.
- **Auto-tag bookmarks** (`AUTOTAG`): remote model suggests up to 5 short tags on index; searchable via `tag:` operator.
- **Duplicate-tab detection** (`TAB_DEDUP`): popup banner surfaces near-duplicate open tabs (cosine ≥ 0.9, union-find, cap 200), one-click review-and-close with confirmation.
- **Intelligence section** in Options with per-feature toggles.
- **Offline re-rank eval harness** (`pnpm test:eval`) for tracking uplift on a curated fixture set.

### Deferred to a later release
- **Remote embedding** — dim mismatch with the 384-dim local corpus; embeddings stay local until a reembed pipeline lands.

### Notes
- All new features default OFF. No behavior changes without opt-in.
- 743 tests · popup bundle 15.7 KB gz · background 69.8 KB gz.

---

## v2.1.0-beta.1 — Phase 3

Snippet capture, side-panel shell, storage introspection, and JSON export/import. All features remain local-only.

---

## v2.0.0-beta.1 — Phase 2

Semantic + lexical hybrid ranking with MiniLM-L6-v2 embeddings, BM25/WASM, and merged scoring.
