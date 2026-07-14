import { describe, it, expect, vi, beforeEach } from 'vitest';
import { detectClusters, closeTabs, _resetDotCacheForTest, type TabWithVector } from '../../../src/query/tab-dedup.js';

// ─── Mock dot-wasm ─────────────────────────────────────────────────────────────

vi.mock('../../../src/query/dot-wasm.js', () => ({
  loadDot: vi.fn(async () => {
    // Plain JS dot product (vectors are pre-normalised by test helpers).
    return (a: Float32Array, b: Float32Array): number => {
      let s = 0;
      for (let i = 0; i < a.length; i++) s += a[i] * b[i];
      return s;
    };
  }),
}));

// ─── Mock platform (closeTabs uses dynamic import of browser) ──────────────────

const mockTabsRemove = vi.fn().mockResolvedValue(undefined);
vi.mock('../../../src/platform/index.js', () => ({
  browser: { tabs: { remove: mockTabsRemove } },
}));

// ─── Helpers ───────────────────────────────────────────────────────────────────

/** Builds a unit-normalised Float32Array from raw values. */
function unitVec(values: number[]): Float32Array {
  const v = new Float32Array(values);
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}

let _seq = 0;
function makeTab(overrides: Partial<TabWithVector> & { vector: Float32Array }): TabWithVector {
  const n = ++_seq;
  return {
    tabId: n,
    itemId: `item-${n}`,
    title: `Tab ${n}`,
    url: `https://example.com/${n}`,
    vectorHash: `hash-${n}`,
    ...overrides,
  };
}

beforeEach(() => {
  _seq = 0;
  _resetDotCacheForTest();
  mockTabsRemove.mockClear();
});

// ─── Tests ─────────────────────────────────────────────────────────────────────

describe('detectClusters', () => {
  it('returns [] for empty input', async () => {
    const result = await detectClusters([]);
    expect(result).toEqual([]);
  });

  it('groups two near-identical vectors into one cluster, leaving the far one out', async () => {
    // a and b are very close (dot ≈ 0.9998), c is orthogonal to both.
    const a = unitVec([1, 0.01, 0, 0]);
    const b = unitVec([1, 0.02, 0, 0]);
    const c = unitVec([0, 0, 1, 0]);

    const tab1 = makeTab({ vector: a });
    const tab2 = makeTab({ vector: b });
    const tab3 = makeTab({ vector: c });

    const clusters = await detectClusters([tab1, tab2, tab3]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].members).toHaveLength(2);
    // The far tab should not be in the cluster.
    const memberIds = clusters[0].members.map((m) => m.itemId);
    expect(memberIds).not.toContain(tab3.itemId);
  });

  it('excludes a pair whose similarity is below threshold (0.9)', async () => {
    // dot(a, b) ≈ 0.85 — below default threshold 0.9.
    // a = [1, 0], b normalised so dot(a,b) = 0.85.
    const a = unitVec([1, 0]);
    const sinPart = Math.sqrt(1 - 0.85 * 0.85);
    const b = new Float32Array([0.85, sinPart]); // already unit length

    const tab1 = makeTab({ vector: a });
    const tab2 = makeTab({ vector: b });

    const clusters = await detectClusters([tab1, tab2]);
    expect(clusters).toHaveLength(0);
  });

  it('caps input to maxItems (200 default) by tabId asc', async () => {
    // Build 201 identical vectors so all would cluster without the cap.
    const vec = unitVec([1, 0, 0]);
    const tabsWithVec: TabWithVector[] = Array.from({ length: 201 }, (_, i) => ({
      tabId: i + 1,
      itemId: `item-${i + 1}`,
      title: `Tab ${i + 1}`,
      url: `https://example.com/${i + 1}`,
      vectorHash: `hash-${i + 1}`,
      vector: vec,
    }));
    // Shuffle to verify sorting by tabId.
    tabsWithVec.sort(() => Math.random() - 0.5);

    const clusters = await detectClusters(tabsWithVec);
    // All 200 kept items are identical → one cluster of exactly 200.
    expect(clusters).toHaveLength(1);
    expect(clusters[0].members).toHaveLength(200);
    // tabId 201 should have been trimmed (highest tabId after sort+slice).
    const tabIds = clusters[0].members.map((m) => m.tabId);
    expect(tabIds).not.toContain(201);
  });

  it('respects a custom threshold', async () => {
    // dot(a, b) ≈ 0.927 — above 0.9 but below 0.99.
    // a = unitVec([1, 0.3]), b = unitVec([1, 0.8])
    const a = unitVec([1, 0.3, 0, 0]);
    const b = unitVec([1, 0.8, 0, 0]);

    const tab1 = makeTab({ vector: a });
    const tab2 = makeTab({ vector: b });

    // Should cluster at threshold=0.9 (dot ≈ 0.927 ≥ 0.9).
    const loose = await detectClusters([tab1, tab2], { threshold: 0.9 });
    expect(loose).toHaveLength(1);

    _resetDotCacheForTest();
    // Should NOT cluster at threshold=0.99 (dot ≈ 0.927 < 0.99).
    const strict = await detectClusters([tab1, tab2], { threshold: 0.99 });
    expect(strict).toHaveLength(0);
  });

  it('includes the representative member in the members array', async () => {
    const vec = unitVec([1, 0, 0]);
    const tab1 = makeTab({ itemId: 'item-zzz', vector: vec });
    const tab2 = makeTab({ itemId: 'item-aaa', vector: vec });

    const [cluster] = await detectClusters([tab1, tab2]);
    // representativeId is lexicographically smallest itemId.
    expect(cluster.representativeId).toBe('item-aaa');
    const memberIds = cluster.members.map((m) => m.itemId);
    expect(memberIds).toContain('item-aaa');
    expect(memberIds).toContain('item-zzz');
  });

  it('computes avgSimilarity correctly for a 3-member cluster', async () => {
    // Three vectors: a, b, c with known pairwise dots.
    const a = new Float32Array([1, 0, 0]);
    const b = new Float32Array([0.9, Math.sqrt(1 - 0.81), 0]); // dot(a,b) = 0.9
    // c normalised such that dot(a,c) ≈ 0.92, dot(b,c) computed below.
    const cx = 0.92;
    const cy = 0.1;
    const cz = Math.sqrt(Math.max(0, 1 - cx * cx - cy * cy));
    const c = new Float32Array([cx, cy, cz]);

    const tab1 = makeTab({ vector: a });
    const tab2 = makeTab({ vector: b });
    const tab3 = makeTab({ vector: c });

    // Compute expected avgSimilarity manually.
    function dot3(x: Float32Array, y: Float32Array): number {
      return x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
    }
    const s12 = dot3(a, b);
    const s13 = dot3(a, c);
    const s23 = dot3(b, c);
    const expected = (s12 + s13 + s23) / 3;

    const clusters = await detectClusters([tab1, tab2, tab3], { threshold: 0.85 });
    expect(clusters).toHaveLength(1);
    expect(clusters[0].members).toHaveLength(3);
    expect(clusters[0].avgSimilarity).toBeCloseTo(expected, 10);
  });
});

// ─── closeTabs ─────────────────────────────────────────────────────────────────

describe('closeTabs', () => {
  it('calls browser.tabs.remove and returns count', async () => {
    const result = await closeTabs([1, 2, 3]);
    expect(mockTabsRemove).toHaveBeenCalledWith([1, 2, 3]);
    expect(result).toEqual({ closed: 3 });
  });

  it('returns 0 for empty list', async () => {
    const result = await closeTabs([]);
    expect(result).toEqual({ closed: 0 });
  });
});
