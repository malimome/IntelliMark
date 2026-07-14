import { items } from '../storage/items.js';
import { runBulkPassIfNeeded } from '../indexer/bulk-pass.js';

export async function getBookmarkCount(): Promise<number> {
  return items.count('bookmark');
}

export async function startBulkIndex(): Promise<{ enqueued: number }> {
  await runBulkPassIfNeeded();
  return { enqueued: 0 };
}
