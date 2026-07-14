import { describe, it, expect, vi, beforeEach } from 'vitest';
import { rerankTop20, _clearRerankCacheForTest, type RerankInput } from '../../../src/query/rerank.js';

// ─── Hoist mocks ─────────────────────────────────────────────────────────────

const { mockRerank, mockCreateRemoteClient, mockGetFeatureFlag, mockGetRemoteConfig, mockGetRemoteApiKey } =
  vi.hoisted(() => {
    const mockRerank = vi.fn();
    const mockCreateRemoteClient = vi.fn(() => ({ rerank: mockRerank }));
    return {
      mockRerank,
      mockCreateRemoteClient,
      mockGetFeatureFlag: vi.fn(),
      mockGetRemoteConfig: vi.fn(),
      mockGetRemoteApiKey: vi.fn(),
    };
  });

vi.mock('../../../src/models/remote.js', () => ({
  createRemoteClient: mockCreateRemoteClient,
}));
vi.mock('../../../src/shared/features.js', () => ({
  getFeatureFlag: mockGetFeatureFlag,
}));
vi.mock('../../../src/storage/remote-config.js', () => ({
  getRemoteConfig: mockGetRemoteConfig,
}));
vi.mock('../../../src/storage/settings-secret.js', () => ({
  getRemoteApiKey: mockGetRemoteApiKey,
}));

// ─── Helpers ─────────────────────────────────────────────────────────────────

const CFG = { provider: 'openai' as const, baseUrl: 'http://localhost', embedModel: 'm', chatModel: 'm' };

function enabledInput(extra: Partial<RerankInput> = {}): RerankInput {
  return {
    refineToken: 'tok',
    query: 'typescript',
    candidates: [{ id: 'a', text: 'text a' }, { id: 'b', text: 'text b' }],
    ...extra,
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('rerankTop20', () => {
  beforeEach(() => {
    _clearRerankCacheForTest();
    vi.clearAllMocks();
    // Safe defaults — override per test.
    mockGetFeatureFlag.mockResolvedValue(false);
    mockGetRemoteConfig.mockResolvedValue(null);
    mockGetRemoteApiKey.mockResolvedValue(null);
    mockRerank.mockResolvedValue(['a', 'b']);
  });

  // ── 1. Cache hit skips remote call ─────────────────────────────────────────
  it('cache hit skips remote call on second identical request', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue(CFG);
    mockGetRemoteApiKey.mockResolvedValue('sk-test');
    mockRerank.mockResolvedValue(['b', 'a']);

    const input = enabledInput();
    await rerankTop20(input);
    // Second call: same query + candidates → cache hit; remote should NOT be called again.
    mockRerank.mockRejectedValue(new Error('should not call remote on cache hit'));
    const second = await rerankTop20({ ...input, refineToken: 'tok2' });

    expect(second.orderedIds).toEqual(['b', 'a']);
    expect(mockRerank).toHaveBeenCalledTimes(1);
  });

  // ── 2. Cache miss + remote rerank ──────────────────────────────────────────
  it('cache miss calls remote and returns remote order', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue(CFG);
    mockGetRemoteApiKey.mockResolvedValue('sk-test');
    mockRerank.mockResolvedValue(['b', 'a']);

    const result = await rerankTop20(enabledInput());

    expect(result.refineToken).toBe('tok');
    expect(result.orderedIds).toEqual(['b', 'a']);
    expect(mockRerank).toHaveBeenCalledTimes(1);
  });

  // ── 3. Missing ids appended in original order ───────────────────────────────
  it('ids absent from remote response are appended in original order', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue(CFG);
    mockGetRemoteApiKey.mockResolvedValue('sk-test');
    // Remote returns only 'c' and 'b'; 'a' is missing.
    mockRerank.mockResolvedValue(['c', 'b']);

    const result = await rerankTop20({
      refineToken: 'tok',
      query: 'q',
      candidates: [{ id: 'a', text: 'x' }, { id: 'b', text: 'y' }, { id: 'c', text: 'z' }],
    });

    // c first (remote), b second (remote), a appended (missing from remote)
    expect(result.orderedIds).toEqual(['c', 'b', 'a']);
  });

  // ── 4. Feature flag off → input order, no remote call ─────────────────────
  it('returns input order and skips remote call when RERANK flag is off', async () => {
    mockGetFeatureFlag.mockResolvedValue(false);

    const result = await rerankTop20(enabledInput());

    expect(result.orderedIds).toEqual(['a', 'b']);
    expect(mockRerank).not.toHaveBeenCalled();
  });

  // ── 5. No remote config → input order ─────────────────────────────────────
  it('returns input order when no remote config is stored', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue(null);

    const result = await rerankTop20(enabledInput());

    expect(result.orderedIds).toEqual(['a', 'b']);
    expect(mockRerank).not.toHaveBeenCalled();
  });

  // ── 6. LRU eviction: 51st entry evicts the oldest ─────────────────────────
  it('evicts the oldest entry when cache grows beyond 50', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue(CFG);
    mockGetRemoteApiKey.mockResolvedValue('key');
    mockRerank.mockResolvedValue(['a']);

    // Fill cache with 50 distinct queries (q0 … q49).
    for (let i = 0; i < 50; i++) {
      await rerankTop20({ refineToken: `t${i}`, query: `q${i}`, candidates: [{ id: 'a', text: 'x' }] });
    }
    expect(mockRerank).toHaveBeenCalledTimes(50);

    // The 51st entry (q50) triggers eviction of q0.
    await rerankTop20({ refineToken: 't50', query: 'q50', candidates: [{ id: 'a', text: 'x' }] });
    expect(mockRerank).toHaveBeenCalledTimes(51);

    // Re-querying q0 should be a cache miss (it was evicted).
    await rerankTop20({ refineToken: 'tX', query: 'q0', candidates: [{ id: 'a', text: 'x' }] });
    expect(mockRerank).toHaveBeenCalledTimes(52);
  });

  // ── 7. _clearRerankCacheForTest empties the cache ─────────────────────────
  it('_clearRerankCacheForTest causes the next call to miss the cache', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue(CFG);
    mockGetRemoteApiKey.mockResolvedValue('key');
    mockRerank.mockResolvedValue(['a', 'b']);

    const input = enabledInput();
    await rerankTop20(input);
    expect(mockRerank).toHaveBeenCalledTimes(1);

    _clearRerankCacheForTest();

    await rerankTop20({ ...input, refineToken: 'tok2' });
    expect(mockRerank).toHaveBeenCalledTimes(2);
  });
});
