import { browser as defaultBrowser } from '../../platform/index.js';
import { jobs } from '../../storage/jobs.js';
import { items } from '../../storage/items.js';
import { meta, META_KEYS } from '../../storage/meta.js';
import { canonicalize } from '../canonicalize.js';
import { log } from '../../shared/log.js';

export type Browser = typeof defaultBrowser;
type BookmarkNode = { id: string; url?: string; title: string; parentId?: string };

export async function resolveFolderPath(b: Browser, parentId?: string): Promise<string[]> {
  const path: string[] = [];
  let cur = parentId;
  while (cur) {
    const [node] = await b.bookmarks.get(cur) as unknown as BookmarkNode[];
    if (!node) break;
    if (node.title) path.unshift(node.title);
    cur = node.parentId;
  }
  return path;
}

export function installBookmarksListeners(b: Browser = defaultBrowser): void {
  const onUpsert = async (id: string, node: BookmarkNode) => {
    if (await meta.get<boolean>(META_KEYS.SOURCE_ENABLED_BOOKMARK) === false) return;
    if (!node.url) return; // folder, not a bookmark
    const { canonicalUrl } = canonicalize(node.url);
    const existing = await items.getByCanonicalUrl(canonicalUrl);
    const bookmarkExisting = existing?.source === 'bookmark' ? existing : undefined;
    const folderPath = await resolveFolderPath(b, node.parentId);
    await jobs.enqueue({
      type: 'index-bookmark',
      payload: {
        id: `bookmark-${id}`,
        url: node.url,
        title: node.title,
        folderPath,
        tags: bookmarkExisting?.tags,
        createdAt: bookmarkExisting?.createdAt ?? Date.now(),
        visitCount: bookmarkExisting?.visitCount ?? 0,
      },
    });
  };

  b.bookmarks.onCreated.addListener((id, node) => onUpsert(id, node as BookmarkNode));
  b.bookmarks.onChanged.addListener(async (id) => {
    const [node] = await b.bookmarks.get(id) as unknown as BookmarkNode[];
    if (node) await onUpsert(id, node);
  });
  b.bookmarks.onMoved.addListener(async (id) => {
    const [node] = await b.bookmarks.get(id) as unknown as BookmarkNode[];
    if (node) await onUpsert(id, node);
  });
  b.bookmarks.onRemoved.addListener(async (id) => {
    if (await meta.get<boolean>(META_KEYS.SOURCE_ENABLED_BOOKMARK) === false) return;
    await jobs.enqueue({ type: 'delete-item', payload: { id: `bookmark-${id}` } });
  });

  log.info('bookmarks listeners installed');
}
