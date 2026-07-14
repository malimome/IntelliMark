import { browser as defaultBrowser } from '../../platform/index.js';
import { meta, META_KEYS } from '../../storage/meta.js';
import { items } from '../../storage/items.js';
import { snippets } from '../../storage/snippets.js';
import { canonicalize } from '../canonicalize.js';
import { hasAllUrls, removeAllUrls } from '../../platform/permissions.js';
import { handleSnippet } from '../snippet-handler.js';
import { log } from '../../shared/log.js';
import { isCrawlableUrl } from './url-filter.js';
import type { SnippetExtractedMessage } from '../../shared/rpc-protocol.js';
import { registerHandler } from '../../background/rpc.js';

type Browser = typeof defaultBrowser;

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const DEBOUNCE_MS = 3000;

const debounceTimers = new Map<number, ReturnType<typeof setTimeout>>();

type TabsUpdatedCb = Parameters<typeof defaultBrowser.tabs.onUpdated.addListener>[0];
type OnMessageCb = Parameters<typeof defaultBrowser.runtime.onMessage.addListener>[0];

let _tabsCb: TabsUpdatedCb | null = null;
let _msgCb: OnMessageCb | null = null;
let _browser: Browser | null = null;

// ---------------------------------------------------------------------------
// Exported toggle helpers (also registered as RPC handlers in installOpportunisticSnippet)
// ---------------------------------------------------------------------------

export async function setSnippetEnabled(on: boolean): Promise<void> {
  if (on) {
    // Permission must already have been requested by the UI in a user-gesture context.
    const granted = await hasAllUrls();
    if (!granted) throw new Error('permission-denied');
    await meta.set(META_KEYS.SNIPPET_ENABLED, true);
  } else {
    await meta.set(META_KEYS.SNIPPET_ENABLED, false);
    // Revoke <all_urls> only when opportunistic capture is also disabled.
    const oppo = await meta.get<boolean>(META_KEYS.SNIPPET_OPPORTUNISTIC_ENABLED);
    if (!oppo) {
      await removeAllUrls();
    }
  }
}

export async function setSnippetOpportunistic(on: boolean): Promise<void> {
  if (on) {
    // Permission must already have been requested by the UI in a user-gesture context.
    const granted = await hasAllUrls();
    if (!granted) throw new Error('permission-denied');
    await meta.set(META_KEYS.SNIPPET_OPPORTUNISTIC_ENABLED, true);
  } else {
    await meta.set(META_KEYS.SNIPPET_OPPORTUNISTIC_ENABLED, false);
  }
}

export function installOpportunisticSnippet(b: Browser = defaultBrowser): void {
  _browser = b;

  const tabsCb: TabsUpdatedCb = async (tabId, changeInfo, tab) => {
    if (changeInfo.status !== 'complete') return;
    const url = tab.url ?? '';
    if (!url || !isCrawlableUrl(url)) return;

    const opportunisticEnabled = await meta.get<boolean>(META_KEYS.SNIPPET_OPPORTUNISTIC_ENABLED);
    if (!opportunisticEnabled) return;

    const permGranted = await hasAllUrls();
    if (!permGranted) return;

    let canonicalUrl: string;
    try {
      ({ canonicalUrl } = canonicalize(url));
    } catch {
      return;
    }

    const item = await items.getByCanonicalUrl(canonicalUrl);
    if (!item) return;

    const existing = await snippets.getByItemId(item.id);
    if (existing && existing.status === 'ok' && Date.now() - existing.updatedAt < THIRTY_DAYS_MS) {
      return;
    }

    // Debounce: cancel any pending inject for this tab and schedule a fresh one.
    const prev = debounceTimers.get(tabId);
    if (prev !== undefined) clearTimeout(prev);

    const timer = setTimeout(async () => {
      debounceTimers.delete(tabId);
      try {
        await b.scripting.executeScript({ target: { tabId }, files: ['content-script/snippet.js'] });
      } catch (err) {
        log.error('[opportunistic-snippet] executeScript failed', { tabId, err: String(err) });
      }
    }, DEBOUNCE_MS);

    debounceTimers.set(tabId, timer);
  };

  _tabsCb = tabsCb;
  b.tabs.onUpdated.addListener(tabsCb);

  // One-place handler for snippet-extracted messages from the content-script.
  const msgCb = (msg: unknown): false => {
    if (typeof msg !== 'object' || msg === null) return false;
    if ((msg as { type?: string }).type !== 'snippet-extracted') return false;
    void handleSnippet((msg as SnippetExtractedMessage).payload);
    return false;
  };

  _msgCb = msgCb as OnMessageCb;
  b.runtime.onMessage.addListener(msgCb as OnMessageCb);

  // Register snippet toggle RPC handlers.
  registerHandler('snippet-set-enabled', async (enabled) => setSnippetEnabled(enabled as boolean));
  registerHandler('snippet-set-opportunistic', async (enabled) => setSnippetOpportunistic(enabled as boolean));

  log.info('opportunistic snippet listener installed');
}

/** Clears debounce timers and removes listeners — use in test afterEach/beforeEach only. */
export function _resetOpportunisticSnippetForTest(): void {
  for (const timer of debounceTimers.values()) clearTimeout(timer);
  debounceTimers.clear();

  if (_browser && _tabsCb) {
    try { _browser.tabs.onUpdated.removeListener(_tabsCb); } catch { /* ignore */ }
  }
  if (_browser && _msgCb) {
    try { _browser.runtime.onMessage.removeListener(_msgCb); } catch { /* ignore */ }
  }

  _tabsCb = null;
  _msgCb = null;
  _browser = null;
}
