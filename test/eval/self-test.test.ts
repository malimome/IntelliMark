/**
 * Self-test: asserts that recall@5 on the golden eval set meets the
 * committed baseline (within GOLDEN_RECALL_TOLERANCE), and that
 * snippet-only queries specifically hit recall@5 ≥ 0.7.
 *
 * Run via: pnpm test:eval
 */

import { describe, it, expect } from 'vitest';
import { runEval, GOLDEN_RECALL_TOLERANCE, baselineRecall } from './run.js';

/** IDs seeded exclusively via snippet text (no query terms in title/URL). */
const SNIPPET_ONLY_IDS = new Set([
  'snip-1', 'snip-2', 'snip-3', 'snip-4', 'snip-5',
  'snip-6', 'snip-7', 'snip-8', 'snip-9', 'snip-10',
  'snip-11', 'snip-12', 'snip-13', 'snip-14', 'snip-15',
  'snip-16', 'snip-17', 'snip-18', 'snip-19', 'snip-20',
]);

describe('eval harness — recall@5', () => {
  it('recall@5 meets baseline within tolerance', async () => {
    const result = await runEval();

    const threshold = baselineRecall - GOLDEN_RECALL_TOLERANCE;
    const missed = result.perQuery.filter(q => q.recall < 1);

    if (missed.length > 0) {
      console.info(
        'Missed queries:\n' +
          missed.map(q => `  "${q.query}" → expected [${q.expected.join(', ')}] got ${q.hits}/${q.expected.length}`).join('\n'),
      );
    }

    console.info(`recall@5 = ${result.recallAt5.toFixed(4)} (baseline ${baselineRecall} − tol ${GOLDEN_RECALL_TOLERANCE} = ${threshold.toFixed(4)})`);

    expect(result.recallAt5).toBeGreaterThanOrEqual(threshold);
  }, 30_000);

  it('snippet-only queries hit recall@5 ≥ 0.70', async () => {
    const result = await runEval();

    const snippetQueries = result.perQuery.filter(q =>
      q.expected.some(id => SNIPPET_ONLY_IDS.has(id)),
    );

    const snippetRecall =
      snippetQueries.reduce((sum, q) => sum + q.recall, 0) / snippetQueries.length;

    const missed = snippetQueries.filter(q => q.recall < 1);
    if (missed.length > 0) {
      console.info(
        'Missed snippet-only queries:\n' +
          missed.map(q => `  "${q.query}" → expected [${q.expected.join(', ')}] got ${q.hits}/${q.expected.length}`).join('\n'),
      );
    }

    console.info(`snippet-only recall@5 = ${snippetRecall.toFixed(4)} (threshold 0.70)`);

    expect(snippetRecall, 'snippet-only recall@5 must be ≥ 0.70 — snippet regression detected').toBeGreaterThanOrEqual(0.70);
  }, 30_000);
});
