/**
 * Deterministic pseudo-embedder for eval harness.
 *
 * Maps text → 384-dim Float32Array via token-level FNV-1a hash sums so that
 * texts sharing word-tokens produce similar vectors. No model, no network.
 */

import type { EmbedRequest, EmbedResponse, WorkerLike } from '../../src/models/protocol.js';
import { setWorkerFactory, resetWorker } from '../../src/models/local.js';

const DIMS = 384;

/** FNV-1a 32-bit hash of a string with an optional seed. */
function fnv1a32(str: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (Math.imul(h, 16777619) >>> 0);
  }
  return h;
}

function l2normalize(v: Float32Array): Float32Array {
  let norm = 0;
  for (let i = 0; i < v.length; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm);
  if (norm > 1e-9) {
    for (let i = 0; i < v.length; i++) v[i] /= norm;
  }
  return v;
}

/**
 * Produces a stable, L2-normalised 384-dim vector for `text`.
 * Splits text into lowercase tokens; sums per-token vectors; normalises.
 * Texts with overlapping tokens produce high cosine similarity.
 */
export function pseudoEmbed(text: string, dims = DIMS): Float32Array {
  const tokens = text.toLowerCase().trim().split(/[\s\-_/]+/).filter(t => t.length > 0);
  if (tokens.length === 0) {
    const v = new Float32Array(dims);
    for (let i = 0; i < dims; i++) v[i] = (fnv1a32(`__empty__:${i}`) / 0xffffffff) * 2 - 1;
    return l2normalize(v);
  }
  const sum = new Float32Array(dims);
  for (const tok of tokens) {
    for (let i = 0; i < dims; i++) {
      sum[i] += (fnv1a32(`${tok}:${i}`) / 0xffffffff) * 2 - 1;
    }
  }
  return l2normalize(sum);
}

/** WorkerLike that embeds synchronously via queueMicrotask dispatch. */
export class EvalWorker implements WorkerLike {
  private readonly listeners: Array<(ev: MessageEvent<EmbedResponse>) => void> = [];

  postMessage(msg: EmbedRequest): void {
    const vecs = msg.texts.map(t => pseudoEmbed(t));
    const data: EmbedResponse = { id: msg.id, ok: true, vectors: vecs };
    const ev = new MessageEvent<EmbedResponse>('message', { data });
    queueMicrotask(() => {
      for (const h of [...this.listeners]) h(ev);
    });
  }

  addEventListener(_type: 'message', h: (ev: MessageEvent<EmbedResponse>) => void): void {
    this.listeners.push(h);
  }

  removeEventListener(_type: 'message', h: (ev: MessageEvent<EmbedResponse>) => void): void {
    const idx = this.listeners.indexOf(h);
    if (idx >= 0) this.listeners.splice(idx, 1);
  }

  terminate(): void {
    this.listeners.length = 0;
  }
}

/** Registers EvalWorker as the embed worker factory. Call once before seeding. */
export function installPseudoEmbedder(): void {
  resetWorker();
  setWorkerFactory(() => new EvalWorker());
}
