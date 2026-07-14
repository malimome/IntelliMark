/**
 * Eval harness core — runEval() seeds fake-idb, runs 30 golden queries
 * through engine.search(), and computes recall@5.
 *
 * Used by both `pnpm test:eval` (via self-test.test.ts) and the
 * `--update-baseline` developer workflow.
 */

import { IDBFactory } from 'fake-indexeddb';
import { installPseudoEmbedder } from './pseudo-embed.js';
import { seedProfile } from './seed.js';
import { loadDot } from '../../src/query/dot-wasm.js';
import { initEngine, search, __test__ as engineTest } from '../../src/query/engine.js';
import { GOLDEN_RECALL_TOLERANCE } from '../../src/shared/config.js';
import golden from './golden.json';
import baseline from './baseline.json';

export type QueryResult = {
  query: string;
  expected: string[];
  hits: number;
  recall: number;
};

export type EvalResult = {
  recallAt5: number;
  perQuery: QueryResult[];
};

function resetIdb(): void {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
}

/**
 * Runs the full eval pipeline:
 * 1. Resets IDB and engine state.
 * 2. Installs pseudo-embedder.
 * 3. Seeds 30 items.
 * 4. Runs 30 golden queries.
 * 5. Computes and returns recall@5.
 */
export async function runEval(): Promise<EvalResult> {
  // Reset to a clean slate
  resetIdb();
  engineTest.reset();
  installPseudoEmbedder();

  const lex = await seedProfile();
  const dot = await loadDot();
  initEngine({ lex, dot });

  const perQuery: QueryResult[] = [];
  let totalRecall = 0;

  for (const { query, expectedIds } of golden) {
    const { results } = await search(query, { limit: 5 });
    const hitCount = expectedIds.filter(id => results.some(r => r.id === id)).length;
    const recall = hitCount / expectedIds.length;
    totalRecall += recall;
    perQuery.push({ query, expected: expectedIds, hits: hitCount, recall });
  }

  const recallAt5 = totalRecall / golden.length;
  return { recallAt5, perQuery };
}

export { GOLDEN_RECALL_TOLERANCE };
export const baselineRecall: number = (baseline as { recallAt5: number }).recallAt5;
