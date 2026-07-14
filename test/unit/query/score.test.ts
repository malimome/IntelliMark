import { describe, it, expect } from 'vitest';
import { scoreCandidates } from '../../../src/query/score.js';
import { items } from '../../../src/storage/items.js';
import { vectors, encodeFp16 } from '../../../src/storage/vectors.js';
import { SCORE_WEIGHTS, TIME_DECAY_HALFLIFE_DAYS } from '../../../src/shared/config.js';
import type { Item } from '../../../src/shared/item-types.js';

// ─── helpers ────────────────────────────────────────────────────────────────

let _seq = 0;
function makeItem(overrides: Partial<Item> & { id: string; source: Item['source'] }): Omit<Item, 'canonicalUrl' | 'domain'> {
  _seq++;
  return {
    url: `https://example${_seq}.com/page`,
    title: `Item ${overrides.id}`,
    createdAt: 1_000_000,
    visitCount: 1,
    ...overrides,
  };
}

/** Simple dot product for a same-direction unit vector. */
function unitVec(dim: number, v = 0.5): Float32Array {
  const a = new Float32Array(dim).fill(v);
  // L2-normalise
  const norm = Math.sqrt(a.reduce((s, x) => s + x * x, 0));
  return a.map(x => x / norm);
}

/** Identity dot (no WASM needed in tests). */
const dot = (a: Float32Array, b: Float32Array): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

async function seedVector(hash: string, vec: Float32Array): Promise<void> {
  const bytes = encodeFp16(vec);
  // Use getOrPut with proper signature: hash, vec, norm, modelId
  await vectors.getOrPut(hash, vec, 1.0, 'test-model');
  void bytes; // just to satisfy lint
}

const HALFLIFE_MS = TIME_DECAY_HALFLIFE_DAYS * 86_400_000;

// ─── tests ──────────────────────────────────────────────────────────────────

