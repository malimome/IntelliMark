import type { Item } from '../shared/item-types.js';
import type { DotFn } from './dot-wasm.js';
import { vectors, decodeFp16 } from '../storage/vectors.js';
import { SCORE_WEIGHTS, TIME_DECAY_HALFLIFE_DAYS } from '../shared/config.js';

export type ScoreFactors = {
  semantic: number;
  lex: number;
  title_prefix: number;
  source: number;
  recency: number;
  domain_boost: number;
};

export type ScoredResult = { item: Item; score: number; factors: ScoreFactors };

const HALFLIFE_MS = TIME_DECAY_HALFLIFE_DAYS * 86_400_000;

export async function scoreCandidates(args: {
  candidates: Item[];
  queryVec: Float32Array;
  queryTextLower: string;
  lexHits: Map<string, number>;
  dot: DotFn;
  now: number;
  boostedDomains?: Set<string>;
  halflifeMs?: number;
}): Promise<ScoredResult[]> {
  const { candidates, queryVec, queryTextLower, lexHits, dot, now, boostedDomains, halflifeMs } = args;

  // Use provided halflifeMs, or fall back to CONFIG constant
  const halflifeMsToUse = halflifeMs ?? HALFLIFE_MS;

  // Load all vectors in parallel
  const vectorRows = await Promise.all(
    candidates.map(c => c.vectorHash ? vectors.get(c.vectorHash) : Promise.resolve(undefined)),
  );

  // Compute raw lex values and find max for normalisation
  const rawLex = candidates.map(c => lexHits.get(c.id) ?? 0);
  const maxLex = rawLex.reduce((m, v) => (v > m ? v : m), 0);

  return candidates.map((item, i) => {
    // semantic
    const row = vectorRows[i];
    let semantic = 0;
    if (row) {
      const itemVec = decodeFp16(row.bytes);
      const raw = dot(queryVec, itemVec);
      semantic = raw < 0 ? 0 : raw;
    }

    // lex (normalised)
    const lex = maxLex > 0 ? rawLex[i] / maxLex : 0;

    // title_prefix
    const title_prefix =
      queryTextLower.length > 0 && item.title.toLowerCase().startsWith(queryTextLower) ? 1 : 0;

    // source — already weighted (stored directly as the weight value)
    const source = SCORE_WEIGHTS.source[item.source];

    // recency
    const timestamp = item.lastVisitAt ?? item.createdAt;
    const recency = Math.min(1, Math.max(0, Math.pow(0.5, (now - timestamp) / halflifeMsToUse)));

    // domain_boost
    const domain_boost = boostedDomains?.has(item.domain) ? 1 : 0;

    const factors: ScoreFactors = { semantic, lex, title_prefix, source, recency, domain_boost };

    const score =
      SCORE_WEIGHTS.semantic * factors.semantic +
      SCORE_WEIGHTS.lex * factors.lex +
      SCORE_WEIGHTS.title_prefix * factors.title_prefix +
      factors.source +                               // already weighted
      SCORE_WEIGHTS.recency * factors.recency +
      SCORE_WEIGHTS.domain_boost * factors.domain_boost;

    return { item, score, factors };
  });
}
