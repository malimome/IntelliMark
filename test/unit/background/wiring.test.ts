import { describe, it, expect, vi } from 'vitest';

const install = {
  bookmarks: vi.fn(), history: vi.fn(), tabs: vi.fn(),
  alarms: vi.fn(async () => {}), bulk: vi.fn(async () => {}),
  loop: vi.fn(), debug: vi.fn(), setWorkerFactory: vi.fn(),
};

vi.mock('../../../src/indexer/producers/bookmarks.js', () => ({ installBookmarksListeners: install.bookmarks }));
vi.mock('../../../src/indexer/producers/history.js', () => ({ installHistoryListeners: install.history }));
vi.mock('../../../src/indexer/producers/tabs.js', () => ({ installTabsListeners: install.tabs }));
vi.mock('../../../src/indexer/alarms.js', () => ({ installAlarms: install.alarms, LRU_SWEEP_ALARM: 'lru-sweep' }));
vi.mock('../../../src/indexer/bulk-pass.js', () => ({ runBulkPassIfNeeded: install.bulk }));
vi.mock('../../../src/indexer/worker-loop.js', () => ({ startIndexerLoop: install.loop }));
vi.mock('../../../src/background/debug-rpc.js', () => ({ registerDebugHandlers: install.debug, DEBUG_GET_ALL_ITEMS: 'debug:getAllItems' }));
vi.mock('../../../src/models/local.js', () => ({ setWorkerFactory: install.setWorkerFactory, resetWorker: vi.fn(), embed: vi.fn() }));
vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    runtime: { onInstalled: { addListener: vi.fn() }, onStartup: { addListener: vi.fn() }, onMessage: { addListener: vi.fn() } },
  },
}));

describe('background bootstrap', () => {
  it('installs each subsystem exactly once', async () => {
    await import('../../../src/background/index.js');
    expect(install.bookmarks).toHaveBeenCalledTimes(1);
    expect(install.history).toHaveBeenCalledTimes(1);
    expect(install.tabs).toHaveBeenCalledTimes(1);
    expect(install.alarms).toHaveBeenCalledTimes(1);
    expect(install.loop).toHaveBeenCalledTimes(1);
    expect(install.debug).toHaveBeenCalledTimes(1);
    expect(install.setWorkerFactory).toHaveBeenCalledTimes(1);
  });
});
