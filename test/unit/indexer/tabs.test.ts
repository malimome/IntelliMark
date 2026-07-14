import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/platform/index.js', () => ({ browser: {} }));

import { installTabsListeners } from '../../../src/indexer/producers/tabs.js';
import { jobs } from '../../../src/storage/jobs.js';

function fakeBrowser() {
  const upd: Array<(tabId: number, changeInfo: { status?: string }, tab: { url?: string; title?: string }) => Promise<void> | void> = [];
  const rem: Array<(tabId: number) => void> = [];
  const sessionStore = new Map<string, unknown>();
  return {
    _fireUpdate: (tabId: number, ci: { status?: string }, tab: { url?: string; title?: string }) =>
      Promise.all(upd.map((f) => f(tabId, ci, tab))),
    _fireRemove: (tabId: number) => rem.forEach((f) => f(tabId)),
    _sessionStore: sessionStore,
    tabs: {
      onUpdated: { addListener: (f: (t: number, c: { status?: string }, tb: { url?: string; title?: string }) => void) => upd.push(f) },
      onRemoved: { addListener: (f: (t: number) => void) => rem.push(f) },
    },
    storage: {
      session: {
        remove: vi.fn(async (keys: string[] | string) => {
          for (const k of Array.isArray(keys) ? keys : [keys]) sessionStore.delete(k);
        }),
      },
    },
  };
}

describe('tabs producer', () => {
  it('enqueues index-tab only when status === complete', async () => {
    const b = fakeBrowser();
    installTabsListeners(b as unknown as Parameters<typeof installTabsListeners>[0]);
    await b._fireUpdate(1, { status: 'loading' }, { url: 'https://a.com/', title: 'A' });
    let pending = await jobs.pending();
    expect(pending.length).toBe(0);
    await b._fireUpdate(1, { status: 'complete' }, { url: 'https://a.com/', title: 'A' });
    pending = await jobs.pending();
    expect(pending[0].type).toBe('index-tab');
  });

  it('drops session cache entries on tab removal', async () => {
    const b = fakeBrowser();
    installTabsListeners(b as unknown as Parameters<typeof installTabsListeners>[0]);
    b._fireRemove(1);
    expect(b.storage.session.remove).toHaveBeenCalled();
  });
});
