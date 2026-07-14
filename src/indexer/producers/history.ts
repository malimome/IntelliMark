import { browser as defaultBrowser } from '../../platform/index.js';
import { HISTORY_DEBOUNCE_MS } from '../../shared/config.js';
import { items } from '../../storage/items.js';
import { jobs } from '../../storage/jobs.js';
import { meta, META_KEYS } from '../../storage/meta.js';
import { canonicalize } from '../canonicalize.js';
import { log } from '../../shared/log.js';

type Browser = typeof defaultBrowser;

const ALARM_PREFIX = 'history-debounce:';
const STORAGE_PREFIX = 'history-pending:';

/** Compact stable hash of a URL string — avoids alarm name length issues. */
function hashUrl(url: string): string {
  let h = 5381;
  for (let i = 0; i < url.length; i++) {
    h = Math.imul(h, 33) ^ url.charCodeAt(i);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function alarmNameFor(canonicalUrl: string): string {
  return `${ALARM_PREFIX}${hashUrl(canonicalUrl)}`;
}

let alarmListenerInstalled = false;

export function _resetHistoryProducerForTests(): void {
  alarmListenerInstalled = false;
}

export function installHistoryListeners(b: Browser = defaultBrowser): void {
  // Install the alarm listener idempotently so re-calling (e.g. in tests) is safe.
  if (!alarmListenerInstalled) {
    alarmListenerInstalled = true;
    b.alarms.onAlarm.addListener(async (alarm) => {
      if (!alarm.name.startsWith(ALARM_PREFIX)) return;
      const storageKey = `${STORAGE_PREFIX}${alarm.name}`;
      const stored = await b.storage.session.get(storageKey) as Record<string, unknown>;
      const entry = stored[storageKey] as { title: string; url: string; canonicalUrl: string; dueAt: number } | undefined;
      if (!entry) return;
      await b.storage.session.remove(storageKey);
      await jobs.enqueue({
        type: 'index-history',
        payload: {
          id: `history-${entry.canonicalUrl}`,
          url: entry.url,
          title: entry.title,
          createdAt: Date.now(),
          lastVisitAt: Date.now(),
          visitCount: 1,
        },
      });
    });
  }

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
    const name = alarmNameFor(canonicalUrl);
    const storageKey = `${STORAGE_PREFIX}${name}`;
    const dueAt = Date.now() + HISTORY_DEBOUNCE_MS;
    await b.storage.session.set({
      [storageKey]: { title, url, canonicalUrl, dueAt },
    });
    b.alarms.create(name, { when: dueAt });
  });

  log.info('history listeners installed');
}
