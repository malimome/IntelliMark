import { rewriteQuery, type RewrittenQuery } from './rewrite.js';
import { parseFilters, type ParsedFilters } from './filters.js';
import { getCandidates } from './candidates.js';
import { scoreCandidates, type ScoreFactors } from './score.js';
import { embedQuery } from '../models/router.js';
import type { LexIndex } from './lex.js';
import type { DotFn } from './dot-wasm.js';
import type { Source } from '../shared/item-types.js';
import { SCORE_FLOOR, DEDUP_KEY, SEARCH_SETTINGS_DEFAULT } from '../shared/config.js';

// ─── Public types ─────────────────────────────────────────────────────────────

export type RankedResult = {
  id: string;
  source: Source;
  title: string;
  url: string;
  canonicalUrl: string;
  score: number;
  matchedFactors: string[];
  factors: ScoreFactors;
};

export type SearchOptions = { limit?: number; signal?: AbortSignal; now?: number };

export type QueryTrace = {
  rewrite: RewrittenQuery;
  filters: ParsedFilters;
  candidateCount: number;
  scored: number;
  kept: number;
  ms: number;
};

export type SearchResponse = { results: RankedResult[]; trace: QueryTrace; refineToken?: string };

// ─── Module-scope singletons ──────────────────────────────────────────────────

let lex: LexIndex | undefined;
let dot: DotFn | undefined;
let getSearchSettings: (() => Promise<{ scoreFloor: number; halflifeDays: number }>) | undefined;

export function initEngine(deps: {
  lex: LexIndex;
  dot: DotFn;
  getSettings?: () => Promise<{ scoreFloor: number; halflifeDays: number }>;
}): void {
  lex = deps.lex;
  dot = deps.dot;
  getSearchSettings = deps.getSettings;
}

