import { browser } from '../platform/index.js';
import { meta, META_KEYS } from '../storage/meta.js';
import { jobs } from '../storage/jobs.js';
import { log } from '../shared/log.js';
import { resolveFolderPath } from '../indexer/producers/bookmarks.js';
import type { IndexPayload } from '../indexer/handlers.js';

const MIGRATION_V2_DONE_KEY = 'migration:v2:done';

type LegacyBookmarkNode = {
  id: string;
  url?: string;
  title: string;
  parentId?: string;
  dateAdded?: number;
};

/** Count the number of ids in a legacy blob (array length or object key count). */
export function countLegacyIds(blob: unknown): number {
  if (Array.isArray(blob)) return blob.length;
  if (blob && typeof blob === 'object') return Object.keys(blob as Record<string, unknown>).length;
  return 0;
}

/** Read legacy blob from storage.local and set the migration-pending flag. */
export async function checkMigration(): Promise<boolean> {
  let result: Record<string, unknown>;
  try {
    result = await browser.storage.local.get(['bookmarks_index']) as Record<string, unknown>;
  } catch (err) {
    log.warn('[migration] checkMigration: storage.local.get failed', { err: String(err) });
    return false;
  }

  const blob = result['bookmarks_index'];
  if (!blob || countLegacyIds(blob) === 0) return false;

  await meta.set(META_KEYS.MIGRATION_PENDING, true);
  log.info('[migration] legacy bookmarks_index detected — migration pending');
  return true;
}

/** Resolve each legacy bookmark id to a full IndexPayload, enqueue all jobs,
 *  and only remove the legacy blob after every enqueue succeeds. Records a
 *  done marker so re-runs are no-ops. */
export async function runMigration(): Promise<{ enqueued: number }> {
  // Idempotency: skip if already completed.
  const alreadyDone = await meta.get<boolean>(MIGRATION_V2_DONE_KEY);
  if (alreadyDone) {
    log.info('[migration] v2 migration already completed — skipping');
    return { enqueued: 0 };
  }

  let result: Record<string, unknown>;
  try {
    result = await browser.storage.local.get(['bookmarks_index']) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`runMigration: storage.local.get failed — ${String(err)}`, { cause: err });
  }

  const blob = result['bookmarks_index'];
  let ids: string[] = [];

  if (Array.isArray(blob)) {
    ids = blob.filter((x): x is string => typeof x === 'string');
  } else if (blob && typeof blob === 'object') {
    ids = Object.keys(blob as Record<string, unknown>);
  }

  // Resolve each id to a bookmark node; track any that couldn't be resolved.
  const payloads: IndexPayload[] = [];
  let anySkipped = false;

  for (const id of ids) {
    let nodes: LegacyBookmarkNode[];
    try {
      nodes = await browser.bookmarks.get(id) as unknown as LegacyBookmarkNode[];
    } catch (err) {
      log.warn(`[migration] browser.bookmarks.get failed for id ${id} — skipping`, { err: String(err) });
      anySkipped = true;
      continue;
    }

    const node = nodes?.[0];
    if (!node?.url) {
      log.warn(`[migration] bookmark ${id} not found or is a folder — skipping`);
      anySkipped = true;
      continue;
    }

    const folderPath = await resolveFolderPath(browser, node.parentId);
    payloads.push({
      id: `bookmark-${id}`,
      url: node.url,
      title: node.title,
      folderPath,
      createdAt: node.dateAdded ?? Date.now(),
      visitCount: 0,
    });
  }

  // Enqueue all payloads atomically — keep legacy key if any enqueue fails.
  try {
    await Promise.all(payloads.map((p) => jobs.enqueue({ type: 'index-bookmark', payload: p })));
  } catch (err) {
    log.warn('[migration] failed to enqueue jobs — legacy key preserved', { err: String(err) });
    await meta.delete(META_KEYS.MIGRATION_PENDING);
    return { enqueued: 0 };
  }

  // Only clean up when every id was resolved and every enqueue succeeded.
  if (!anySkipped) {
    try {
      await browser.storage.local.remove('bookmarks_index');
    } catch (err) {
      log.warn('[migration] failed to remove bookmarks_index from storage.local', { err: String(err) });
    }
    await meta.set(MIGRATION_V2_DONE_KEY, true);
  } else {
    // Partial success: rewrite bookmarks_index to contain only the ids we
    // failed to resolve. This prevents re-runs from re-enqueuing every
    // already-migrated bookmark (and re-billing the user for autotag).
    const resolvedIds = new Set(payloads.map((p) => p.id.replace(/^bookmark-/, '')));
    const remaining = ids.filter((id) => !resolvedIds.has(id));
    try {
      await browser.storage.local.set({ bookmarks_index: remaining });
      log.warn(`[migration] partial: ${payloads.length} migrated, ${remaining.length} ids preserved for retry`);
    } catch (err) {
      log.warn('[migration] failed to rewrite bookmarks_index with residual ids', { err: String(err) });
    }
  }

  await meta.delete(META_KEYS.MIGRATION_PENDING);
  log.info(`[migration] enqueued ${payloads.length} index-bookmark jobs`);
  return { enqueued: payloads.length };
}

/** Clear the migration-pending flag without touching the legacy blob. */
export async function dismissBanner(): Promise<void> {
  await meta.delete(META_KEYS.MIGRATION_PENDING);
}

/** Return the current banner state ('migrate' if pending, undefined otherwise). */
export async function getBannerState(): Promise<boolean | undefined> {
  return meta.get<boolean>(META_KEYS.MIGRATION_PENDING);
}
