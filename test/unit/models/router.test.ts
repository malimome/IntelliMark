import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setWorkerFactory, resetWorker } from '../../../src/models/local.js';
import type { WorkerLike, EmbedRequest, EmbedResponse } from '../../../src/models/protocol.js';

// ---------------------------------------------------------------------------
// Module mocks — declared before any imports from the module under test.
// ---------------------------------------------------------------------------

vi.mock('../../../src/shared/features.js', () => ({
  getFeatureFlag: vi.fn().mockResolvedValue(false),
}));

vi.mock('../../../src/storage/remote-config.js', () => ({
  getRemoteConfig: vi.fn().mockResolvedValue(null),
}));

vi.mock('../../../src/storage/settings-secret.js', () => ({
  getRemoteApiKey: vi.fn().mockResolvedValue(null),
}));

vi.mock('../../../src/models/remote.js', () => ({
  createRemoteClient: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Lazy imports after vi.mock declarations.
// ---------------------------------------------------------------------------
const {
  embedQuery, embedIndex, getModelId, refreshModelId, _resetModelIdCacheForTest,
} = await import('../../../src/models/router.js');
const { getFeatureFlag } = await import('../../../src/shared/features.js');
const { getRemoteConfig } = await import('../../../src/storage/remote-config.js');
const { getRemoteApiKey } = await import('../../../src/storage/settings-secret.js');
const { createRemoteClient } = await import('../../../src/models/remote.js');

const mockGetFeatureFlag = vi.mocked(getFeatureFlag);
const mockGetRemoteConfig = vi.mocked(getRemoteConfig);
const mockGetRemoteApiKey = vi.mocked(getRemoteApiKey);
const mockCreateRemoteClient = vi.mocked(createRemoteClient);

// ---------------------------------------------------------------------------
// Fake local worker
// ---------------------------------------------------------------------------

function fakeWorker(): WorkerLike {
  const listeners = new Set<(ev: MessageEvent<EmbedResponse>) => void>();
  return {
    postMessage(req: EmbedRequest) {
      const vectors = req.texts.map(() => new Float32Array([1, 2, 3]));
      queueMicrotask(() => listeners.forEach((l) => l({ data: { id: req.id, ok: true, vectors } } as MessageEvent<EmbedResponse>)));
    },
    addEventListener(_t: string, h: (ev: MessageEvent<EmbedResponse>) => void) { listeners.add(h); },
    removeEventListener(_t: string, h: (ev: MessageEvent<EmbedResponse>) => void) { listeners.delete(h); },
  };
}

beforeEach(() => {
  resetWorker();
  setWorkerFactory(fakeWorker);
  _resetModelIdCacheForTest();
  vi.clearAllMocks();
  mockGetFeatureFlag.mockResolvedValue(false);
  mockGetRemoteConfig.mockResolvedValue(null);
  mockGetRemoteApiKey.mockResolvedValue(null);
});

// ---------------------------------------------------------------------------
// embedQuery — always local
// ---------------------------------------------------------------------------

describe('models/router', () => {
  it('embedQuery returns a single vector from local when flag is off', async () => {
    const v = await embedQuery('hello');
    expect(v).toBeInstanceOf(Float32Array);
    expect(v.length).toBe(3);
    expect(mockCreateRemoteClient).not.toHaveBeenCalled();
  });

  it('embedQuery stays local when REMOTE_MODEL flag is on but no remote config', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue(null);
    const v = await embedQuery('hello');
    expect(v).toBeInstanceOf(Float32Array);
    expect(mockCreateRemoteClient).not.toHaveBeenCalled();
  });

  it('embedQuery stays local even when fully configured (flag on + config + key) — remote embed deferred to Phase 5', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue({
      provider: 'openai', baseUrl: 'https://api.openai.com/v1',
      embedModel: 'text-embedding-3-small', chatModel: 'gpt-4o-mini',
    });
    mockGetRemoteApiKey.mockResolvedValue('sk-test-key');

    const v = await embedQuery('hello');
    expect(v).toBeInstanceOf(Float32Array);
    expect(v.length).toBe(3);
    // Remote client must never be called — dim mismatch would break dot().
    expect(mockCreateRemoteClient).not.toHaveBeenCalled();
  });

  // ---------------------------------------------------------------------------
  // embedIndex — always local
  // ---------------------------------------------------------------------------

  it('embedIndex always uses local regardless of remote config', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue({
      provider: 'openai', baseUrl: 'https://api.openai.com/v1',
      embedModel: 'text-embedding-3-small', chatModel: 'gpt-4o-mini',
    });
    mockGetRemoteApiKey.mockResolvedValue('sk-test-key');

    const vs = await embedIndex(['a', 'b']);
    expect(vs.length).toBe(2);
    expect(mockCreateRemoteClient).not.toHaveBeenCalled();
  });

  it('embedIndex passes through to local (basic check)', async () => {
    const vs = await embedIndex(['a', 'b']);
    expect(vs.length).toBe(2);
  });

  // ---------------------------------------------------------------------------
  // getModelId / refreshModelId — always local in v2.2.0-beta.1
  // ---------------------------------------------------------------------------

  it('getModelId defaults to local:MiniLM-L6-v2', () => {
    expect(getModelId()).toBe('local:MiniLM-L6-v2');
  });

  it('refreshModelId returns local id when flag off', async () => {
    const id = await refreshModelId();
    expect(id).toBe('local:MiniLM-L6-v2');
    expect(getModelId()).toBe('local:MiniLM-L6-v2');
  });

  it('refreshModelId always returns local:MiniLM-L6-v2 regardless of remote config', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue({
      provider: 'openai', baseUrl: 'https://api.openai.com/v1',
      embedModel: 'text-embedding-3-small', chatModel: 'gpt-4o-mini',
    });
    mockGetRemoteApiKey.mockResolvedValue('sk-test');

    const id = await refreshModelId();
    expect(id).toBe('local:MiniLM-L6-v2');
    expect(getModelId()).toBe('local:MiniLM-L6-v2');
  });
});
