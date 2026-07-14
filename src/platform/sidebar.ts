import { browser } from './index.js';
import { meta, META_KEYS } from '../storage/meta.js';

export interface SidebarAPI {
  /** Programmatic open. Chromium: requires user gesture; Firefox: works from user gesture only (throws otherwise). */
  open(): Promise<void>;
  /** Persist context URL to meta and broadcast sidebar-context-changed to all extension pages. */
  setContext(url: string | null): Promise<void>;
  /** True if any sidebar API (sidePanel or sidebarAction) is available. */
  isSupported(): boolean;
}

export function getSidebar(): SidebarAPI {
  return {
    isSupported(): boolean {
      const b = browser as unknown as Record<string, unknown>;
      return typeof b['sidePanel'] !== 'undefined' ||
        typeof b['sidebarAction'] !== 'undefined';
    },

    async open(): Promise<void> {
      const b = browser as unknown as Record<string, unknown>;
      if (typeof b['sidePanel'] !== 'undefined') {
        // Chromium
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        const tabId = tabs[0]?.id;
        if (tabId == null) throw new Error('no active tab found');
        const sidePanel = b['sidePanel'] as { open(opts: { tabId: number }): Promise<void> };
        await sidePanel.open({ tabId });
      } else {
        // Firefox
        const sidebarAction = b['sidebarAction'] as { open(): Promise<void> };
        await sidebarAction.open();
      }
    },

    async setContext(url: string | null): Promise<void> {
      await meta.set(META_KEYS.SIDEBAR_CONTEXT_URL, url);
      try {
        await browser.runtime.sendMessage({ type: 'sidebar-context-changed', url });
      } catch {
        // No active sidepanel listener; safe to ignore.
      }
    },
  };
}
