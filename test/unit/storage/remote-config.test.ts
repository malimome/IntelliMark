import { describe, it, expect } from 'vitest';
import { getRemoteConfig, setRemoteConfig } from '../../../src/storage/remote-config.js';

describe('storage/remote-config', () => {
  it('getRemoteConfig returns null when unset', async () => {
    const result = await getRemoteConfig();
    expect(result).toBeNull();
  });

  it('setRemoteConfig + getRemoteConfig round-trips a full config', async () => {
    await setRemoteConfig({
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      embedModel: 'text-embedding-3-small',
      chatModel: 'gpt-4o-mini',
    });
    const result = await getRemoteConfig();
    expect(result).toEqual({
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      embedModel: 'text-embedding-3-small',
      chatModel: 'gpt-4o-mini',
    });
  });

  it('setRemoteConfig merges a partial patch with existing values', async () => {
    await setRemoteConfig({
      provider: 'ollama',
      baseUrl: 'http://localhost:11434/v1',
      embedModel: 'nomic-embed-text',
      chatModel: 'llama3',
    });
    await setRemoteConfig({ embedModel: 'nomic-embed-text-v1.5' });
    const result = await getRemoteConfig();
    expect(result?.provider).toBe('ollama');
    expect(result?.embedModel).toBe('nomic-embed-text-v1.5');
    expect(result?.chatModel).toBe('llama3');
  });

  it('round-trips all four provider types', async () => {
    for (const provider of ['openai', 'azure', 'ollama', 'generic'] as const) {
      await setRemoteConfig({ provider, baseUrl: 'http://test', embedModel: 'em', chatModel: 'cm' });
      const result = await getRemoteConfig();
      expect(result?.provider).toBe(provider);
    }
  });
});
