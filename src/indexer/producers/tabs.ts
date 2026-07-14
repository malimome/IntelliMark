import { browser as defaultBrowser } from '../../platform/index.js';
import { jobs } from '../../storage/jobs.js';
import { canonicalize } from '../canonicalize.js';
import { log } from '../../shared/log.js';

type Browser = typeof defaultBrowser;

export function installTabsListeners(b: Browser = defaultBrowser): void {
  b.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    if (changeInfo.status !== 'complete') return;
    const url = tab.url ?? '';
    const title = tab.title ?? url;
    if (!url || !/^https?:/i.test(url)) return;
    const { canonicalUrl } = canonicalize(url);
    await jobs.enqueue({
      type: 'index-tab',
      payload: {
        id: `tab-${tabId}-${canonicalUrl}`,
        url,
        title,
        createdAt: Date.now(),
        visitCount: 0,
      },
    });
  });

  b.tabs.onRemoved.addListener(async (tabId) => {
    const session = (b.storage as unknown as { session?: { remove: (keys: string[]) => Promise<void> } }).session;
    if (!session) return;
    await session.remove([`tab:${tabId}`]);
  });

  log.info('tabs listeners installed');
}
