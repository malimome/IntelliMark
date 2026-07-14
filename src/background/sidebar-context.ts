import { browser as defaultBrowser } from '../platform/index.js';
import { getSidebar } from '../platform/sidebar.js';
import { meta, META_KEYS } from '../storage/meta.js';

type Browser = typeof defaultBrowser;

const DWELL_MS = 5000;

interface PendingDwell {
  url: string;
  timer: ReturnType<typeof setTimeout>;
}

const pendingDwells = new Map<number, PendingDwell>();

type TabsActivatedCb = Parameters<typeof defaultBrowser.tabs.onActivated.addListener>[0];
type TabsUpdatedCb = Parameters<typeof defaultBrowser.tabs.onUpdated.addListener>[0];

let _activatedCb: TabsActivatedCb | null = null;
let _updatedCb: TabsUpdatedCb | null = null;
let _browser: Browser | null = null;

function cancelDwell(tabId: number): void {
  const existing = pendingDwells.get(tabId);
  if (existing) {
    clearTimeout(existing.timer);
    pendingDwells.delete(tabId);
  }
}

function scheduleDwell(tabId: number, url: string): void {
  cancelDwell(tabId);
  const timer = setTimeout(() => {
    pendingDwells.delete(tabId);
    void getSidebar().setContext(url);
  }, DWELL_MS);
  pendingDwells.set(tabId, { url, timer });
}

export function installSidebarContext(b: Browser = defaultBrowser): void {
  _browser = b;

  const activatedCb: TabsActivatedCb = async ({ tabId }) => {
    const enabled = await meta.get<boolean>(META_KEYS.SIDEBAR_ENABLED);
    if (!enabled) return;

    // Cancel pending dwells for all other tabs (user switched away from them).
    for (const [id, { timer }] of pendingDwells) {
      if (id !== tabId) {
        clearTimeout(timer);
        pendingDwells.delete(id);
      }
    }

    let tab: { url?: string } | undefined;
    try {
      tab = await b.tabs.get(tabId);
    } catch {
      return;
    }
    const url = tab?.url ?? '';
    if (!url || !/^https?:/i.test(url)) return;

    scheduleDwell(tabId, url);
  };

  const updatedCb: TabsUpdatedCb = async (tabId, changeInfo, tab) => {
    if (changeInfo.status !== 'complete') return;
    const url = tab.url ?? '';
    if (!url || !/^https?:/i.test(url)) return;

    const enabled = await meta.get<boolean>(META_KEYS.SIDEBAR_ENABLED);
    if (!enabled) return;

    scheduleDwell(tabId, url);
  };

  _activatedCb = activatedCb;
  _updatedCb = updatedCb;

  b.tabs.onActivated.addListener(activatedCb);
  b.tabs.onUpdated.addListener(updatedCb);
}

/** Clears debounce timers and removes listeners — use in test afterEach/beforeEach only. */
export function _resetSidebarContextForTest(): void {
  for (const { timer } of pendingDwells.values()) clearTimeout(timer);
  pendingDwells.clear();

  if (_browser && _activatedCb) {
    try { _browser.tabs.onActivated.removeListener(_activatedCb); } catch { /* ignore */ }
  }
  if (_browser && _updatedCb) {
    try { _browser.tabs.onUpdated.removeListener(_updatedCb); } catch { /* ignore */ }
  }

  _activatedCb = null;
  _updatedCb = null;
  _browser = null;
}
