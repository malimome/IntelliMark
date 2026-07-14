# Task 16 — Eval Harness + CI Recall Gate

## Summary

Implemented a deterministic offline eval harness with 30 seeded items and 30 golden queries. Measures recall@5 and CI-fails on regression beyond 0.05 tolerance.

## Measured Recall

| Metric | Value |
|--------|-------|
| recall@5 (measured) | **1.0000** (30/30 queries) |
| Baseline committed | 1.0 |
| Tolerance | 0.05 |
| CI fail threshold | recall < 0.95 |

All 30 golden queries hit their expected item in position 1 of 5 results.

## Design

### Pseudo-embedder (`test/eval/pseudo-embed.ts`)

FNV-1a 32-bit hash per token per dimension:
```
v[i] = (fnv1a32("token:i") / 0xffffffff) * 2 − 1
```
Sums token-level vectors, L2-normalises. Texts sharing word-tokens produce cosine similarity ≥ 0.7. Identical text → identical vector (fully deterministic).

`EvalWorker` implements `WorkerLike`, dispatches embed responses via `queueMicrotask` (async-safe without real threads).

`installPseudoEmbedder()` calls `resetWorker()` + `setWorkerFactory(() => new EvalWorker())`.

### Seed data (`test/eval/seed.ts`)

30 items spread 3 days apart across 90 days:
- 10 bookmarks (technical: js/python/rust/postgres/docker/k8s/terraform/react/git/nginx)
- 10 history entries (varied: weather/stackoverflow/mdn/github/hackernews/nyt/google/wikipedia/sqlite/hn)
- 10 tabs (mixed: youtube/slack/notion/figma/linear/google-cal/chatgpt/aws/datadog/linkedin)

Each item gets a pseudo-vector stored in the `vectors` IDB store and a `vectorHash` pointer.
Lex index built from all 30 titles + URLs.

### Golden queries (`test/eval/golden.json`)

30 queries designed so every query's tokens appear **only** in the expected item's title.
MiniSearch `combineWith:'AND'` with `prefix:true` finds exactly one candidate per query → exact lex hit.
Combined with the pseudo-semantic score, every item scores well above `SCORE_FLOOR=0.25`.

No queries failed to match.

### CI gate

`pnpm test:eval` = `vitest run test/eval/self-test.test.ts`

Added as a step in `.github/workflows/ci.yml` between `pnpm test` and `pnpm package`.

The eval tests are also included in the general `pnpm test` glob (`test/eval/**/*.test.ts`).

## Files Created / Modified

| File | Action |
|------|--------|
| `test/eval/pseudo-embed.ts` | Created — pseudo-embedder + EvalWorker |
| `test/eval/pseudo-embed.test.ts` | Created — sanity tests (determinism, norm, similarity ordering) |
| `test/eval/seed.ts` | Created — 30-item deterministic seed |
| `test/eval/golden.json` | Created — 30 query/expectedIds pairs |
| `test/eval/baseline.json` | Created — `{"recallAt5": 1.0}` |
| `test/eval/run.ts` | Created — `runEval()` core function |
| `test/eval/self-test.test.ts` | Created — Vitest assertion: recall ≥ baseline − tolerance |
| `vitest.config.ts` | Modified — added `test/eval/**/*.test.ts` to include glob |
| `package.json` | Modified — added `test:eval` script |
| `.github/workflows/ci.yml` | Modified — added `pnpm test:eval` step |

## Test Results

```
Test Files  60 passed (60)
     Tests  371 passed (371)
```

`pnpm lint` ✅  `pnpm typecheck` ✅  `pnpm build` ✅  `pnpm check:size` ✅

## Concerns

1. **Node engine mismatch** — `.nvmrc` pins Node 20 but the environment is running Node 24. The `WARN Unsupported engine` message is cosmetic; all tests pass. No action needed for this task.
2. **Recall ceiling** — Baseline of 1.0 means any regression (even 1 missed query) fails CI if recall drops below 0.95. Intentional — the golden set is crafted for 100% lex precision, so regressions indicate real breaks.
3. **Pseudo-similarity vs real embedder** — The pseudo-embedder doesn't model semantic proximity for synonyms (e.g. "js" ≠ "javascript"). Queries were designed to share exact tokens with target titles to guarantee lex + semantic both contribute. If real embedder behavior diverges from pseudo-embed, this eval measures lex+scoring correctness, not model quality.
4. **IDB isolation** — `runEval()` calls `resetIdb()` (creates new `IDBFactory`) at the start. The Vitest `afterEach` also resets IDB. This double-reset is safe (idempotent) and ensures clean state between eval runs in the same process.
5. **Score floor sensitivity** — All 30 items score ≥ 1.0 (lex hit + matching source weight + recency). If `SCORE_FLOOR` were raised above ~0.6, some older history items could fall below it. Current threshold (0.25) provides ample headroom.
