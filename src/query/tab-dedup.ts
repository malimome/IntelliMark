import { loadDot, type DotFn } from './dot-wasm.js';

// ─── Public types ──────────────────────────────────────────────────────────────

export interface TabWithVector {
  tabId: number;
  itemId: string;
  title: string;
  url: string;
  vectorHash: string;
  vector: Float32Array;
}

export interface ClusterMember {
  itemId: string;
  tabId: number;
  title: string;
  url: string;
}

export interface Cluster {
  representativeId: string;
  members: ClusterMember[];
  avgSimilarity: number;
}

export interface DetectOptions {
  threshold?: number;
  maxItems?: number;
}

// ─── Constants ─────────────────────────────────────────────────────────────────

const DEFAULT_THRESHOLD = 0.9;
const DEFAULT_MAX_ITEMS = 200;

// ─── Module-scope dot cache ────────────────────────────────────────────────────

let dotCache: DotFn | undefined;

async function getDot(): Promise<DotFn> {
  if (!dotCache) dotCache = await loadDot();
  return dotCache;
}

/** Exposed only for test isolation. */
export function _resetDotCacheForTest(): void {
  dotCache = undefined;
}

// ─── Union-Find helpers ────────────────────────────────────────────────────────

function makeParent(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

function find(parent: number[], x: number): number {
  if (parent[x] !== x) parent[x] = find(parent, parent[x]);
  return parent[x];
}

function union(parent: number[], x: number, y: number): void {
  parent[find(parent, x)] = find(parent, y);
}

// ─── detectClusters ────────────────────────────────────────────────────────────

/**
 * Groups open tabs into semantic clusters using cosine similarity (dot product
 * of unit-normalised vectors). Pairs with similarity ≥ threshold are unioned.
 * Singletons are discarded. Returns clusters sorted by size desc, then
 * avgSimilarity desc.
 */
export async function detectClusters(
  inputItems: TabWithVector[],
  opts?: DetectOptions,
): Promise<Cluster[]> {
  const threshold = opts?.threshold ?? DEFAULT_THRESHOLD;
  const maxItems = opts?.maxItems ?? DEFAULT_MAX_ITEMS;

  // Cap: sort by tabId asc then slice.
  let its = inputItems;
  if (its.length > maxItems) {
    its = [...inputItems].sort((a, b) => a.tabId - b.tabId).slice(0, maxItems);
  }

  if (its.length === 0) return [];

  const dot = await getDot();
  const n = its.length;

  // Build upper-triangle similarity matrix and union equal pairs.
  const parent = makeParent(n);
  // sims[i][j] (i < j) stores dot(a_i, a_j)
  const sims: Float64Array[] = Array.from({ length: n }, () => new Float64Array(n));

  for (let i = 0; i < n - 1; i++) {
    for (let j = i + 1; j < n; j++) {
      const sim = dot(its[i].vector, its[j].vector);
      sims[i][j] = sim;
      sims[j][i] = sim;
      if (sim >= threshold) union(parent, i, j);
    }
  }

  // Group indices by root.
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const root = find(parent, i);
    const g = groups.get(root);
    if (g) g.push(i);
    else groups.set(root, [i]);
  }

  const clusters: Cluster[] = [];

  for (const memberIndices of groups.values()) {
    if (memberIndices.length < 2) continue;

    // Sort members by itemId (lexicographic); first entry is the representative.
    const sorted = [...memberIndices].sort((a, b) =>
      its[a].itemId.localeCompare(its[b].itemId),
    );

    const representativeId = its[sorted[0]].itemId;

    // Mean pairwise similarity within cluster.
    let simSum = 0;
    let simCount = 0;
    for (let i = 0; i < memberIndices.length - 1; i++) {
      for (let j = i + 1; j < memberIndices.length; j++) {
        simSum += sims[memberIndices[i]][memberIndices[j]];
        simCount++;
      }
    }
    const avgSimilarity = simCount > 0 ? simSum / simCount : 0;

    clusters.push({
      representativeId,
      members: sorted.map((idx) => ({
        itemId: its[idx].itemId,
        tabId: its[idx].tabId,
        title: its[idx].title,
        url: its[idx].url,
      })),
      avgSimilarity,
    });
  }

  // Sort by size desc, then avgSimilarity desc.
  clusters.sort((a, b) => {
    const diff = b.members.length - a.members.length;
    return diff !== 0 ? diff : b.avgSimilarity - a.avgSimilarity;
  });

  return clusters;
}

// ─── closeTabs ─────────────────────────────────────────────────────────────────

/**
 * Removes the given tab IDs. The caller is responsible for confirming with the
 * user before invoking this function — it does NOT prompt.
 */
export async function closeTabs(tabIds: number[]): Promise<{ closed: number }> {
  const { browser } = await import('../platform/index.js');
  await (browser.tabs.remove as (ids: number[]) => Promise<void>)(tabIds);
  return { closed: tabIds.length };
}
