/**
 * Sanity tests for the pseudo-embedder.
 * Verifies determinism, unit norm, and token-based similarity ordering.
 */

import { describe, it, expect } from 'vitest';
import { pseudoEmbed } from './pseudo-embed.js';

function cosineSim(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

describe('pseudoEmbed', () => {
  it('same text → identical vector (determinism)', () => {
    const a = pseudoEmbed('javascript performance tips');
    const b = pseudoEmbed('javascript performance tips');
    for (let i = 0; i < a.length; i++) {
      expect(a[i]).toBe(b[i]);
    }
  });

  it('output has 384 dimensions', () => {
    expect(pseudoEmbed('rust ownership explained').length).toBe(384);
  });

  it('L2 norm ≈ 1 for any text', () => {
    const texts = [
      'javascript performance',
      'python asyncio guide',
      'single',
      '',
    ];
    for (const t of texts) {
      const v = pseudoEmbed(t);
      let norm = 0;
      for (const x of v) norm += x * x;
      expect(Math.sqrt(norm)).toBeCloseTo(1.0, 5);
    }
  });

  it('token-overlapping texts have higher similarity than unrelated texts', () => {
    // "javascript performance" vs "javascript performance tips" share 2 of 3 tokens
    const query = pseudoEmbed('javascript performance');
    const related = pseudoEmbed('javascript performance tips');
    const unrelated = pseudoEmbed('weather san francisco today');

    const simRelated = cosineSim(query, related);
    const simUnrelated = cosineSim(query, unrelated);

    expect(simRelated).toBeGreaterThan(simUnrelated);
    expect(simRelated).toBeGreaterThan(0.7);
  });

  it('distinct texts produce different vectors', () => {
    const a = pseudoEmbed('rust ownership');
    const b = pseudoEmbed('python asyncio');
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
    expect(diff).toBeGreaterThan(0.1);
  });
});
