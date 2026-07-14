/**
 * Tests that the `ready` promise rejects (and bootstrap logs the error) when an
 * async step inside bootstrap() throws.  Runs in its own file so the module
 * registry is fresh and `background/index.ts` can be imported again from scratch.
 */
import { describe, it, expect, vi } from 'vitest';

const failErr = new Error('wasm load failed');

vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    runtime: {
      onInstalled: { addListener: vi.fn() },
      onStartup: { addListener: vi.fn() },
      onMessage: { addListener: vi.fn() },
    },
    omnibox: {
      onInputChanged: { addListener: vi.fn() },
      onInputEntered: { addListener: vi.fn() },
    },
    storage: {
      local: {
        get: vi.fn(async () => ({})),
        remove: vi.fn(),
      },
    },
  },
}));

vi.mock('../../../src/indexer/producers/bookmarks.js', () => ({ installBookmarksListeners: vi.fn() }));
vi.mock('../../../src/indexer/producers/history.js', () => ({ installHistoryListeners: vi.fn() }));
vi.mock('../../../src/indexer/producers/tabs.js', () => ({ installTabsListeners: vi.fn() }));
vi.mock('../../../src/indexer/alarms.js', () => ({ installAlarms: vi.fn(async () => {}), LRU_SWEEP_ALARM: 'lru-sweep' }));
vi.mock('../../../src/indexer/bulk-pass.js', () => ({ runBulkPassIfNeeded: vi.fn(async () => {}) }));
vi.mock('../../../src/indexer/worker-loop.js', () => ({ startIndexerLoop: vi.fn() }));
vi.mock('../../../src/background/debug-rpc.js', () => ({ registerDebugHandlers: vi.fn(), DEBUG_GET_ALL_ITEMS: 'debug:getAllItems' }));
vi.mock('../../../src/models/local.js', () => ({ setWorkerFactory: vi.fn(), resetWorker: vi.fn(), embed: vi.fn(), getLocalModelId: () => 'MiniLM-L6-v2' }));
vi.mock('../../../src/models/router.js', () => ({ refreshModelId: vi.fn(async () => 'local:MiniLM-L6-v2'), getModelId: () => 'local:MiniLM-L6-v2', embedQuery: vi.fn(), embedIndex: vi.fn() }));
vi.mock('../../../src/background/omnibox.js', () => ({ installOmnibox: vi.fn() }));
vi.mock('../../../src/background/warm.js', () => ({ installStartupWarm: vi.fn() }));
vi.mock('../../../src/background/migration.js', () => ({
  checkMigration: vi.fn(async () => false),
  runMigration: vi.fn(),
  dismissBanner: vi.fn(),
}));
vi.mock('../../../src/storage/lex.js', () => ({ loadLex: vi.fn(async () => undefined), saveLex: vi.fn() }));
vi.mock('../../../src/query/lex.js', () => ({
  createLex: vi.fn(() => ({
    add: vi.fn(), remove: vi.fn(), search: vi.fn(() => []),
    serialize: vi.fn(() => new Uint8Array()), deserialize: vi.fn(), size: vi.fn(() => 0),
  })),
}));
// loadDot always rejects — this is the failure under test.
vi.mock('../../../src/query/dot-wasm.js', () => ({
  loadDot: vi.fn(async () => { throw failErr; }),
}));
vi.mock('../../../src/query/engine.js', () => ({ initEngine: vi.fn(), search: vi.fn() }));
vi.mock('../../../src/indexer/handlers.js', () => ({ setSharedLex: vi.fn(), getSharedLex: vi.fn() }));

describe('background bootstrap failure', () => {
  it('ready rejects with the bootstrap error when loadDot throws', async () => {
    const { ready } = await import('../../../src/background/index.js');
    await expect(ready).rejects.toThrow('wasm load failed');
  });
});
