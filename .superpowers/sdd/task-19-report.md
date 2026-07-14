# Task 19 — Beta release prep — Report

**Status:** COMPLETE

## Files touched
- `package.json` — version bumped from `2.0.0-dev.0` to `2.0.0-beta.1`
- `manifests/chromium.json` — added `"version_name": "2.0.0-beta.1"` (version stays `2.0.0` per Chromium dotted-numeric requirement)
- `manifests/firefox.json` — unchanged (version stays `2.0.0` per AMO convention; beta status conveyed via store listing + release notes)
- `docs/release-notes/v2.0.0-beta.1.md` — user-facing release notes covering Phase 0+1+2 deliverables
- `docs/release/checklist.md` — manual promotion checklist (pre-flight, tag+release, store upload, rollback)

## Verification
- `pnpm lint && pnpm typecheck` — PASS
- `pnpm test` — 371/371 PASS (60 test files)
- `pnpm test:eval` — recall@5 gate PASS
- `pnpm build && pnpm package && pnpm check:size` — all 6 bundles under budget (background 36.6 KB gz / popup 12.7 KB gz / options 7.8 KB gz)
- `dist/chromium/manifest.json` contains `"version_name": "2.0.0-beta.1"` ✓