describe('scoreCandidates', () => {

  // 1. Perfect semantic hit dominates when both have zero lex
  it('perfect semantic hit dominates when both have zero lex', async () => {
    const now = Date.now();
    const qVec = unitVec(4);

    const item1 = await items.upsert(makeItem({ id: 'sem-hi', source: 'bookmark', title: 'Match', lastVisitAt: now, vectorHash: 'vhash-hi' }));
    const item2 = await items.upsert(makeItem({ id: 'sem-lo', source: 'bookmark', title: 'Other', lastVisitAt: now, vectorHash: 'vhash-lo' }));

    // item1 → same direction as qVec (dot ≈ 1)
    await seedVector('vhash-hi', qVec);
    // item2 → genuinely orthogonal vector (dot = 0)
    const perpRaw = new Float32Array([1, -1, 0, 0]);
    const norm = Math.sqrt(2);
    const perpVec = perpRaw.map(x => x / norm);
    await seedVector('vhash-lo', perpVec);

    const results = await scoreCandidates({
      candidates: [item1, item2],
      queryVec: qVec,
      queryTextLower: '',
      lexHits: new Map(),
      dot,
      now,
    });

    // Look up both results by id (not by order, since scoreCandidates returns input order)
    const hiResult = results.find(r => r.item.id === 'sem-hi')!;
    const loResult = results.find(r => r.item.id === 'sem-lo')!;
    expect(hiResult.factors.semantic).toBeGreaterThan(loResult.factors.semantic);
    expect(hiResult.score).toBeGreaterThan(loResult.score);
  });

  // 2. Title-prefix bumps ties
  it('title-prefix bumps ties: equal semantic, prefix-matching title scores higher', async () => {
    const now = Date.now();
    // Both items share the same vector → same semantic score
    const sharedVec = unitVec(4);

    const item1 = await items.upsert(makeItem({ id: 'prefix-yes', source: 'history', title: 'typescript guide', lastVisitAt: now, vectorHash: 'vhash-shared' }));
    const item2 = await items.upsert(makeItem({ id: 'prefix-no', source: 'history', title: 'some other title', lastVisitAt: now, vectorHash: 'vhash-shared' }));

    await seedVector('vhash-shared', sharedVec);

    const results = await scoreCandidates({
      candidates: [item1, item2],
      queryVec: sharedVec,
      queryTextLower: 'typescript',
      lexHits: new Map(),
      dot,
      now,
    });

    const r1 = results.find(r => r.item.id === 'prefix-yes')!;
    const r2 = results.find(r => r.item.id === 'prefix-no')!;
    expect(r1.factors.title_prefix).toBe(1);
    expect(r2.factors.title_prefix).toBe(0);
    expect(r1.score - r2.score).toBeCloseTo(SCORE_WEIGHTS.title_prefix, 5);
  });

  // 3. Recency decay
  it('item visited exactly one halflife ago gets recency=0.5', async () => {
    const now = Date.now();
    const item = await items.upsert(makeItem({
      id: 'recency-test',
      source: 'history',
      lastVisitAt: now - HALFLIFE_MS,
    }));

    const results = await scoreCandidates({
      candidates: [item],
      queryVec: new Float32Array(4),
      queryTextLower: '',
      lexHits: new Map(),
      dot,
      now,
    });

    expect(results[0].factors.recency).toBeCloseTo(0.5, 5);
  });

  // 4. Source weighting: bookmark > history at equal semantic
  it('bookmarks score higher than history at equal semantic', async () => {
    const now = Date.now();
    const sharedVec = unitVec(4);

    const bk = await items.upsert(makeItem({ id: 'src-bk', source: 'bookmark', lastVisitAt: now, vectorHash: 'vhash-src' }));
    const hist = await items.upsert(makeItem({ id: 'src-hist', source: 'history', lastVisitAt: now, vectorHash: 'vhash-src' }));

    await seedVector('vhash-src', sharedVec);

    const results = await scoreCandidates({
      candidates: [bk, hist],
      queryVec: sharedVec,
      queryTextLower: '',
      lexHits: new Map(),
      dot,
      now,
    });

    const bkResult = results.find(r => r.item.id === 'src-bk')!;
    const histResult = results.find(r => r.item.id === 'src-hist')!;
    expect(bkResult.factors.source).toBe(SCORE_WEIGHTS.source.bookmark);
    expect(histResult.factors.source).toBe(SCORE_WEIGHTS.source.history);
    expect(bkResult.score).toBeGreaterThan(histResult.score);
  });

  // 5. Vectorless item still scores via lex+title+source
  it('vectorless item scores via lex+title+source with semantic=0', async () => {
    const now = Date.now();
    const item = await items.upsert(makeItem({
      id: 'no-vec',
      source: 'bookmark',
      title: 'hello world',
      lastVisitAt: now,
      // no vectorHash
    }));

    const results = await scoreCandidates({
      candidates: [item],
      queryVec: new Float32Array(4).fill(1),
      queryTextLower: 'hello',
      lexHits: new Map([['no-vec', 5]]),
      dot,
      now,
    });

    expect(results[0].factors.semantic).toBe(0);
    expect(results[0].factors.title_prefix).toBe(1);
    expect(results[0].factors.lex).toBe(1); // only item, normalised to 1
    expect(results[0].score).toBeGreaterThan(0);
  });

  // 6. Lex-hit normalisation
  it('lex hits 10 and 5 normalise to factors.lex 1.0 and 0.5', async () => {
    const now = Date.now();
    const item1 = await items.upsert(makeItem({ id: 'lex-10', source: 'history', lastVisitAt: now }));
    const item2 = await items.upsert(makeItem({ id: 'lex-5', source: 'history', lastVisitAt: now }));

    const results = await scoreCandidates({
      candidates: [item1, item2],
      queryVec: new Float32Array(4),
      queryTextLower: '',
      lexHits: new Map([['lex-10', 10], ['lex-5', 5]]),
      dot,
      now,
    });

    const r1 = results.find(r => r.item.id === 'lex-10')!;
    const r2 = results.find(r => r.item.id === 'lex-5')!;
    expect(r1.factors.lex).toBeCloseTo(1.0, 5);
    expect(r2.factors.lex).toBeCloseTo(0.5, 5);
  });

  // 7. Domain boost
  it('item in boosted domains gets +SCORE_WEIGHTS.domain_boost; item outside gets +0', async () => {
    const now = Date.now();
    const sharedVec = unitVec(4);

    const inDomain = await items.upsert(makeItem({
      id: 'domain-in',
      source: 'history',
      url: 'https://boosted.com/page',
      lastVisitAt: now,
      vectorHash: 'vhash-domain',
    }));
    const outDomain = await items.upsert(makeItem({
      id: 'domain-out',
      source: 'history',
      url: 'https://other.com/page',
      lastVisitAt: now,
      vectorHash: 'vhash-domain',
    }));

    await seedVector('vhash-domain', sharedVec);

    const boostedDomains = new Set(['boosted.com']);

    const results = await scoreCandidates({
      candidates: [inDomain, outDomain],
      queryVec: sharedVec,
      queryTextLower: '',
      lexHits: new Map(),
      dot,
      now,
      boostedDomains,
    });

    const rIn = results.find(r => r.item.id === 'domain-in')!;
    const rOut = results.find(r => r.item.id === 'domain-out')!;
    expect(rIn.factors.domain_boost).toBe(1);
    expect(rOut.factors.domain_boost).toBe(0);
    expect(rIn.score - rOut.score).toBeCloseTo(SCORE_WEIGHTS.domain_boost, 5);
  });

  // 8. Returned order matches input order
  it('returned order matches input order (no sorting by scorer)', async () => {
    const now = Date.now();
    const item1 = await items.upsert(makeItem({ id: 'order-a', source: 'history', lastVisitAt: now }));
    const item2 = await items.upsert(makeItem({ id: 'order-b', source: 'history', lastVisitAt: now }));
    const item3 = await items.upsert(makeItem({ id: 'order-c', source: 'history', lastVisitAt: now }));

    const results = await scoreCandidates({
      candidates: [item3, item1, item2],
      queryVec: new Float32Array(4),
      queryTextLower: '',
      lexHits: new Map(),
      dot,
      now,
    });

    expect(results.map(r => r.item.id)).toEqual(['order-c', 'order-a', 'order-b']);
  });

  // 9. Halflife override: 7-day halflife produces steeper decay than 30-day
  it('7-day halflife produces steeper decay than 30-day halflife for the same item age', async () => {
   const now = Date.now();
   // Item visited 14 days ago (2x a 7-day halflife, 0.47x a 30-day halflife)
   const twoWeeksAgo = now - (14 * 86_400_000);
   const item = await items.upsert(makeItem({
     id: 'halflife-decay',
     source: 'history',
     lastVisitAt: twoWeeksAgo,
   }));

   // Score with 7-day halflife (short decay)
   const results7day = await scoreCandidates({
     candidates: [item],
     queryVec: new Float32Array(4),
     queryTextLower: '',
     lexHits: new Map(),
     dot,
     now,
     halflifeMs: 7 * 86_400_000,  // 7-day halflife
   });

   // Score with 30-day halflife (long decay)
   const results30day = await scoreCandidates({
     candidates: [item],
     queryVec: new Float32Array(4),
     queryTextLower: '',
     lexHits: new Map(),
     dot,
     now,
     halflifeMs: 30 * 86_400_000,  // 30-day halflife
   });

   // 7-day halflife should produce lower recency score (steeper decay)
   const recency7day = results7day[0].factors.recency;
   const recency30day = results30day[0].factors.recency;
    
   expect(recency7day).toBeLessThan(recency30day);
   // Verify approximate values: 2x halflife should be ~0.25, and 0.47x should be ~0.72
   expect(recency7day).toBeCloseTo(0.25, 2);
   expect(recency30day).toBeCloseTo(0.72, 2);
  });
});
