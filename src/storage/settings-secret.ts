/**
 * API-key secret storage module.
 *
 * Stores API keys in `browser.storage.local` (per-profile, not synced).
 * Keys are NOT encrypted at rest — this is the browser's own storage.
 * Callers are responsible for masking sensitive values in UI and logs.
 * @module
 */

import { browser } from '../platform/index.js';

export type RemoteProvider = 'openai' | 'azure' | 'ollama' | 'generic';

/**
 * Store an API key for a remote provider.
 * @param provider The remote provider name.
 * @param key The API key to store.
 */
export async function setRemoteApiKey(provider: RemoteProvider, key: string): Promise<void> {
  const storageKey = `secret:remote:${provider}:apiKey`;
  await browser.storage.local.set({ [storageKey]: key });
}

/**
 * Retrieve the stored API key for a remote provider.
 * @param provider The remote provider name.
 * @returns The stored API key, or null if not set.
 */
export async function getRemoteApiKey(provider: RemoteProvider): Promise<string | null> {
  const storageKey = `secret:remote:${provider}:apiKey`;
  const result = await browser.storage.local.get([storageKey]);
  return (result[storageKey] as string) ?? null;
}

/**
 * Clear the stored API key for a remote provider.
 * @param provider The remote provider name.
 */
export async function clearRemoteApiKey(provider: RemoteProvider): Promise<void> {
  const storageKey = `secret:remote:${provider}:apiKey`;
  await browser.storage.local.remove([storageKey]);
}

/**
 * Check if an API key is stored for a remote provider.
 * @param provider The remote provider name.
 * @returns True if a key is stored, false otherwise.
 */
export async function hasRemoteApiKey(provider: RemoteProvider): Promise<boolean> {
  const key = await getRemoteApiKey(provider);
  return key !== null;
}
