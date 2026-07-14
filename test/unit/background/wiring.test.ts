import { describe, it, expect, vi } from 'vitest';

const install = {
  bookmarks: vi.fn(), history: vi.fn(), tabs: vi.fn(),
  alarms: vi.fn(async () => {}), bulk: vi.fn(async () => {}),
  loop: vi.fn(), debug: vi.fn(), setWorkerFactory: vi.fn(),
  omnibox: vi.fn(), warm: vi.fn(), checkMigration: vi.fn(async () => false),
  opportunisticSnippet: vi.fn(), sidebarContext: vi.fn(),
};

vi.mock('../../../src/indexer/producers/bookmarks.js', () => ({ installBookmarksListeners: install.bookmarks }));
vi.mock('../../../src/indexer/producers/history.js', () => ({ installHistoryListeners: install.history }));
vi.mock('../../../src/indexer/producers/tabs.js', () => ({ installTabsListeners: install.tabs }));
vi.mock('../../../src/indexer/alarms.js', () => ({ installAlarms: install.alarms, LRU_SWEEP_ALARM: 'lru-sweep' }));
vi.mock('../../../src/indexer/bulk-pass.js', () => ({ runBulkPassIfNeeded: install.bulk }));
vi.mock('../../../src/indexer/worker-loop.js', () => ({ startIndexerLoop: install.loop }));
vi.mock('../../../src/background/debug-rpc.js', () => ({ registerDebugHandlers: install.debug, DEBUG_GET_ALL_ITEMS: 'debug:getAllItems' }));
vi.mock('../../../src/models/local.js', () => ({ setWorkerFactory: install.setWorkerFactory, resetWorker: vi.fn(), embed: vi.fn(), getLocalModelId: () => 'MiniLM-L6-v2' }));
vi.mock('../../../src/models/router.js', () => ({ refreshModelId: vi.fn(async () => 'local:MiniLM-L6-v2'), getModelId: () => 'local:MiniLM-L6-v2', embedQuery: vi.fn(), embedIndex: vi.fn() }));
vi.mock('../../../src/background/omnibox.js', () => ({ installOmnibox: install.omnibox }));
vi.mock('../../../src/background/warm.js', () => ({ installStartupWarm: install.warm }));
vi.mock('../../../src/background/migration.js', () => ({ checkMigration: install.checkMigration, runMigration: vi.fn(), dismissBanner: vi.fn() }));
vi.mock('../../../src/indexer/producers/opportunistic-snippet.js', () => ({ installOpportunisticSnippet: install.opportunisticSnippet }));
vi.mock('../../../src/background/sidebar-context.js', () => ({ installSidebarContext: install.sidebarContext }));
vi.mock('../../../src/storage/lex.js', () => ({ loadLex: vi.fn(async () => undefined), saveLex: vi.fn() }));
vi.mock('../../../src/query/lex.js', () => ({ createLex: vi.fn(() => ({ add: vi.fn(), remove: vi.fn(), search: vi.fn(() => []), serialize: vi.fn(() => new Uint8Array()), deserialize: vi.fn(), size: vi.fn(() => 0) })) }));
vi.mock('../../../src/query/dot-wasm.js', () => ({ loadDot: vi.fn(async () => () => 0) }));
vi.mock('../../../src/query/engine.js', () => ({ initEngine: vi.fn(), search: vi.fn() }));
vi.mock('../../../src/indexer/handlers.js', () => ({ setSharedLex: vi.fn(), getSharedLex: vi.fn() }));
vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    runtime: { onInstalled: { addListener: vi.fn() }, onStartup: { addListener: vi.fn() }, onMessage: { addListener: vi.fn() } },
    storage: { local: { get: vi.fn(async () => ({})), remove: vi.fn() } },
    omnibox: { onInputChanged: { addListener: vi.fn() }, onInputEntered: { addListener: vi.fn() } },
  },
}));

describe('background bootstrap', () => {
  it('installs each subsystem exactly once', async () => {
    await import('../../../src/background/index.js');
    // Allow async bootstrap to complete.
    await new Promise((r) => setTimeout(r, 0));
    expect(install.bookmarks).toHaveBeenCalledTimes(1);
    expect(install.history).toHaveBeenCalledTimes(1);
    expect(install.tabs).toHaveBeenCalledTimes(1);
    expect(install.alarms).toHaveBeenCalledTimes(1);
    expect(install.loop).toHaveBeenCalledTimes(1);
    expect(install.debug).toHaveBeenCalledTimes(1);
    expect(install.setWorkerFactory).toHaveBeenCalledTimes(1);
    expect(install.omnibox).toHaveBeenCalledTimes(1);
    expect(install.warm).toHaveBeenCalledTimes(1);
    expect(install.opportunisticSnippet).toHaveBeenCalledTimes(1);
    expect(install.sidebarContext).toHaveBeenCalledTimes(1);
  });
});
