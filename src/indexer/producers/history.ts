import { browser as defaultBrowser } from '../../platform/index.js';
import { HISTORY_DEBOUNCE_MS } from '../../shared/config.js';
import { items } from '../../storage/items.js';
import { jobs } from '../../storage/jobs.js';
import { meta, META_KEYS } from '../../storage/meta.js';
import { canonicalize } from '../canonicalize.js';
import { log } from '../../shared/log.js';

type Browser = typeof defaultBrowser;

const pending = new Map<string, { title: string; url: string; timer: ReturnType<typeof setTimeout> }>();

export function installHistoryListeners(b: Browser = defaultBrowser): void {
  b.history.onVisited.addListener(async (item) => {
    if (await meta.get<boolean>(META_KEYS.SOURCE_ENABLED_HISTORY) === false) return;
    const url = item.url ?? '';
    const title = item.title ?? url;
    if (!url) return;
    const { canonicalUrl } = canonicalize(url);
    const existing = await items.getByCanonicalUrl(canonicalUrl);
    if (existing) {
      await items.upsert({
        ...existing,
        visitCount: (existing.visitCount ?? 0) + 1,
        lastVisitAt: Date.now(),
      });
      return;
    }
    const prev = pending.get(canonicalUrl);
    if (prev) clearTimeout(prev.timer);
    const timer = setTimeout(() => {
      pending.delete(canonicalUrl);
      void jobs.enqueue({
        type: 'index-history',
        payload: {
          id: `history-${canonicalUrl}`,
          url,
          title,
          createdAt: Date.now(),
          lastVisitAt: Date.now(),
          visitCount: 1,
        },
      });
    }, HISTORY_DEBOUNCE_MS);
    pending.set(canonicalUrl, { title, url, timer });
  });

  log.info('history listeners installed');
}
