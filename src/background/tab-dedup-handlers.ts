import { browser } from '../platform/index.js';
import { items } from '../storage/items.js';
import { vectors, decodeFp16 } from '../storage/vectors.js';
import { snippets } from '../storage/snippets.js';
import { canonicalize } from '../indexer/canonicalize.js';
import { detectClusters, closeTabs, type Cluster } from '../query/tab-dedup.js';

// ─── tabDedupDetect ────────────────────────────────────────────────────────────

/**
 * Queries open tabs, resolves each to an indexed item and its representative
 * vector, runs cluster detection, and returns the clusters.
 *
 * Vector resolution order:
 *   1. item.vectorHash  (set by the indexer once the item is embedded)
 *   2. snippets first-chunk vectorHash  (set after snippet crawl)
 * Tabs without a resolvable vector are silently skipped.
 */
export async function tabDedupDetect(): Promise<Cluster[]> {
  const tabs = await browser.tabs.query({});

  const tabsWithVec = (
    await Promise.all(
      tabs.map(async (tab) => {
        if (!tab.id || !tab.url) return null;

        let canonicalUrl: string;
        try {
          ({ canonicalUrl } = canonicalize(tab.url));
        } catch {
          return null;
        }

        const item = await items.getByCanonicalUrl(canonicalUrl);
        if (!item) return null;

        // Resolve vector hash: prefer item-level, fall back to snippet chunk.
        let vectorHash: string | undefined = item.vectorHash;
        if (!vectorHash) {
          const snippet = await snippets.getByItemId(item.id);
          vectorHash = snippet?.chunks[0]?.vectorHash;
        }
        if (!vectorHash) return null;

        const row = await vectors.get(vectorHash);
        if (!row) return null;

        return {
          tabId: tab.id,
          itemId: item.id,
          title: item.title,
          url: item.url,
          vectorHash,
          vector: decodeFp16(row.bytes),
        };
      }),
    )
  ).filter((x): x is NonNullable<typeof x> => x !== null);

  return detectClusters(tabsWithVec);
}

// ─── tabDedupClose ─────────────────────────────────────────────────────────────

export async function tabDedupClose(tabIds: number[]): Promise<{ closed: number }> {
  return closeTabs(tabIds);
}

// ─── Handler registration ──────────────────────────────────────────────────────

export function registerTabDedupHandlers(
  registerHandler: (method: string, handler: (...args: unknown[]) => Promise<unknown>) => void,
): void {
  registerHandler('tab-dedup-detect', async () => tabDedupDetect());
  registerHandler('tab-dedup-close', async (tabIds) => tabDedupClose(tabIds as number[]));
}
