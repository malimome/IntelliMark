/**
 * Self-test: asserts that recall@5 on the golden eval set meets the
 * committed baseline (within GOLDEN_RECALL_TOLERANCE).
 *
 * Run via: pnpm test:eval
 */

import { describe, it, expect } from 'vitest';
import { runEval, GOLDEN_RECALL_TOLERANCE, baselineRecall } from './run.js';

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
});
