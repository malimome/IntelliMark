/**
 * Integration test: verifies the 'search' RPC is wired end-to-end through
 * background/index.ts bootstrap.
 *
 * We mock the heavy dependencies (browser, worker model, WASM, producers)
 * and wire up real IDB + real engine + real lex so that search RPCs work.
 */
import { describe, it, expect, vi } from 'vitest';

// ─── Platform mock ────────────────────────────────────────────────────────────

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
        get: vi.fn().mockResolvedValue({}),
        remove: vi.fn().mockResolvedValue(undefined),
      },
    },
  },
}));

// ─── Heavy dep mocks ──────────────────────────────────────────────────────────

vi.mock('../../../src/indexer/producers/bookmarks.js', () => ({ installBookmarksListeners: vi.fn() }));
vi.mock('../../../src/indexer/producers/history.js', () => ({ installHistoryListeners: vi.fn() }));
vi.mock('../../../src/indexer/producers/tabs.js', () => ({ installTabsListeners: vi.fn() }));
vi.mock('../../../src/indexer/producers/opportunistic-snippet.js', () => ({ installOpportunisticSnippet: vi.fn() }));
vi.mock('../../../src/background/sidebar-context.js', () => ({ installSidebarContext: vi.fn() }));
vi.mock('../../../src/indexer/alarms.js', () => ({ installAlarms: vi.fn(async () => {}), LRU_SWEEP_ALARM: 'lru-sweep' }));
vi.mock('../../../src/indexer/bulk-pass.js', () => ({ runBulkPassIfNeeded: vi.fn(async () => {}) }));
vi.mock('../../../src/indexer/worker-loop.js', () => ({ startIndexerLoop: vi.fn() }));
vi.mock('../../../src/models/local.js', () => ({
  setWorkerFactory: vi.fn(),
  resetWorker: vi.fn(),
  embed: vi.fn(async (texts: string[]) => texts.map(() => new Float32Array(4).fill(0.5))),
  getLocalModelId: () => 'MiniLM-L6-v2',
}));
vi.mock('../../../src/query/dot-wasm.js', () => ({
  loadDot: vi.fn(async () => (a: Float32Array, b: Float32Array) => {
    let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s;
  }),
}));

// ─── Import & wait for bootstrap ─────────────────────────────────────────────

import { browser } from '../../../src/platform/index.js';
import { ready } from '../../../src/background/index.js';

// Wait for the async bootstrap to fully complete (engine initialised, RPCs registered).
await ready;

// Capture the message listener registered by startRpcServer().
const messageListener = vi.mocked(browser.runtime.onMessage.addListener).mock.calls[0]?.[0] as
  ((msg: unknown, sender: unknown, send: (r: unknown) => void) => boolean | undefined) | undefined;

// ─── Helpers ──────────────────────────────────────────────────────────────────

import { items } from '../../../src/storage/items.js';
import type { RpcResponse } from '../../../src/shared/rpc-protocol.js';

function sendRpc(method: string, args: unknown[]): Promise<RpcResponse> {
  return new Promise((resolve, reject) => {
    if (!messageListener) { reject(new Error('no messageListener registered')); return; }
    messageListener({ method, args }, {}, (r) => resolve(r as RpcResponse));
  });
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('search RPC — integration', () => {
  it('ping RPC still works after bootstrap changes', async () => {
    const resp = await sendRpc('ping', []);
    expect(resp.ok).toBe(true);
    if (resp.ok) expect(resp.value).toBe('pong');
  });

  it('search RPC returns a SearchResponse shape', async () => {
    // Seed an item so there is at least one candidate in the store.
    await items.upsert({ id: 'rpc1', source: 'bookmark', url: 'https://typescript.org/', title: 'TypeScript', createdAt: Date.now(), visitCount: 5 });

    const resp = await sendRpc('search', ['typescript']);
    expect(resp.ok).toBe(true);
    if (resp.ok) {
      const sr = resp.value as { results: unknown[]; trace: unknown };
      expect(Array.isArray(sr.results)).toBe(true);
      expect(sr.trace).toBeDefined();
    }
  });

  it('unknown method returns ok: false', async () => {
    const resp = await sendRpc('nonexistent', []);
    expect(resp.ok).toBe(false);
  });

  it('top-domains RPC returns an array', async () => {
    const resp = await sendRpc('top-domains', [5]);
    expect(resp.ok).toBe(true);
    if (resp.ok) expect(Array.isArray(resp.value)).toBe(true);
  });

  it('top-folders RPC returns an array', async () => {
    const resp = await sendRpc('top-folders', [5]);
    expect(resp.ok).toBe(true);
    if (resp.ok) expect(Array.isArray(resp.value)).toBe(true);
  });

  it('dismiss-banner RPC returns ok: true with void result', async () => {
    const resp = await sendRpc('dismiss-banner', []);
    expect(resp.ok).toBe(true);
  });

  it('wizard-bookmark-count RPC returns a number', async () => {
    const resp = await sendRpc('wizard-bookmark-count', []);
    expect(resp.ok).toBe(true);
    if (resp.ok) expect(typeof resp.value).toBe('number');
  });

  it('wizard-start-index RPC returns {enqueued: number}', async () => {
    const resp = await sendRpc('wizard-start-index', []);
    expect(resp.ok).toBe(true);
    if (resp.ok) {
      const val = resp.value as { enqueued: number };
      expect(typeof val.enqueued).toBe('number');
    }
  });
});
