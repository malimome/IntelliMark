# Re-rank Offline Evaluation Harness

## Purpose

This harness is a **regression + uplift smoke test** for the remote re-rank feature. It measures whether `rerankTop20` (the session-cached re-rank layer in `src/query/rerank.ts`) improves **top-1 accuracy** and **top-3 recall** over the raw candidate baseline on a small, curated fixture set.

It is **not** a leaderboard. 8–12 fixtures provide directional signal only — enough to catch a broken re-rank path but not enough to distinguish between model quality tiers.

---

## How to run offline (default)

```bash
pnpm test:eval
```

Uses **recorded canned responses** from `test/eval/fixtures/rerank-responses.json`. No network calls are made. The harness asserts that re-rank top-1 accuracy strictly beats the baseline ordering.

---

## How to run against a real endpoint

```bash
RUN_REAL=1 \
  REMOTE_BASE_URL=https://api.openai.com/v1 \
  REMOTE_CHAT_MODEL=gpt-4o-mini \
  REMOTE_API_KEY=<your-key> \
  pnpm test:eval
```

- `REMOTE_BASE_URL` — base URL of any OpenAI-compatible endpoint (required)
- `REMOTE_CHAT_MODEL` — chat completion model name (required)
- `REMOTE_API_KEY` — API key; **never logged** by the harness or by `createRemoteClient`
- The key is passed only once (to the mock `getRemoteApiKey` resolver) and never appears in any test output

When `RUN_REAL=1` the recorded responses are ignored; the real client posts to the live endpoint. Accuracy assertions still run — the curated fixtures are simple enough that any reasonable chat model should beat the 20 % baseline.

---

## File layout

```
test/eval/
  fixtures/
    rerank-fixtures.json    # 10 query → candidates → expectedTop1/Top3 scenarios
    rerank-responses.json   # canned re-rank responses keyed by query string
  rerank.eval.ts            # harness (excluded from default pnpm test)
```

The harness is a standard **vitest suite** under `test/eval/rerank.eval.ts`. It runs via the separate `vitest.eval.config.ts` (which includes `**/*.eval.ts`) and is **excluded** from the default `vitest.config.ts` run by the `exclude: ['test/eval/**/*.eval.ts']` pattern.

---

## How to add a new fixture

**Step 1 — edit `test/eval/fixtures/rerank-fixtures.json`**

Add a new JSON object to the array:

```json
{
  "query": "your search query here",
  "candidates": [
    {"id": "a", "title": "...", "url": "https://...", "snippet": "..."},
    {"id": "b", "title": "...", "url": "https://...", "snippet": "..."},
    {"id": "c", "title": "...", "url": "https://...", "snippet": "..."},
    {"id": "d", "title": "...", "url": "https://...", "snippet": "..."},
    {"id": "e", "title": "...", "url": "https://...", "snippet": "..."}
  ],
  "expectedTop1": "b",
  "expectedTop3": ["b", "c", "d"]
}
```

- List candidates in **baseline (bad) order** — `candidates[0].id` should **not** be `expectedTop1` unless this is an intentional negative case (already-optimal ordering).
- Use short unique `id` strings (`"a"`–`"e"` or descriptive slugs). IDs only need to be unique within the same fixture.

**Step 2 — edit `test/eval/fixtures/rerank-responses.json`**

Add the canned response keyed by the exact query string:

```json
"your search query here": ["b", "c", "d", "a", "e"]
```

The response is the **ideal re-ranked order** that a good model would return. It must place `expectedTop1` at index 0 and `expectedTop3` members within the first three positions.

**Step 3 — verify**

```bash
pnpm test:eval
```

The summary table should now show 11 rows, and the accuracy assertions should still pass.

---

## Known limits

- **Signal only, not a leaderboard.** 8–12 fixtures cannot distinguish between model quality tiers; they only detect a fully broken re-rank path.
- **Canned responses are curated.** The offline mode measures the plumbing, not the model. Use `RUN_REAL=1` periodically to validate model behaviour.
- **Cache is cleared per fixture.** The LRU cache in `rerankTop20` is flushed before each call so fixtures don't interfere with each other.
- **No latency measurement.** The offline run skips all network I/O; latency is only observable with `RUN_REAL=1`.
