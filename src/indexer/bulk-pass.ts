import { browser as defaultBrowser } from '../platform/index.js';
import { canonicalize } from './canonicalize.js';
import { items } from '../storage/items.js';
import { jobs } from '../storage/jobs.js';
import { meta, META_KEYS } from '../storage/meta.js';
import { log } from '../shared/log.js';

type Browser = typeof defaultBrowser;
type Node = { id: string; url?: string; title?: string; children?: Node[]; parentId?: string };

function walk(nodes: Node[], parents: string[], out: Array<{ node: Node; folderPath: string[] }>): void {
  for (const n of nodes) {
    if (n.url) out.push({ node: n, folderPath: parents });
    if (n.children) walk(n.children, n.title ? [...parents, n.title] : parents, out);
  }
}

export async function runBulkPassIfNeeded(b: Browser = defaultBrowser): Promise<void> {
  const last = await meta.get<number>(META_KEYS.LAST_BULK_PASS_AT);
  if (last) { log.info('bulk pass already ran, skipping'); return; }

  const tree = await b.bookmarks.getTree() as unknown as Node[];
  const flat: Array<{ node: Node; folderPath: string[] }> = [];
  walk(tree, [], flat);
  const seenCanonical = new Set<string>();
  let bookmarksEnqueued = 0;
  for (const { node, folderPath } of flat) {
    if (!node.url) continue;
    const { canonicalUrl } = canonicalize(node.url);
    if (seenCanonical.has(canonicalUrl) || await items.getByCanonicalUrl(canonicalUrl)) continue;
    seenCanonical.add(canonicalUrl);
    await jobs.enqueue({
      type: 'index-bookmark',
      payload: { id: `bookmark-${node.id}`, url: node.url, title: node.title ?? '', folderPath, createdAt: Date.now(), visitCount: 0 },
    });
    bookmarksEnqueued += 1;
  }

  const hist = await b.history.search({ text: '', maxResults: 5000, startTime: 0 });
  let historyEnqueued = 0;
  for (const h of hist as Array<{ url?: string; title?: string; lastVisitTime?: number }>) {
    if (!h.url) continue;
    const { canonicalUrl } = canonicalize(h.url);
    if (seenCanonical.has(canonicalUrl) || await items.getByCanonicalUrl(canonicalUrl)) continue;
    seenCanonical.add(canonicalUrl);
    await jobs.enqueue({
      type: 'index-history',
      payload: { id: `history-${canonicalUrl}`, url: h.url, title: h.title ?? h.url, createdAt: h.lastVisitTime ?? Date.now(), lastVisitAt: h.lastVisitTime ?? Date.now(), visitCount: 1 },
    });
    historyEnqueued += 1;
  }

  const tabs = await b.tabs.query({});
  let tabsEnqueued = 0;
  for (const t of tabs as Array<{ id?: number; url?: string; title?: string }>) {
    if (!t.url || !/^https?:/i.test(t.url)) continue;
    const { canonicalUrl } = canonicalize(t.url);
    if (seenCanonical.has(canonicalUrl) || await items.getByCanonicalUrl(canonicalUrl)) continue;
    seenCanonical.add(canonicalUrl);
    await jobs.enqueue({
      type: 'index-tab',
      payload: { id: `tab-${t.id}-${canonicalUrl}`, url: t.url, title: t.title ?? t.url, createdAt: Date.now(), visitCount: 0 },
    });
    tabsEnqueued += 1;
  }

  await meta.set(META_KEYS.LAST_BULK_PASS_AT, Date.now());
  log.info(`bulk pass enqueued: ${bookmarksEnqueued} bookmarks, ${historyEnqueued} history, ${tabsEnqueued} tabs`);
}