/** Exposed only for test isolation — not part of the public API. */
export const __test__ = {
  reset(): void {
    lex = undefined;
    dot = undefined;
    getSearchSettings = undefined;
  },
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function throwAbortError(): never {
  throw new DOMException('aborted', 'AbortError');
}

const FACTOR_KEYS: (keyof ScoreFactors)[] = [
  'semantic', 'lex', 'title_prefix', 'source', 'recency', 'domain_boost',
];
const FACTOR_THRESHOLD = SCORE_FLOOR / 2;

// ─── search() ─────────────────────────────────────────────────────────────────

export async function search(raw: string, opts?: SearchOptions): Promise<SearchResponse> {
  if (!lex || !dot) throw new Error('engine not initialised — call initEngine first');

  // Abort check at entry (before mark)
  if (opts?.signal?.aborted) throwAbortError();

  const limit = opts?.limit ?? 20;
  const now = opts?.now ?? Date.now();

  // Resolve per-search settings (optional override from stored meta)
  let scoreFloor: number = SEARCH_SETTINGS_DEFAULT.scoreFloor;
  let halflifeDays: number | undefined;
  if (getSearchSettings) {
    try {
      const s = await getSearchSettings();
      if (s) {
        scoreFloor = s.scoreFloor;
        halflifeDays = s.halflifeDays;
      }
    } catch {
      // ignore — fall back to default
    }
  }

  // 1. performance.mark (best-effort)
  let markSuccess = false;
  try {
    performance.mark('q-start');
    markSuccess = true;
  } catch {
    // fallback: will use Date.now clock
  }
  const startedAt = markSuccess ? null : Date.now();

  // 2–3. Rewrite + parse filters
  const rewrite = rewriteQuery(raw);
  const filters = parseFilters(rewrite.normalized, now);

  // 4. Abort check
  if (opts?.signal?.aborted) throwAbortError();

  // 5. Candidates
  const candidateSet = await getCandidates(filters, { limit, lex });

  // 6. Abort check
  if (opts?.signal?.aborted) throwAbortError();

  // 7. Empty candidates fast path
  if (candidateSet.items.length === 0) {
    return {
      results: [],
      trace: {
        rewrite, filters,
        candidateCount: 0, scored: 0, kept: 0,
        ms: elapsedMs(startedAt),
      },
    };
  }

  // 8. Lex hits map (second call — see Phase 4 note)
  const lexHitsList = lex.search(filters.text, limit * 4);
  const lexHits = new Map<string, number>();
  for (const h of lexHitsList) lexHits.set(h.id, h.score);

  // 9. Embed
  const queryText = filters.text || rewrite.normalized || raw;
  const queryVec = await embedQuery(queryText || 'x');

  // 10. Abort check
  if (opts?.signal?.aborted) throwAbortError();

  // 11. Score
  const scoredAll = await scoreCandidates({
    candidates: candidateSet.items,
    queryVec,
    queryTextLower: filters.text.toLowerCase(),
    lexHits,
    dot,
    now,
    halflifeMs: halflifeDays ? halflifeDays * 86_400_000 : undefined,
  });

  // 12. Abort check (contract: every await boundary)
  if (opts?.signal?.aborted) throwAbortError();

  // 13. Sort descending
  scoredAll.sort((a, b) => b.score - a.score);

  // 14. Dedup by canonicalUrl — keep first (highest-scoring due to sort)
  const seen = new Set<string>();
  const deduped = scoredAll.filter(r => {
    const key = (r.item as Record<string, unknown>)[DEDUP_KEY] as string;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // 15. Drop below floor
  const aboveFloor = deduped.filter(r => r.score >= scoreFloor);

  // 16. Slice
  const sliced = aboveFloor.slice(0, limit);

  // 17. Build RankedResult[]
  const results: RankedResult[] = sliced.map(r => ({
    id: r.item.id,
    source: r.item.source,
    title: r.item.title,
    url: r.item.url,
    canonicalUrl: r.item.canonicalUrl,
    score: r.score,
    matchedFactors: FACTOR_KEYS.filter(k => r.factors[k] >= FACTOR_THRESHOLD),
    factors: r.factors,
  }));

  // 18. Generate refineToken (stable across the lifetime of this response).
  const refineToken = crypto.randomUUID();

  // 19. Fire-and-forget rerank — does NOT mutate `results` in place.
  //     Broadcasts { type: 'refine-ready', refineToken, orderedIds } when RERANK is
  //     enabled, remote is configured, and there are enough results to re-order.
  void (async () => {
    try {
      if (results.length < 2) return;

      const [{ getFeatureFlag }, { getRemoteConfig }, { getRemoteApiKey }] = await Promise.all([
        import('../shared/features.js'),
        import('../storage/remote-config.js'),
        import('../storage/settings-secret.js'),
      ]);

      if (!await getFeatureFlag('RERANK')) return;
      const cfg = await getRemoteConfig();
      if (!cfg) return;
      const apiKey = await getRemoteApiKey(cfg.provider);
      if (!apiKey) return;

      // Build candidate text from the already-resolved RankedResult fields.
      const top20 = results.slice(0, 20);
      let snippetsGetByItemId: ((id: string) => Promise<{ chunks: { text: string }[] } | undefined>) | undefined;
      try {
        const mod = await import('../storage/snippets.js');
        snippetsGetByItemId = (id: string) => mod.snippets.getByItemId(id);
      } catch { /* snippets are optional */ }

      const candidates = await Promise.all(
        top20.map(async r => {
          let snippet = '';
          if (snippetsGetByItemId) {
            try {
              const row = await snippetsGetByItemId(r.id);
              snippet = row?.chunks[0]?.text?.slice(0, 300) ?? '';
            } catch { /* skip */ }
          }
          return { id: r.id, text: `${r.title} ${r.url}${snippet ? ' ' + snippet : ''}` };
        }),
      );

      const { rerankTop20 } = await import('./rerank.js');
      const { orderedIds } = await rerankTop20({ refineToken, query: raw, candidates });

      /**
       * Broadcasts the re-ranked order to all extension contexts.
       * Shape: { type: 'refine-ready', refineToken: string, orderedIds: string[] }
       * Consumed by the popup's refine-ready listener (Task 7).
       */
      const { browser } = await import('../platform/index.js');
      await browser.runtime.sendMessage({ type: 'refine-ready', refineToken, orderedIds });
    } catch (err) {
      try {
        const { log } = await import('../shared/log.js');
        log.warn('rerank fire-and-forget error', { err });
      } catch { /* noop */ }
    }
  })();

  // 20. Build trace + return
  return {
    results,
    trace: {
      rewrite, filters,
      candidateCount: candidateSet.items.length,
      scored: scoredAll.length,
      kept: sliced.length,
      ms: elapsedMs(startedAt),
    },
    refineToken,
  };
}

// ─── Timing helper ────────────────────────────────────────────────────────────

function elapsedMs(startedAt: number | null): number {
  // If we used performance.mark, try to measure with performance API
  if (startedAt === null) {
    try {
      const measure = performance.measure('q', 'q-start');
      return measure.duration;
    } catch {
      return 0;
    }
  }
  // Fallback: use Date.now() on both endpoints
  return Math.max(0, Date.now() - startedAt);
}
