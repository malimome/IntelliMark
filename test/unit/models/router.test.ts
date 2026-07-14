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
// embedQuery — routing
// ---------------------------------------------------------------------------

describe('models/router', () => {
  it('embedQuery returns a single vector from local when flag is off', async () => {
    const v = await embedQuery('hello');
    expect(v).toBeInstanceOf(Float32Array);
    expect(v.length).toBe(3);
    expect(mockCreateRemoteClient).not.toHaveBeenCalled();
  });

  it('embedQuery falls back to local when flag on but no remote config', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue(null);
    const v = await embedQuery('hello');
    expect(v).toBeInstanceOf(Float32Array);
    expect(mockCreateRemoteClient).not.toHaveBeenCalled();
  });

  it('embedQuery falls back to local when flag on + config but no API key', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue({
      provider: 'openai', baseUrl: 'https://api.openai.com/v1',
      embedModel: 'text-embedding-3-small', chatModel: 'gpt-4o-mini',
    });
    mockGetRemoteApiKey.mockResolvedValue(null);
    const v = await embedQuery('hello');
    expect(v).toBeInstanceOf(Float32Array);
    expect(mockCreateRemoteClient).not.toHaveBeenCalled();
  });

  it('embedQuery calls remote client when flag on + config + key', async () => {
    const remoteVec = new Float32Array([9, 8, 7]);
    const mockEmbed = vi.fn().mockResolvedValue([remoteVec]);
    mockCreateRemoteClient.mockReturnValue({ embed: mockEmbed } as unknown as ReturnType<typeof import('../../../src/models/remote.js').createRemoteClient>);

    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue({
      provider: 'openai', baseUrl: 'https://api.openai.com/v1',
      embedModel: 'text-embedding-3-small', chatModel: 'gpt-4o-mini',
    });
    mockGetRemoteApiKey.mockResolvedValue('sk-test-key');

    const v = await embedQuery('hello');
    expect(v).toStrictEqual(remoteVec);
    expect(mockCreateRemoteClient).toHaveBeenCalledOnce();
    expect(mockCreateRemoteClient).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'openai',
      embedModel: 'text-embedding-3-small',
      apiKey: 'sk-test-key',
    }));
    expect(mockEmbed).toHaveBeenCalledWith(['hello'], undefined);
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
  // getModelId / refreshModelId
  // ---------------------------------------------------------------------------

  it('getModelId defaults to local:MiniLM-L6-v2', () => {
    expect(getModelId()).toBe('local:MiniLM-L6-v2');
  });

  it('refreshModelId returns local id when flag off', async () => {
    const id = await refreshModelId();
    expect(id).toBe('local:MiniLM-L6-v2');
    expect(getModelId()).toBe('local:MiniLM-L6-v2');
  });

  it('getModelId reflects remote config after refreshModelId', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue({
      provider: 'openai', baseUrl: 'https://api.openai.com/v1',
      embedModel: 'text-embedding-3-small', chatModel: 'gpt-4o-mini',
    });
    mockGetRemoteApiKey.mockResolvedValue('sk-test');

    const id = await refreshModelId();
    expect(id).toBe('remote:openai:text-embedding-3-small');
    expect(getModelId()).toBe('remote:openai:text-embedding-3-small');
  });

  it('refreshModelId falls back to local when flag off after being remote', async () => {
    // First set to remote
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue({
      provider: 'ollama', baseUrl: 'http://localhost:11434/v1',
      embedModel: 'nomic-embed-text', chatModel: 'llama3',
    });
    mockGetRemoteApiKey.mockResolvedValue('any-key');
    await refreshModelId();
    expect(getModelId()).toBe('remote:ollama:nomic-embed-text');

    // Now disable flag
    mockGetFeatureFlag.mockResolvedValue(false);
    await refreshModelId();
    expect(getModelId()).toBe('local:MiniLM-L6-v2');
  });
});
