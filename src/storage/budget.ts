import { items } from './items.js';
import { vectors } from './vectors.js';
import { snippets } from './snippets.js';
import { STORAGE_BUDGET_BYTES, EVICT_WEIGHTS } from '../shared/config.js';
import type { Item } from '../shared/item-types.js';

export type SweepReport = {
  deletedItems: number;
  deletedVectors: number;
  deletedSnippets: number;
  bytesFreed: number;
  evictedItemIds: string[];
};

export type SweepOptions = { budgetBytes?: number; now?: number };

function evictScore(item: Item, now: number): number {
  const age = Math.max(1, now - (item.lastVisitAt ?? item.createdAt));
  const recency = 1 / Math.log2(1 + age / 86_400_000); // days
  const src = EVICT_WEIGHTS.source[item.source] ?? 1;
  const size = (item.byteSize ?? 0) * EVICT_WEIGHTS.size;
  return EVICT_WEIGHTS.recency * recency + src - size;
}

async function sweep(opts: SweepOptions = {}): Promise<SweepReport> {
  const now = opts.now ?? Date.now();
  const budgetBytes = opts.budgetBytes ?? STORAGE_BUDGET_BYTES;
  const all = await items.query({});
  const total = all.reduce((s, r) => s + (r.byteSize ?? 0), 0);

  let deletedItems = 0;
  let bytesFreed = 0;
  const evictedItemIds: string[] = [];

  if (total > budgetBytes) {
    const sorted = [...all].sort((a, b) => evictScore(a, now) - evictScore(b, now));
    let remaining = total;
    for (const row of sorted) {
      if (remaining <= budgetBytes) break;
      await items.delete(row.id);
      evictedItemIds.push(row.id);
      remaining -= row.byteSize ?? 0;
      bytesFreed += row.byteSize ?? 0;
      deletedItems += 1;
    }
  }

  // Orphan vectors / snippets
  const surviving = await items.query({});
  const usedVectorHashes = new Set(surviving.map((r) => r.vectorHash).filter(Boolean) as string[]);

  // Include snippet-chunk vectorHashes so they are not incorrectly treated as
  // orphans and deleted. Single getAll() + one filter pass keeps this O(1) IDB
  // transactions instead of O(surviving) sequential reads.
  const survivingIds = new Set(surviving.map((r) => r.id));
  const allSnippets = await snippets.getAll();
  for (const snippet of allSnippets) {
    if (!survivingIds.has(snippet.itemId)) continue;
    for (const chunk of snippet.chunks) {
      if (chunk.vectorHash) usedVectorHashes.add(chunk.vectorHash);
    }
  }

  const vecHashes = await vectors.listHashes();
  let deletedVectors = 0;
  for (const h of vecHashes) {
    if (!usedVectorHashes.has(h)) {
      await vectors.delete(h);
      deletedVectors += 1;
    }
  }

  return { deletedItems, deletedVectors, deletedSnippets: 0, bytesFreed, evictedItemIds };
}

export const budget = { sweep };
