import { describe, it, expect } from 'vitest';
import { encodeFp16, decodeFp16, vectors } from '../../../src/storage/vectors.js';

describe('fp16 codec', () => {
  it('round-trips within fp16 tolerance', () => {
    const src = new Float32Array([0, 1, -1, 0.5, -0.25, 1e-3, 1000]);
    const back = decodeFp16(encodeFp16(src));
    expect(back.length).toBe(src.length);
    for (let i = 0; i < src.length; i++) {
      expect(Math.abs(back[i] - src[i])).toBeLessThan(Math.max(1e-3, Math.abs(src[i]) * 1e-2));
    }
  });
});

describe('vectors.getOrPut', () => {
  it('writes on first call, reuses on second', async () => {
    const vec = new Float32Array([0.1, 0.2, 0.3]);
    const first = await vectors.getOrPut('h1', vec, 0.37, 'test-model');
    const second = await vectors.getOrPut('h1', vec, 0.37, 'test-model');
    expect(first.hash).toBe('h1');
    expect(second.hash).toBe('h1');
    expect(second.reused).toBe(true);
    const row = await vectors.get('h1');
    expect(row?.modelId).toBe('test-model');
  });
});
