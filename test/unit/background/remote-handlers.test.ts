/**
 * Unit tests for the T5 (P4) RPC handlers registered in background/index.ts:
 * remote-config-get, remote-config-set, remote-key-set, remote-key-clear,
 * remote-test-connection, feature-flag-get, feature-flag-set.
 *
 * Uses vi.hoisted + vi.mock to capture registerHandler calls, then invokes
 * each handler directly — no real network, IDB backed by fake-indexeddb.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Hoist mocks so vi.mock factories can reference them ────────────────────
const {
  capturedHandlers,
  mockGetRemoteConfig,
  mockSetRemoteConfig,
  mockGetRemoteApiKey,
  mockSetRemoteApiKey,
  mockClearRemoteApiKey,
  mockHasRemoteApiKey,
  mockTestConnection,
  mockCreateRemoteClient,
  mockGetFeatureFlag,
  mockSetFeatureFlag,
} = vi.hoisted(() => {
  const mockTestConnection = vi.fn();
  const mockCreateRemoteClient = vi.fn(() => ({ testConnection: mockTestConnection }));
  return {
    capturedHandlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
    mockGetRemoteConfig: vi.fn(),
    mockSetRemoteConfig: vi.fn(),
    mockGetRemoteApiKey: vi.fn(),
    mockSetRemoteApiKey: vi.fn(),
    mockClearRemoteApiKey: vi.fn(),
    mockHasRemoteApiKey: vi.fn(),
    mockTestConnection,
    mockCreateRemoteClient,
    mockGetFeatureFlag: vi.fn(),
    mockSetFeatureFlag: vi.fn(),
  };
});

// ── Capture handlers ───────────────────────────────────────────────────────
vi.mock('../../../src/background/rpc.js', () => ({
  registerHandler: (method: string, handler: (...args: unknown[]) => Promise<unknown>) => {
    capturedHandlers.set(method, handler);
  },
  startRpcServer: vi.fn(),
  setReadyBarrier: vi.fn(),
}));

// ── Mock all heavy background deps ─────────────────────────────────────────
vi.mock('../../../src/indexer/producers/bookmarks.js', () => ({ installBookmarksListeners: vi.fn() }));
vi.mock('../../../src/indexer/producers/history.js', () => ({ installHistoryListeners: vi.fn() }));
vi.mock('../../../src/indexer/producers/tabs.js', () => ({ installTabsListeners: vi.fn() }));
vi.mock('../../../src/indexer/alarms.js', () => ({ installAlarms: vi.fn(async () => {}), LRU_SWEEP_ALARM: 'lru-sweep' }));
vi.mock('../../../src/indexer/bulk-pass.js', () => ({ runBulkPassIfNeeded: vi.fn(async () => {}) }));
vi.mock('../../../src/indexer/worker-loop.js', () => ({ startIndexerLoop: vi.fn() }));
vi.mock('../../../src/background/debug-rpc.js', () => ({ registerDebugHandlers: vi.fn(), DEBUG_GET_ALL_ITEMS: 'debug:getAllItems' }));
vi.mock('../../../src/background/omnibox.js', () => ({ installOmnibox: vi.fn() }));
vi.mock('../../../src/background/warm.js', () => ({ installStartupWarm: vi.fn() }));
vi.mock('../../../src/background/migration.js', () => ({
  checkMigration: vi.fn(async () => false),
  runMigration: vi.fn(),
  dismissBanner: vi.fn(),
  getBannerState: vi.fn(async () => false),
}));
vi.mock('../../../src/indexer/producers/opportunistic-snippet.js', () => ({ installOpportunisticSnippet: vi.fn() }));
vi.mock('../../../src/background/sidebar-context.js', () => ({ installSidebarContext: vi.fn() }));
vi.mock('../../../src/storage/lex.js', () => ({ loadLex: vi.fn(async () => undefined), saveLex: vi.fn() }));
vi.mock('../../../src/query/lex.js', () => ({
  createLex: vi.fn(() => ({ add: vi.fn(), remove: vi.fn(), search: vi.fn(() => []), serialize: vi.fn(() => new Uint8Array()), deserialize: vi.fn(), size: vi.fn(() => 0) })),
}));
vi.mock('../../../src/query/dot-wasm.js', () => ({ loadDot: vi.fn(async () => () => 0) }));
vi.mock('../../../src/query/engine.js', () => ({ initEngine: vi.fn(), search: vi.fn() }));
vi.mock('../../../src/indexer/handlers.js', () => ({ setSharedLex: vi.fn(), getSharedLex: vi.fn() }));
vi.mock('../../../src/models/local.js', () => ({
  setWorkerFactory: vi.fn(),
  resetWorker: vi.fn(),
  embed: vi.fn(async () => []),
  getLocalModelId: () => 'MiniLM-L6-v2',
}));
vi.mock('../../../src/models/router.js', () => ({
  refreshModelId: vi.fn(async () => 'local:MiniLM-L6-v2'),
  getModelId: () => 'local:MiniLM-L6-v2',
  embedQuery: vi.fn(),
  embedIndex: vi.fn(),
}));
vi.mock('../../../src/background/sidebar-handlers.js', () => ({ registerSidebarHandlers: vi.fn() }));
vi.mock('../../../src/indexer/producers/bulk-crawl.js', () => ({ installBulkCrawl: vi.fn() }));
vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    runtime: { onInstalled: { addListener: vi.fn() }, onStartup: { addListener: vi.fn() }, onMessage: { addListener: vi.fn() } },
    storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}), remove: vi.fn(async () => {}) } },
    omnibox: { onInputChanged: { addListener: vi.fn() }, onInputEntered: { addListener: vi.fn() } },
  },
}));

// ── T5 remote-specific mocks ───────────────────────────────────────────────
vi.mock('../../../src/storage/remote-config.js', () => ({
  getRemoteConfig: mockGetRemoteConfig,
  setRemoteConfig: mockSetRemoteConfig,
}));
vi.mock('../../../src/storage/settings-secret.js', () => ({
  getRemoteApiKey: mockGetRemoteApiKey,
  setRemoteApiKey: mockSetRemoteApiKey,
  clearRemoteApiKey: mockClearRemoteApiKey,
  hasRemoteApiKey: mockHasRemoteApiKey,
}));
vi.mock('../../../src/models/remote.js', () => ({
  createRemoteClient: mockCreateRemoteClient,
  PROVIDER_PRESETS: {
    openai: { baseUrl: 'https://api.openai.com/v1', embedModel: 'text-embedding-3-small', chatModel: 'gpt-4o-mini', authScheme: 'bearer' },
    azure: { baseUrl: '', embedModel: '', chatModel: '', authScheme: 'api-key' },
    ollama: { baseUrl: 'http://localhost:11434/v1', embedModel: 'nomic-embed-text', chatModel: 'llama3', authScheme: 'bearer' },
    generic: { baseUrl: '', embedModel: '', chatModel: '', authScheme: 'bearer' },
  },
}));
vi.mock('../../../src/shared/features.js', () => ({
  getFeatureFlag: mockGetFeatureFlag,
  setFeatureFlag: mockSetFeatureFlag,
}));

// ── Bootstrap ──────────────────────────────────────────────────────────────
import { ready } from '../../../src/background/index.js';
import { refreshModelId } from '../../../src/models/router.js';
await ready;

// ── Helpers ───────────────────────────────────────────────────────────────
function handler(method: string): (...args: unknown[]) => Promise<unknown> {
  const h = capturedHandlers.get(method);
  if (!h) throw new Error(`handler not registered: ${method}`);
  return h;
}

// ── Tests ─────────────────────────────────────────────────────────────────
describe('remote-config-get handler', () => {
  beforeEach(() => {
    mockGetRemoteConfig.mockReset();
    mockHasRemoteApiKey.mockReset();
  });

  it('returns null when no config stored', async () => {
    mockGetRemoteConfig.mockResolvedValue(null);
    const result = await handler('remote-config-get')();
    expect(result).toBeNull();
  });

  it('returns config with hasKey=false when no key stored', async () => {
    mockGetRemoteConfig.mockResolvedValue({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', embedModel: 'e', chatModel: 'c' });
    mockHasRemoteApiKey.mockResolvedValue(false);
    const result = await handler('remote-config-get')() as { hasKey: boolean };
    expect(result.hasKey).toBe(false);
  });

  it('returns config with hasKey=true when key is stored', async () => {
    mockGetRemoteConfig.mockResolvedValue({ provider: 'azure', baseUrl: 'https://azure.example.com', embedModel: 'e', chatModel: 'c' });
    mockHasRemoteApiKey.mockResolvedValue(true);
    const result = await handler('remote-config-get')() as { provider: string; hasKey: boolean };
    expect(result.provider).toBe('azure');
    expect(result.hasKey).toBe(true);
  });
});

describe('remote-config-set handler', () => {
  beforeEach(() => {
    mockSetRemoteConfig.mockReset().mockResolvedValue(undefined);
    vi.mocked(refreshModelId).mockReset().mockResolvedValue('local:MiniLM-L6-v2');
  });

  it('calls setRemoteConfig with the patch', async () => {
    const patch = { provider: 'openai', baseUrl: 'https://api.openai.com/v1' };
    await handler('remote-config-set')(patch);
    expect(mockSetRemoteConfig).toHaveBeenCalledWith(patch);
  });

  it('calls refreshModelId after setting config', async () => {
    await handler('remote-config-set')({ provider: 'openai' });
    expect(refreshModelId).toHaveBeenCalled();
  });
});

describe('remote-key-set handler', () => {
  beforeEach(() => {
    mockSetRemoteApiKey.mockReset().mockResolvedValue(undefined);
    vi.mocked(refreshModelId).mockReset().mockResolvedValue('local:MiniLM-L6-v2');
  });

  it('calls setRemoteApiKey with provider and key', async () => {
    await handler('remote-key-set')('openai', 'sk-test-123');
    expect(mockSetRemoteApiKey).toHaveBeenCalledWith('openai', 'sk-test-123');
  });

  it('calls refreshModelId after setting key', async () => {
    await handler('remote-key-set')('openai', 'sk-test');
    expect(refreshModelId).toHaveBeenCalled();
  });
});

describe('remote-key-clear handler', () => {
  beforeEach(() => {
    mockClearRemoteApiKey.mockReset().mockResolvedValue(undefined);
    vi.mocked(refreshModelId).mockReset().mockResolvedValue('local:MiniLM-L6-v2');
  });

  it('calls clearRemoteApiKey with provider', async () => {
    await handler('remote-key-clear')('azure');
    expect(mockClearRemoteApiKey).toHaveBeenCalledWith('azure');
  });

  it('calls refreshModelId after clearing key', async () => {
    await handler('remote-key-clear')('ollama');
    expect(refreshModelId).toHaveBeenCalled();
  });
});

describe('remote-test-connection handler', () => {
  beforeEach(() => {
    mockGetRemoteConfig.mockReset();
    mockGetRemoteApiKey.mockReset();
    mockTestConnection.mockReset();
    mockCreateRemoteClient.mockReset().mockReturnValue({ testConnection: mockTestConnection });
  });

  it('returns not-configured when no config stored', async () => {
    mockGetRemoteConfig.mockResolvedValue(null);
    const result = await handler('remote-test-connection')() as { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toBe('not-configured');
  });

  it('returns not-configured when config exists but no key stored', async () => {
    mockGetRemoteConfig.mockResolvedValue({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', embedModel: 'e', chatModel: 'c' });
    mockGetRemoteApiKey.mockResolvedValue(null);
    const result = await handler('remote-test-connection')() as { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toBe('not-configured');
  });

  it('calls createRemoteClient.testConnection when fully configured', async () => {
    const cfg = { provider: 'openai', baseUrl: 'https://api.openai.com/v1', embedModel: 'e', chatModel: 'c' };
    mockGetRemoteConfig.mockResolvedValue(cfg);
    mockGetRemoteApiKey.mockResolvedValue('sk-live-key');
    mockTestConnection.mockResolvedValue({ ok: true, latencyMs: 55 });

    const result = await handler('remote-test-connection')() as { ok: boolean; latencyMs: number };
    expect(mockCreateRemoteClient).toHaveBeenCalledWith({ ...cfg, apiKey: 'sk-live-key' });
    expect(mockTestConnection).toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(result.latencyMs).toBe(55);
  });
});

describe('feature-flag-get handler', () => {
  beforeEach(() => { mockGetFeatureFlag.mockReset(); });

  it('calls getFeatureFlag with the provided name and returns result', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    const result = await handler('feature-flag-get')('REMOTE_MODEL');
    expect(mockGetFeatureFlag).toHaveBeenCalledWith('REMOTE_MODEL');
    expect(result).toBe(true);
  });

  it('returns false when flag is off', async () => {
    mockGetFeatureFlag.mockResolvedValue(false);
    const result = await handler('feature-flag-get')('RERANK');
    expect(result).toBe(false);
  });
});

describe('feature-flag-set handler', () => {
  beforeEach(() => {
    mockSetFeatureFlag.mockReset().mockResolvedValue(undefined);
    vi.mocked(refreshModelId).mockReset().mockResolvedValue('local:MiniLM-L6-v2');
  });

  it('calls setFeatureFlag with name and enabled=true', async () => {
    await handler('feature-flag-set')('REMOTE_MODEL', true);
    expect(mockSetFeatureFlag).toHaveBeenCalledWith('REMOTE_MODEL', true);
  });

  it('calls setFeatureFlag with name and enabled=false', async () => {
    await handler('feature-flag-set')('AUTOTAG', false);
    expect(mockSetFeatureFlag).toHaveBeenCalledWith('AUTOTAG', false);
  });

  it('calls refreshModelId when REMOTE_MODEL is toggled on', async () => {
    await handler('feature-flag-set')('REMOTE_MODEL', true);
    expect(refreshModelId).toHaveBeenCalled();
  });

  it('calls refreshModelId when REMOTE_MODEL is toggled off', async () => {
    await handler('feature-flag-set')('REMOTE_MODEL', false);
    expect(refreshModelId).toHaveBeenCalled();
  });

  it('does not call refreshModelId when other flags are toggled', async () => {
    for (const flag of ['RERANK', 'AUTOTAG', 'TAB_DEDUP'] as const) {
      vi.mocked(refreshModelId).mockReset();
      await handler('feature-flag-set')(flag, true);
      expect(refreshModelId).not.toHaveBeenCalled();
    }
  });
});
