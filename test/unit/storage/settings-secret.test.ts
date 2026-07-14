import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    storage: {
      local: {
        set: vi.fn(),
        get: vi.fn(),
        remove: vi.fn(),
      },
    },
  },
}));

vi.mock('../../../src/shared/log.js', () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Lazy imports after vi.mock declarations.
import { browser } from '../../../src/platform/index.js';
import { log } from '../../../src/shared/log.js';
import {
  setRemoteApiKey,
  getRemoteApiKey,
  clearRemoteApiKey,
  hasRemoteApiKey,
  KEY_PLACEHOLDER,
  type RemoteProvider,
} from '../../../src/storage/settings-secret.js';

describe('settings-secret', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Clear any stored keys from previous tests by resetting mocks
    vi.mocked(browser.storage.local.set).mockResolvedValue(undefined);
    vi.mocked(browser.storage.local.get).mockResolvedValue({});
    vi.mocked(browser.storage.local.remove).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('round-trip: set → get', () => {
    it('returns the same value after setting', async () => {
      const provider: RemoteProvider = 'openai';
      const key = 'sk-1234567890';

      // Mock set to succeed
      vi.mocked(browser.storage.local.set).mockResolvedValue(undefined);

      // Mock get to return the key
      vi.mocked(browser.storage.local.get).mockResolvedValue({
        'secret:remote:openai:apiKey': key,
      });

      // Set the key
      await setRemoteApiKey(provider, key);

      // Get the key
      const retrieved = await getRemoteApiKey(provider);

      expect(retrieved).toBe(key);
      expect(browser.storage.local.set).toHaveBeenCalledWith({
        'secret:remote:openai:apiKey': key,
      });
      expect(browser.storage.local.get).toHaveBeenCalledWith([
        'secret:remote:openai:apiKey',
      ]);
    });
  });

  describe('clear', () => {
    it('after clear, get returns null and hasRemoteApiKey returns false', async () => {
      const provider: RemoteProvider = 'azure';

      // Mock clear
      vi.mocked(browser.storage.local.remove).mockResolvedValue(undefined);

      // Mock get to return empty (after clear)
      vi.mocked(browser.storage.local.get).mockResolvedValue({});

      // Clear the key
      await clearRemoteApiKey(provider);

      // Get should return null
      const retrieved = await getRemoteApiKey(provider);
      expect(retrieved).toBeNull();

      // hasRemoteApiKey should return false
      const exists = await hasRemoteApiKey(provider);
      expect(exists).toBe(false);

      expect(browser.storage.local.remove).toHaveBeenCalledWith([
        'secret:remote:azure:apiKey',
      ]);
    });
  });

  describe('missing key', () => {
    it('returns null when key is not set', async () => {
      const provider: RemoteProvider = 'ollama';

      // Mock get to return empty object (key not present)
      vi.mocked(browser.storage.local.get).mockResolvedValue({});

      const retrieved = await getRemoteApiKey(provider);

      expect(retrieved).toBeNull();
      expect(browser.storage.local.get).toHaveBeenCalledWith([
        'secret:remote:ollama:apiKey',
      ]);
    });
  });

  describe('different providers', () => {
    it('stores different providers independently', async () => {
      const openaiKey = 'sk-openai-key';
      const azureKey = 'sk-azure-key';
      const ollamaKey = 'sk-ollama-key';

      // Setup mocks for each set/get
      vi.mocked(browser.storage.local.set).mockResolvedValue(undefined);

      // Mock multiple get calls with different results
      vi.mocked(browser.storage.local.get)
        .mockResolvedValueOnce({ 'secret:remote:openai:apiKey': openaiKey })
        .mockResolvedValueOnce({ 'secret:remote:azure:apiKey': azureKey })
        .mockResolvedValueOnce({ 'secret:remote:ollama:apiKey': ollamaKey });

      // Set keys for different providers
      await setRemoteApiKey('openai', openaiKey);
      await setRemoteApiKey('azure', azureKey);
      await setRemoteApiKey('ollama', ollamaKey);

      // Get keys and verify they're stored separately
      const retrievedOpenai = await getRemoteApiKey('openai');
      const retrievedAzure = await getRemoteApiKey('azure');
      const retrievedOllama = await getRemoteApiKey('ollama');

      expect(retrievedOpenai).toBe(openaiKey);
      expect(retrievedAzure).toBe(azureKey);
      expect(retrievedOllama).toBe(ollamaKey);

      // Verify correct storage keys were used
      const setCalls = vi.mocked(browser.storage.local.set).mock.calls;
      expect(setCalls[0][0]).toEqual({
        'secret:remote:openai:apiKey': openaiKey,
      });
      expect(setCalls[1][0]).toEqual({
        'secret:remote:azure:apiKey': azureKey,
      });
      expect(setCalls[2][0]).toEqual({
        'secret:remote:ollama:apiKey': ollamaKey,
      });
    });
  });

  describe('log spy test: no raw key in logs', () => {
    it('key never appears in any log call across full round-trip', async () => {
      const provider: RemoteProvider = 'openai';
      const secretKey = 'sk-super-secret-1234567890';

      // Mock storage operations
      vi.mocked(browser.storage.local.set).mockResolvedValue(undefined);
      vi.mocked(browser.storage.local.get).mockResolvedValue({
        'secret:remote:openai:apiKey': secretKey,
      });
      vi.mocked(browser.storage.local.remove).mockResolvedValue(undefined);

      // Perform full round-trip: set → get → clear
      await setRemoteApiKey(provider, secretKey);
      const retrieved = await getRemoteApiKey(provider);
      await clearRemoteApiKey(provider);

      // Verify all log methods exist and check their calls
      expect(log.info).toBeDefined();
      expect(log.warn).toBeDefined();
      expect(log.error).toBeDefined();

      // Collect all log calls
      const infoCalls = vi.mocked(log.info).mock.calls;
      const warnCalls = vi.mocked(log.warn).mock.calls;
      const errorCalls = vi.mocked(log.error).mock.calls;

      // Convert all calls to strings and check if secret appears
      const allLogContent = [
        ...infoCalls.map((call) => JSON.stringify(call)),
        ...warnCalls.map((call) => JSON.stringify(call)),
        ...errorCalls.map((call) => JSON.stringify(call)),
      ].join('|');

      // The secret key should never appear in any log output
      expect(allLogContent).not.toContain(secretKey);

      // Sanity check: we should have called getRemoteApiKey which used the key
      expect(retrieved).toBe(secretKey);
    });
  });

  describe('hasRemoteApiKey', () => {
    it('returns true when key is set', async () => {
      const provider: RemoteProvider = 'generic';
      const key = 'some-api-key';

      vi.mocked(browser.storage.local.get).mockResolvedValue({
        'secret:remote:generic:apiKey': key,
      });

      const exists = await hasRemoteApiKey(provider);

      expect(exists).toBe(true);
    });

    it('returns false when key is not set', async () => {
      const provider: RemoteProvider = 'generic';

      vi.mocked(browser.storage.local.get).mockResolvedValue({});

      const exists = await hasRemoteApiKey(provider);

      expect(exists).toBe(false);
    });

    it('returns false for stored empty string', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ 'secret:remote:openai:apiKey': '' });
      expect(await hasRemoteApiKey('openai')).toBe(false);
    });

    it('returns false for stored whitespace-only string', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ 'secret:remote:openai:apiKey': '   ' });
      expect(await hasRemoteApiKey('openai')).toBe(false);
    });

    it('returns false for stored placeholder', async () => {
      vi.mocked(browser.storage.local.get).mockResolvedValue({ 'secret:remote:openai:apiKey': KEY_PLACEHOLDER });
      expect(await hasRemoteApiKey('openai')).toBe(false);
    });
  });

  describe('setRemoteApiKey validation', () => {
    it('throws "empty-key" for empty string', async () => {
      await expect(setRemoteApiKey('openai', '')).rejects.toThrow('empty-key');
      expect(browser.storage.local.set).not.toHaveBeenCalled();
    });

    it('throws "empty-key" for whitespace-only string', async () => {
      await expect(setRemoteApiKey('openai', '   ')).rejects.toThrow('empty-key');
      expect(browser.storage.local.set).not.toHaveBeenCalled();
    });

    it('throws "placeholder-key" for the bullet placeholder', async () => {
      await expect(setRemoteApiKey('openai', KEY_PLACEHOLDER)).rejects.toThrow('placeholder-key');
      expect(browser.storage.local.set).not.toHaveBeenCalled();
    });
  });
});
