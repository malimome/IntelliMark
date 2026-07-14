import { FEATURES, type FeatureName } from './config.js';
import { META_KEYS, meta } from '../storage/meta.js';

const FEATURE_TO_META_KEY: Record<FeatureName, string> = {
  REMOTE_MODEL: META_KEYS.REMOTE_MODEL_ENABLED,
  RERANK: META_KEYS.RERANK_ENABLED,
  AUTOTAG: META_KEYS.AUTOTAG_ENABLED,
  TAB_DEDUP: META_KEYS.TAB_DEDUP_ENABLED,
};

function coerceToBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.toLowerCase() === 'true' || value === '1';
  if (typeof value === 'number') return value !== 0;
  return Boolean(value);
}

export async function getFeatureFlag(name: FeatureName): Promise<boolean> {
  const metaKey = FEATURE_TO_META_KEY[name];
  const storedValue = await meta.get<unknown>(metaKey);
  
  if (storedValue !== undefined) {
    return coerceToBoolean(storedValue);
  }
  
  return FEATURES[name];
}

export async function setFeatureFlag(name: FeatureName, enabled: boolean): Promise<void> {
  const metaKey = FEATURE_TO_META_KEY[name];
  await meta.set(metaKey, enabled);
}
