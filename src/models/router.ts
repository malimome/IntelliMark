import { embed, getLocalModelId } from './local.js';
import * as remote from './remote.js';
import { getFeatureFlag } from '../shared/features.js';

let _cachedModelId = `local:${getLocalModelId()}`;

async function getRemoteSetup(): Promise<{ apiKey: string; cfg: import('../storage/remote-config.js').StoredRemoteConfig } | null> {
  const { getRemoteConfig } = await import('../storage/remote-config.js');
  const cfg = await getRemoteConfig();
  if (!cfg) return null;
  const { getRemoteApiKey } = await import('../storage/settings-secret.js');
  const apiKey = await getRemoteApiKey(cfg.provider);
  if (!apiKey) return null;
  return { apiKey, cfg };
}

export async function embedQuery(text: string, signal?: AbortSignal): Promise<Float32Array> {
  if (await getFeatureFlag('REMOTE_MODEL')) {
    const setup = await getRemoteSetup();
    if (setup) {
      const client = remote.createRemoteClient({ ...setup.cfg, apiKey: setup.apiKey });
      const vecs = await client.embed([text], signal);
      return vecs[0];
    }
  }
  const [v] = await embed([text]);
  return v;
}

export async function embedIndex(texts: string[]): Promise<Float32Array[]> {
  return embed(texts);
}

export function getModelId(): string {
  return _cachedModelId;
}

export async function refreshModelId(): Promise<string> {
  if (await getFeatureFlag('REMOTE_MODEL')) {
    const setup = await getRemoteSetup();
    if (setup) {
      _cachedModelId = `remote:${setup.cfg.provider}:${setup.cfg.embedModel}`;
      return _cachedModelId;
    }
  }
  _cachedModelId = `local:${getLocalModelId()}`;
  return _cachedModelId;
}

/** Resets the cached model id — use in tests only. */
export function _resetModelIdCacheForTest(): void {
  _cachedModelId = `local:${getLocalModelId()}`;
}
