import { describe, it, expect, beforeEach, vi } from 'vitest';
import { items } from '../../../src/storage/items.js';
import { createLex } from '../../../src/query/lex.js';
import { initEngine, search, __test__ } from '../../../src/query/engine.js';
import type { Item } from '../../../src/shared/item-types.js';
import type { DotFn } from '../../../src/query/dot-wasm.js';

// ─── mock router ─────────────────────────────────────────────────────────────

vi.mock('../../../src/models/router.js', () => ({
  embedQuery: vi.fn().mockResolvedValue(new Float32Array(4).fill(0.5)),
  embedIndex: vi.fn().mockResolvedValue([]),
}));

// Import the mocked module so tests can control the mock
import { embedQuery as mockEmbedQuery } from '../../../src/models/router.js';

// ─── Rerank / platform mocks (fire-and-forget path) ──────────────────────────

const {
  mockGetFeatureFlag,
  mockGetRemoteConfig,
  mockGetRemoteApiKey,
  mockRerankTop20,
  mockSendMessage,
} = vi.hoisted(() => ({
  mockGetFeatureFlag: vi.fn().mockResolvedValue(false),
  mockGetRemoteConfig: vi.fn().mockResolvedValue(null),
  mockGetRemoteApiKey: vi.fn().mockResolvedValue(null),
  mockRerankTop20: vi.fn().mockResolvedValue({ refineToken: '', orderedIds: [] }),
  mockSendMessage: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../src/shared/features.js', () => ({
  getFeatureFlag: mockGetFeatureFlag,
}));
vi.mock('../../../src/storage/remote-config.js', () => ({
  getRemoteConfig: mockGetRemoteConfig,
}));
vi.mock('../../../src/storage/settings-secret.js', () => ({
  getRemoteApiKey: mockGetRemoteApiKey,
}));
vi.mock('../../../src/query/rerank.js', () => ({
  rerankTop20: mockRerankTop20,
}));
vi.mock('../../../src/platform/index.js', () => ({
  browser: { runtime: { sendMessage: mockSendMessage } },
}));
vi.mock('../../../src/storage/snippets.js', () => ({
  snippets: { getByItemId: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../../../src/shared/log.js', () => ({
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

// ─── helpers ─────────────────────────────────────────────────────────────────

let _seq = 0;
function makeItem(
  overrides: Partial<Item> & { id: string; source: Item['source'] },
): Omit<Item, 'canonicalUrl' | 'domain'> {
  _seq++;
  return {
    url: `https://item${_seq}.example.com/page`,
    title: `Item ${overrides.id}`,
    createdAt: Date.now(),
    visitCount: 1,
    ...overrides,
  };
}

/** Identity dot product — keeps tests deterministic without WASM. */
const realDot: DotFn = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/**
 * Seeds the five canonical items and adds them to lex.
 * Returns the persisted items and the lex index.
 */
async function seedFive() {
  const now = Date.now();
  const lex = createLex();

  const js = await items.upsert(makeItem({
    id: 'js-1', source: 'bookmark',
    url: 'https://javascript.info/',
    title: 'JavaScript — The Modern Tutorial',
    createdAt: now, lastVisitAt: now,
  }));
  const py = await items.upsert(makeItem({
    id: 'py-1', source: 'history',
    url: 'https://docs.python.org/',
    title: 'Python Documentation',
    createdAt: now, lastVisitAt: now,
  }));
  const ts = await items.upsert(makeItem({
    id: 'ts-1', source: 'tab',
    url: 'https://www.typescriptlang.org/',
    title: 'TypeScript — JavaScript With Syntax For Types',
    createdAt: now, lastVisitAt: now,
  }));
  const rs = await items.upsert(makeItem({
    id: 'rs-1', source: 'bookmark',
    url: 'https://www.rust-lang.org/',
    title: 'Rust Programming Language',
    createdAt: now, lastVisitAt: now,
  }));
  const go = await items.upsert(makeItem({
    id: 'go-1', source: 'history',
    url: 'https://go.dev/',
    title: 'Go — Build Simple Reliable Software',
    createdAt: now, lastVisitAt: now,
  }));

  for (const it of [js, py, ts, rs, go]) {
    lex.add({ id: it.id, title: it.title, url: it.url });
  }

  return { js, py, ts, rs, go, lex };
}

// ─── tests ────────────────────────────────────────────────────────────────────

describe('engine', () => {
  beforeEach(() => {
    __test__.reset();
    vi.mocked(mockEmbedQuery).mockResolvedValue(new Float32Array(4).fill(0.5));
    _seq = 0;
    // Reset fire-and-forget mocks to safe defaults (flag off → no broadcast).
    mockGetFeatureFlag.mockResolvedValue(false);
    mockGetRemoteConfig.mockResolvedValue(null);
    mockGetRemoteApiKey.mockResolvedValue(null);
    mockRerankTop20.mockResolvedValue({ refineToken: '', orderedIds: [] });
    mockSendMessage.mockResolvedValue(undefined);
  });

  // ── 1. not initialised ────────────────────────────────────────────────────
  it('throws if initEngine not called before search', async () => {
    await expect(search('typescript')).rejects.toThrow('engine not initialised');
  });

  // ── 2. end-to-end ordering ────────────────────────────────────────────────
  it('returns results ordered by score desc; TypeScript item ranks first for "typescript" query', async () => {
    const { lex } = await seedFive();
    initEngine({ lex, dot: realDot });

    const { results, trace } = await search('typescript');

    expect(results.length).toBeGreaterThan(0);
    // TypeScript item should rank first — it has lex hit + title_prefix
    expect(results[0].id).toBe('ts-1');
    // Scores must be descending
    for (let i = 1; i < results.length; i++) {
      expect(results[i - 1].score).toBeGreaterThanOrEqual(results[i].score);
    }
    expect(trace.candidateCount).toBeGreaterThan(0);
    expect(trace.scored).toBeGreaterThan(0);
    expect(trace.kept).toBe(results.length);
  });

  // ── 3. abort at entry ─────────────────────────────────────────────────────
  it('throws AbortError immediately when signal is already aborted', async () => {
    const { lex } = await seedFive();
    initEngine({ lex, dot: realDot });

    const ctrl = new AbortController();
    ctrl.abort();

    const err = await search('typescript', { signal: ctrl.signal }).catch(e => e);
    expect(err).toBeInstanceOf(DOMException);
    expect(err.name).toBe('AbortError');
  });

  // ── 4. abort mid-search ───────────────────────────────────────────────────
  it('throws AbortError when signal is aborted inside embedQuery', async () => {
    const { lex } = await seedFive();
    initEngine({ lex, dot: realDot });

    const ctrl = new AbortController();

    // Abort inside the embedQuery mock (fires between getCandidates and score)
    vi.mocked(mockEmbedQuery).mockImplementation(async () => {
      ctrl.abort();
      return new Float32Array(4).fill(0.5);
    });

    const err = await search('typescript', { signal: ctrl.signal }).catch(e => e);
    expect(err).toBeInstanceOf(DOMException);
    expect(err.name).toBe('AbortError');
  });

  // ── 5. dedup keeps higher-scoring copy ────────────────────────────────────
  it('dedup by canonicalUrl keeps only the highest-scoring copy', async () => {
    const lex = createLex();
    const now = Date.now();

    // Two items with the same canonicalUrl (both resolve to example.com/page)
    const itemA = await items.upsert({
      id: 'dup-a',
      source: 'bookmark',
      url: 'https://example.com/page',
      title: 'TypeScript Duplicate A',
      createdAt: now, lastVisitAt: now, visitCount: 5,
    });
    const itemB = await items.upsert({
      id: 'dup-b',
      source: 'history',
      url: 'https://example.com/page',  // same canonical URL
      title: 'TypeScript Duplicate B',
      createdAt: now, lastVisitAt: now, visitCount: 1,
    });

    lex.add({ id: itemA.id, title: itemA.title, url: itemA.url });
    lex.add({ id: itemB.id, title: itemB.title, url: itemB.url });

    // Dot mock: return higher semantic score for dup-a (bookmark → source weight also higher)
    const dotMock: DotFn = () => {
      // Return a fixed value; source weight differentiates bookmark vs history
      return 0.5;
    };

    initEngine({ lex, dot: dotMock });

    const { results } = await search('typescript');

    // Only one result for the shared canonicalUrl
    const duped = results.filter(r => r.canonicalUrl === itemA.canonicalUrl);
    expect(duped.length).toBe(1);
    // The bookmark (dup-a) scores higher than history (dup-b)
    expect(duped[0].id).toBe('dup-a');
  });

  // ── 6. below floor → empty results ────────────────────────────────────────
  it('returns empty results for gibberish query with no lex matches', async () => {
    const { lex } = await seedFive();
    initEngine({ lex, dot: realDot });

    // Pure gibberish that won't match any lex entry → getCandidates returns []
    const { results, trace } = await search('xyzzyqqqnonsense999blorp');

    expect(results).toEqual([]);
    expect(trace.candidateCount).toBe(0);
    expect(trace.scored).toBe(0);
    expect(trace.kept).toBe(0);
  });

  // ── 7. trace.ms is populated ──────────────────────────────────────────────
  it('trace.ms is a non-negative number', async () => {
    const { lex } = await seedFive();
    initEngine({ lex, dot: realDot });

    const { trace } = await search('typescript');

    expect(typeof trace.ms).toBe('number');
    expect(trace.ms).toBeGreaterThanOrEqual(0);
  });

  // ── 8. matchedFactors lists factors above SCORE_FLOOR/2 ──────────────────
  it('matchedFactors lists factor names with value >= SCORE_FLOOR/2', async () => {
    const { lex } = await seedFive();
    vi.mocked(mockEmbedQuery).mockResolvedValue(new Float32Array(4).fill(0.5));

    initEngine({ lex, dot: realDot });

    const { results } = await search('typescript');

    expect(results.length).toBeGreaterThan(0);
    const top = results[0]; // TypeScript item

    // lex and recency should definitely be above threshold for a fresh, matched item
    expect(top.matchedFactors).toContain('lex');
    expect(top.matchedFactors).toContain('recency');
    // All factor names in matchedFactors must be valid
    const validNames = ['semantic', 'lex', 'title_prefix', 'source', 'recency', 'domain_boost'];
    for (const f of top.matchedFactors) {
      expect(validNames).toContain(f);
    }
    // domain_boost should be absent: no boostedDomains configured, so all items have 0 domain_boost
    expect(top.matchedFactors).not.toContain('domain_boost');

    // factors object is present and matches ScoreFactors shape
    expect(top.factors).toBeDefined();
    expect(typeof top.factors.semantic).toBe('number');
    expect(typeof top.factors.lex).toBe('number');
    expect(typeof top.factors.recency).toBe('number');
    expect(top.factors.lex).toBeGreaterThan(0);
    expect(top.factors.recency).toBeGreaterThan(0);
  });

  // ── 9. halflife override is threaded through ────────────────────────────────
  it('halflife override from getSettings is threaded through scorer', async () => {
    const lex = createLex();
    const now = Date.now();
    // Item visited 14 days ago
    const twoWeeksAgo = now - (14 * 86_400_000);
    const item = await items.upsert(makeItem({
      id: 'halflife-override',
      source: 'history',
      title: 'Test Item',
      lastVisitAt: twoWeeksAgo,
    }));

    lex.add({ id: item.id, title: item.title, url: item.url });

    // Mock getSettings to return a 7-day halflife (custom setting)
    const mockGetSettings = vi.fn(async () => ({
      scoreFloor: 0,
      halflifeDays: 7,  // 7-day halflife
    }));

    initEngine({ lex, dot: realDot, getSettings: mockGetSettings });

    const { results: resultsWithShortHalflife } = await search('test');

    // Reset and search with default 30-day halflife
    __test__.reset();
    initEngine({ lex, dot: realDot });

    const { results: resultsWithDefaultHalflife } = await search('test');

    // The same item should have lower recency score with shorter halflife (steeper decay)
    const itemShort = resultsWithShortHalflife.find(r => r.id === 'halflife-override');
    const itemDefault = resultsWithDefaultHalflife.find(r => r.id === 'halflife-override');

    if (itemShort && itemDefault) {
      // 7-day halflife should produce lower recency factor
      expect(itemShort.factors.recency).toBeLessThan(itemDefault.factors.recency);
      // And thus lower total score
      expect(itemShort.score).toBeLessThan(itemDefault.score);
    }
  });

  // ── 10. search() response includes a refineToken ────────────────────────────
  it('search() response includes a refineToken string', async () => {
    const { lex } = await seedFive();
    initEngine({ lex, dot: realDot });

    const response = await search('typescript');

    expect(typeof response.refineToken).toBe('string');
    expect(response.refineToken!.length).toBeGreaterThan(0);
  });

  // ── 11–13. refine-ready broadcast ───────────────────────────────────────────
  describe('refine-ready broadcast', () => {
    const CFG = { provider: 'openai' as const, baseUrl: 'http://x', embedModel: 'm', chatModel: 'm' };
    const ORDERED = ['ts-1', 'js-1', 'py-1'];

    beforeEach(() => {
      mockSendMessage.mockClear();
      mockRerankTop20.mockClear();
    });

    // ── 11. flag off → no broadcast ───────────────────────────────────────────
    it('does not broadcast when RERANK flag is off', async () => {
      mockGetFeatureFlag.mockResolvedValue(false);
      const { lex } = await seedFive();
      initEngine({ lex, dot: realDot });

      // 'javascript' matches both js-1 and ts-1 (both have 'JavaScript' in title).
      await search('javascript');
      // Allow the fire-and-forget microtasks to drain.
      await new Promise(r => setTimeout(r, 0));

      expect(mockSendMessage).not.toHaveBeenCalled();
    });

    // ── 12. flag on + remote configured + results ≥ 2 → broadcast fires ──────
    it('broadcasts refine-ready with matching refineToken when flag is on and remote is configured', async () => {
      mockGetFeatureFlag.mockResolvedValue(true);
      mockGetRemoteConfig.mockResolvedValue(CFG);
      mockGetRemoteApiKey.mockResolvedValue('sk-test');
      mockRerankTop20.mockImplementation(async (input) => ({
        refineToken: input.refineToken,
        orderedIds: ORDERED,
      }));

      const { lex } = await seedFive();
      initEngine({ lex, dot: realDot });

      // 'javascript' matches both js-1 and ts-1 (≥2 results), so the broadcast fires.
      const response = await search('javascript');
      // Drain fire-and-forget (dynamic imports + async mock calls) with a few ticks.
      await new Promise(r => setTimeout(r, 20));

      expect(mockSendMessage).toHaveBeenCalledTimes(1);
      const [msg] = mockSendMessage.mock.calls[0] as [{ type: string; refineToken: string; orderedIds: string[] }];
      expect(msg.type).toBe('refine-ready');
      expect(msg.refineToken).toBe(response.refineToken);
      expect(msg.orderedIds).toEqual(ORDERED);
    });

    // ── 13. broadcast never mutates the returned results ──────────────────────
    it('broadcast does not mutate the returned results array', async () => {
      mockGetFeatureFlag.mockResolvedValue(true);
      mockGetRemoteConfig.mockResolvedValue(CFG);
      mockGetRemoteApiKey.mockResolvedValue('sk-test');
      mockRerankTop20.mockImplementation(async (input: { refineToken: string; candidates: Array<{ id: string }> }) => ({
        refineToken: input.refineToken,
        orderedIds: [...input.candidates.map(c => c.id)].reverse(),
      }));

      const { lex } = await seedFive();
      initEngine({ lex, dot: realDot });

      // 'javascript' → ≥2 results → fire-and-forget runs.
      const { results } = await search('javascript');
      const snapshotBefore = results.map(r => r.id);

      await new Promise(r => setTimeout(r, 20));

      // Verify the original array was not mutated.
      expect(results.map(r => r.id)).toEqual(snapshotBefore);
    });
  });
});
