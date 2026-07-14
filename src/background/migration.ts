import { browser } from '../platform/index.js';
import { meta, META_KEYS } from '../storage/meta.js';
import { jobs } from '../storage/jobs.js';
import { log } from '../shared/log.js';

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

/** Enqueue one index-bookmark job per legacy id, clear legacy blob + flag. */
export async function runMigration(): Promise<{ enqueued: number }> {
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

  for (const id of ids) {
    await jobs.enqueue({ type: 'index-bookmark', payload: { id } });
  }

  try {
    await browser.storage.local.remove('bookmarks_index');
  } catch (err) {
    log.warn('[migration] failed to remove bookmarks_index from storage.local', { err: String(err) });
  }

  await meta.delete(META_KEYS.MIGRATION_PENDING);
  log.info(`[migration] enqueued ${ids.length} index-bookmark jobs`);
  return { enqueued: ids.length };
}

/** Clear the migration-pending flag without touching the legacy blob. */
export async function dismissBanner(): Promise<void> {
  await meta.delete(META_KEYS.MIGRATION_PENDING);
}

/** Return the current banner state ('migrate' if pending, undefined otherwise). */
export async function getBannerState(): Promise<boolean | undefined> {
  return meta.get<boolean>(META_KEYS.MIGRATION_PENDING);
}
