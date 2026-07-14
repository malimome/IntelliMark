# Phase 3 SDD ledger

Base: 55135d6 (Phase 2 tip)
Plan: 50a587f (2026-07-14-intellimark-v2-phase-3.md)
Branch: malimome-v2-phase-3
Target: v2.1.0

## T1 — Permissions wrapper

**Commit:** d413e9e (2026-07-14)

Created `src/platform/permissions.ts` wrapping `browser.permissions.{contains,request,remove}` for `<all_urls>` origin. Three async functions: `hasAllUrls()`, `requestAllUrls()` (returns false on denial, never throws), `removeAllUrls()`. Full test coverage (8 tests). Updated manifests with `optional_host_permissions` (Chromium) and `optional_permissions` (Firefox).

**Verification:** ✓ pnpm test (383 tests), ✓ pnpm lint, ✓ pnpm typecheck, ✓ pnpm build

**Concerns:** None.


## T3 — Text chunker

**Commit:** 8c4514b (2026-07-14)

Created `src/indexer/chunker.ts` exporting `Chunk` interface and `chunkText()`. Defaults: size=2000, overlap=200, slack=200. Searches backwards for sentence terminators (`[.!?][\s"')\]]`) then paragraph breaks (`\n\n`) within `[pos+size-slack, pos+size+slack]`; hard-cuts at `pos+size` when no boundary found. Next chunk starts at `end-overlap` (clamped to `pos+1` for progress guarantee). Full test suite: 7 tests covering empty, short, boundary-split, overlap, hard-cut, progress guarantee, and custom opts.

**Verification:** ✓ pnpm test (7/7 chunker, full suite clean), ✓ pnpm lint, ✓ pnpm typecheck

**Concerns:**
1. `RegExp.lastIndex` reuse across calls is safe here since regexes are module-level constants with the `g` flag reset each search, but consumers should not share the regex instances across async boundaries.
2. The sentence boundary cut lands *after* the punctuation char (index+1), so the boundary character stays in chunk N rather than chunk N+1 — consistent, but callers should be aware.
3. Very long words with no whitespace or punctuation at all will always hard-cut, potentially mid-word; acceptable for the embedding use case but worth noting for display contexts.

## T2

**Commit:** b97948b (2026-07-14)

Created `src/indexer/extract.ts` with `Extracted` interface and `extractArticle(doc)` — clones the doc before passing to Readability (mutation guard), applies `charThreshold: 200`, collapses whitespace, reads `lang` from `documentElement.lang`. Returns `null` on parse failure, too-short content, or thrown exception. Five tests in `test/unit/indexer/extract.test.ts` (happy-dom env): article extraction, nav-only null, short-content null, mutation guard, whitespace normalization — all pass. Added `@mozilla/readability 0.6.0` runtime dep; background bundle unchanged at 35.4 KB gz.

**Verification:** ✓ pnpm test (395 tests), ✓ pnpm lint, ✓ pnpm typecheck, ✓ pnpm build, ✓ pnpm check:size

**Concerns:**
1. `happy-dom` returns an empty string for `parsed.title` on synthetic docs (no `<head><title>`) — test was adjusted to check field presence rather than truthiness. May need revisiting if title extraction matters for production HTML.
2. `@mozilla/readability` is now a runtime dep in `package.json`; T4 (content-script bundle) must explicitly exclude it from background/popup esbuild entries to honour the budget guarantee.
3. `lang` falls back to `null` when `doc.documentElement.lang` is empty string — consistent with spec intent but callers should handle `null` lang gracefully.
