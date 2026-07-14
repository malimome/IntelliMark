/**
 * Non-secret remote configuration storage.
 *
 * Stores provider, baseUrl, embedModel, and chatModel in the `meta` store.
 * The API key itself lives in `settings-secret.ts` (storage.local).
 * @module
 */

import type { RemoteProvider } from './settings-secret.js';
import { meta, META_KEYS } from './meta.js';

export interface StoredRemoteConfig {
  provider: RemoteProvider;
  baseUrl: string;
  embedModel: string;
  chatModel: string;
}

export async function getRemoteConfig(): Promise<StoredRemoteConfig | null> {
  const val = await meta.get<StoredRemoteConfig>(META_KEYS.REMOTE_CONFIG);
  return val ?? null;
}

export async function setRemoteConfig(patch: Partial<StoredRemoteConfig>): Promise<void> {
  const current = await getRemoteConfig();
  const next = { ...(current ?? {}), ...patch } as StoredRemoteConfig;
  await meta.set(META_KEYS.REMOTE_CONFIG, next);
}
