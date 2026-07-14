import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../src/storage/meta.js', () => ({
  META_KEYS: {
    REMOTE_MODEL_ENABLED: 'feature_remote_model',
    RERANK_ENABLED: 'feature_rerank',
    AUTOTAG_ENABLED: 'feature_autotag',
    TAB_DEDUP_ENABLED: 'feature_tab_dedup',
  },
  meta: { get: vi.fn(), set: vi.fn() },
}));

const { getFeatureFlag, setFeatureFlag } = await import('../../../src/shared/features.js');
const { meta } = await import('../../../src/storage/meta.js');

const mockMetaGet = vi.mocked(meta.get);
const mockMetaSet = vi.mocked(meta.set);

describe('feature flags', () => {
  beforeEach(() => {
    mockMetaGet.mockReset();
    mockMetaSet.mockReset();
  });

  describe('getFeatureFlag', () => {
    it('returns false by default when no stored value exists', async () => {
      mockMetaGet.mockResolvedValue(undefined);
      const result = await getFeatureFlag('RERANK');
      expect(result).toBe(false);
    });

    it('returns true after setFeatureFlag is called with true', async () => {
      // First set the flag to true
      await setFeatureFlag('RERANK', true);
      expect(mockMetaSet).toHaveBeenCalledWith('feature_rerank', true);

      // Then get should return the stored value
      mockMetaGet.mockResolvedValue(true);
      const result = await getFeatureFlag('RERANK');
      expect(result).toBe(true);
      expect(mockMetaGet).toHaveBeenCalledWith('feature_rerank');
    });

    it('coerces non-boolean truthy values to true', async () => {
      mockMetaGet.mockResolvedValue(1);
      let result = await getFeatureFlag('AUTOTAG');
      expect(result).toBe(true);

      mockMetaGet.mockResolvedValue('true');
      result = await getFeatureFlag('AUTOTAG');
      expect(result).toBe(true);

      mockMetaGet.mockResolvedValue('1');
      result = await getFeatureFlag('AUTOTAG');
      expect(result).toBe(true);
    });

    it('coerces non-boolean falsy values to false', async () => {
      mockMetaGet.mockResolvedValue(0);
      let result = await getFeatureFlag('TAB_DEDUP');
      expect(result).toBe(false);

      mockMetaGet.mockResolvedValue('false');
      result = await getFeatureFlag('TAB_DEDUP');
      expect(result).toBe(false);
    });

    it('respects the feature flag name for all four feature flags', async () => {
      mockMetaGet.mockResolvedValue(true);
      await getFeatureFlag('REMOTE_MODEL');
      expect(mockMetaGet).toHaveBeenCalledWith('feature_remote_model');

      mockMetaGet.mockReset();
      await getFeatureFlag('RERANK');
      expect(mockMetaGet).toHaveBeenCalledWith('feature_rerank');

      mockMetaGet.mockReset();
      await getFeatureFlag('AUTOTAG');
      expect(mockMetaGet).toHaveBeenCalledWith('feature_autotag');

      mockMetaGet.mockReset();
      await getFeatureFlag('TAB_DEDUP');
      expect(mockMetaGet).toHaveBeenCalledWith('feature_tab_dedup');
    });
  });

  describe('setFeatureFlag', () => {
    it('writes the flag value to meta storage', async () => {
      await setFeatureFlag('RERANK', true);
      expect(mockMetaSet).toHaveBeenCalledWith('feature_rerank', true);

      mockMetaSet.mockReset();
      await setFeatureFlag('AUTOTAG', false);
      expect(mockMetaSet).toHaveBeenCalledWith('feature_autotag', false);
    });
  });
});
