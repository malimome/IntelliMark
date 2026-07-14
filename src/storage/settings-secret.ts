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

/** Bullet placeholder shown in the UI when a key is already stored. */
export const KEY_PLACEHOLDER = '••••••••';

/**
 * Store an API key for a remote provider.
 * @param provider The remote provider name.
 * @param key The API key to store.
 * @throws {Error} if key is empty, whitespace-only, or equals the UI placeholder.
 */
export async function setRemoteApiKey(provider: RemoteProvider, key: string): Promise<void> {
  if (!key || !key.trim()) throw new Error('empty-key');
  if (key === KEY_PLACEHOLDER) throw new Error('placeholder-key');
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
 * Treats empty, whitespace-only, and placeholder values as absent.
 * @param provider The remote provider name.
 * @returns True if a non-empty, non-placeholder key is stored.
 */
export async function hasRemoteApiKey(provider: RemoteProvider): Promise<boolean> {
  const key = await getRemoteApiKey(provider);
  return typeof key === 'string' && key.trim().length > 0 && key !== KEY_PLACEHOLDER;
}
