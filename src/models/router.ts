import { embed, getLocalModelId } from './local.js';
// Remote client import kept for future reembed support (Phase 5).
import * as remote from './remote.js';

let _cachedModelId = `local:${getLocalModelId()}`;

/**
 * Embed a single query text using the LOCAL MiniLM-L6-v2 model.
 *
 * NOTE: Remote embedding is intentionally deferred to Phase 5 (reembed task).
 * Corpus vectors are always 384-dim (local MiniLM). Routing `embedQuery` to a
 * remote provider (OpenAI 1536-dim, Ollama 768-dim) causes a length mismatch in
 * `dot-wasm.ts` on every keystroke. Until `reembed` lands, `REMOTE_MODEL` gates
 * only re-rank and auto-tag — not embedding.
 * See: docs/superpowers/plans/2026-07-14-intellimark-v2-phase-4.md
 */
export async function embedQuery(text: string, signal?: AbortSignal): Promise<Float32Array> {
  void signal; // reserved for future remote path
  const [v] = await embed([text]);
  return v;
}

export async function embedIndex(texts: string[]): Promise<Float32Array[]> {
  return embed(texts);
}

export function getModelId(): string {
  return _cachedModelId;
}

/**
 * Refresh the cached model id.
 *
 * Always returns `local:MiniLM-L6-v2` for v2.2.0-beta.1. Remote embedding is
 * deferred to Phase 5; when `reembed` lands this function will re-gain the
 * remote-config read and update the cache accordingly.
 */
export async function refreshModelId(): Promise<string> {
  _cachedModelId = `local:${getLocalModelId()}`;
  return _cachedModelId;
}

/** Resets the cached model id — use in tests only. */
export function _resetModelIdCacheForTest(): void {
  _cachedModelId = `local:${getLocalModelId()}`;
}

// Keep the remote namespace accessible so Phase-5 reembed can wire it in without
// touching imports. Tree-shaken from production bundles today.
export { remote };
