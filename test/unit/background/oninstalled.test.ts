/**
 * Tests the runtime.onInstalled handler wired in background/index.ts:
 * - reason=install → tabs.create called with onboarding URL
 * - reason=update  → tabs.create NOT called; runBulkPassIfNeeded called
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/indexer/producers/bookmarks.js', () => ({ installBookmarksListeners: vi.fn() }));
vi.mock('../../../src/indexer/producers/history.js', () => ({ installHistoryListeners: vi.fn() }));
vi.mock('../../../src/indexer/producers/tabs.js', () => ({ installTabsListeners: vi.fn() }));
vi.mock('../../../src/indexer/producers/opportunistic-snippet.js', () => ({ installOpportunisticSnippet: vi.fn() }));
vi.mock('../../../src/background/sidebar-context.js', () => ({ installSidebarContext: vi.fn() }));
vi.mock('../../../src/indexer/alarms.js', () => ({ installAlarms: vi.fn(async () => {}), LRU_SWEEP_ALARM: 'lru-sweep' }));
vi.mock('../../../src/indexer/bulk-pass.js', () => ({ runBulkPassIfNeeded: vi.fn(async () => {}) }));
vi.mock('../../../src/indexer/worker-loop.js', () => ({ startIndexerLoop: vi.fn() }));
vi.mock('../../../src/background/debug-rpc.js', () => ({ registerDebugHandlers: vi.fn(), DEBUG_GET_ALL_ITEMS: 'debug:getAllItems' }));
vi.mock('../../../src/models/local.js', () => ({ setWorkerFactory: vi.fn(), resetWorker: vi.fn(), embed: vi.fn(), getLocalModelId: () => 'MiniLM-L6-v2' }));
vi.mock('../../../src/background/omnibox.js', () => ({ installOmnibox: vi.fn() }));
vi.mock('../../../src/background/warm.js', () => ({ installStartupWarm: vi.fn() }));
vi.mock('../../../src/background/migration.js', () => ({ checkMigration: vi.fn(async () => false), runMigration: vi.fn(), dismissBanner: vi.fn() }));
vi.mock('../../../src/storage/lex.js', () => ({ loadLex: vi.fn(async () => undefined), saveLex: vi.fn() }));
vi.mock('../../../src/query/lex.js', () => ({ createLex: vi.fn(() => ({ add: vi.fn(), remove: vi.fn(), search: vi.fn(() => []), serialize: vi.fn(() => new Uint8Array()), deserialize: vi.fn(), size: vi.fn(() => 0) })) }));
vi.mock('../../../src/query/dot-wasm.js', () => ({ loadDot: vi.fn(async () => () => 0) }));
vi.mock('../../../src/query/engine.js', () => ({ initEngine: vi.fn(), search: vi.fn() }));
vi.mock('../../../src/indexer/handlers.js', () => ({ setSharedLex: vi.fn(), getSharedLex: vi.fn() }));
vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    runtime: {
      onInstalled: { addListener: vi.fn() },
      onStartup: { addListener: vi.fn() },
      onMessage: { addListener: vi.fn() },
      getURL: vi.fn((p: string) => `chrome-extension://abc/${p}`),
    },
    tabs: { create: vi.fn(async () => ({ id: 42 })) },
    storage: { local: { get: vi.fn(async () => ({})), remove: vi.fn() } },
    omnibox: { onInputChanged: { addListener: vi.fn() }, onInputEntered: { addListener: vi.fn() } },
  },
}));

import { browser } from '../../../src/platform/index.js';
import { runBulkPassIfNeeded } from '../../../src/indexer/bulk-pass.js';

// Import background to trigger registration of the onInstalled listener
await import('../../../src/background/index.js');
// Allow async bootstrap to complete
await new Promise((r) => setTimeout(r, 0));

type InstalledDetails = { reason: string };
type InstalledListener = (details: InstalledDetails) => void;

function getInstalledHandler(): InstalledListener {
  const calls = vi.mocked(browser.runtime.onInstalled.addListener).mock.calls;
  if (!calls.length) throw new Error('onInstalled.addListener was never called');
  return calls[0][0] as unknown as InstalledListener;
}

describe('onInstalled handler', () => {
  it('opens onboarding tab when reason is install', async () => {
    vi.mocked(browser.tabs.create).mockClear();
    const handler = getInstalledHandler();
    handler({ reason: 'install' });
    await new Promise((r) => setTimeout(r, 0));

    expect(browser.tabs.create).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(browser.tabs.create).mock.calls[0][0];
    expect((arg as { url: string }).url).toContain('ui/onboarding/index.html');
  });

  it('does NOT open a tab when reason is update', async () => {
    vi.mocked(browser.tabs.create).mockClear();
    const handler = getInstalledHandler();
    handler({ reason: 'update' });
    await new Promise((r) => setTimeout(r, 0));

    expect(browser.tabs.create).not.toHaveBeenCalled();
  });

  it('calls runBulkPassIfNeeded when reason is update', async () => {
    vi.mocked(runBulkPassIfNeeded).mockClear();
    const handler = getInstalledHandler();
    handler({ reason: 'update' });
    await new Promise((r) => setTimeout(r, 0));

    expect(runBulkPassIfNeeded).toHaveBeenCalledTimes(1);
  });

  it('does NOT call runBulkPassIfNeeded when reason is install', async () => {
    vi.mocked(runBulkPassIfNeeded).mockClear();
    const handler = getInstalledHandler();
    handler({ reason: 'install' });
    await new Promise((r) => setTimeout(r, 0));

    expect(runBulkPassIfNeeded).not.toHaveBeenCalled();
  });
});
