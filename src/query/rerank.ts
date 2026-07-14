/**
 * Remote re-rank module with session-scoped LRU cache.
 *
 * `rerankTop20` takes the top-20 search candidates, checks the RERANK feature
 * flag + remote configuration lazily, and calls the remote chat model to
 * produce a re-ordered list. Results are cached (keyed on query + candidate
 * ids) to avoid redundant remote calls within the same session.
 * @module
 */

import { createRemoteClient } from '../models/remote.js';

// ─── Public types ─────────────────────────────────────────────────────────────

export interface RerankCandidate {
  id: string;
  text: string;
}

export interface RerankInput {
  /** Opaque id used to correlate the refine-ready broadcast with the search response. */
  refineToken: string;
  query: string;
  /** Caller pre-truncates to top 20. */
  candidates: RerankCandidate[];
}

export interface RerankResult {
  refineToken: string;
  /** Full re-ordered id list; ids absent from the remote response are appended in original order. */
  orderedIds: string[];
}

// ─── LRU cache ────────────────────────────────────────────────────────────────

const CACHE_CAP = 50;
// Map preserves insertion order; LRU = delete+reinsert on access, evict first key on overflow.
const _cache = new Map<string, string[]>();

function lruGet(key: string): string[] | undefined {
  const val = _cache.get(key);
  if (val === undefined) return undefined;
  _cache.delete(key);
  _cache.set(key, val);
  return val;
}

function lruSet(key: string, value: string[]): void {
  if (_cache.has(key)) _cache.delete(key);
  _cache.set(key, value);
  if (_cache.size > CACHE_CAP) {
    const firstKey = _cache.keys().next().value;
    if (firstKey !== undefined) _cache.delete(firstKey);
  }
}

// ─── SHA-1 helper ─────────────────────────────────────────────────────────────

async function sha1Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

// ─── rerankTop20 ─────────────────────────────────────────────────────────────

export async function rerankTop20(input: RerankInput, signal?: AbortSignal): Promise<RerankResult> {
  const { refineToken, query, candidates } = input;
  const inputIds = candidates.map(c => c.id);

  const cacheKey = await sha1Hex(query + '|' + inputIds.join(','));

  const cached = lruGet(cacheKey);
  if (cached !== undefined) {
    return { refineToken, orderedIds: cached };
  }

  // Lazy-load to avoid pulling storage/browser into non-browser contexts.
  const [{ getFeatureFlag }, { getRemoteConfig }, { getRemoteApiKey }] = await Promise.all([
    import('../shared/features.js'),
    import('../storage/remote-config.js'),
    import('../storage/settings-secret.js'),
  ]);

  if (!await getFeatureFlag('RERANK')) return { refineToken, orderedIds: inputIds };

  const cfg = await getRemoteConfig();
  if (!cfg) return { refineToken, orderedIds: inputIds };

  const apiKey = await getRemoteApiKey(cfg.provider);
  if (!apiKey) return { refineToken, orderedIds: inputIds };

  const remoteIds = await createRemoteClient({ ...cfg, apiKey }).rerank(query, candidates, signal);

  // Preserve remote order for known ids; append remaining in original order.
  const candidateIdSet = new Set(inputIds);
  const validRemoteIds = remoteIds.filter(id => candidateIdSet.has(id));
  const remoteIdSet = new Set(validRemoteIds);
  const missingIds = inputIds.filter(id => !remoteIdSet.has(id));
  const orderedIds = [...validRemoteIds, ...missingIds];

  lruSet(cacheKey, orderedIds);
  return { refineToken, orderedIds };
}

/** Empties the session cache — for test isolation only. */
export function _clearRerankCacheForTest(): void {
  _cache.clear();
}
