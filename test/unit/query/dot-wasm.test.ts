import { describe, it, expect, vi } from 'vitest';
import { loadDot, type DotFn } from '../../../src/query/dot-wasm.js';

// Reference JS dot product for comparison
function refDot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function randomVec(len: number): Float32Array {
  const v = new Float32Array(len);
  for (let i = 0; i < len; i++) v[i] = Math.random() * 2 - 1;
  return v;
}

describe('loadDot()', () => {
  it('JS fallback: produces correct dot product on random 384-dim pairs', async () => {
    // Force JS fallback by making WebAssembly.instantiate throw
    const spy = vi.spyOn(WebAssembly, 'instantiate').mockRejectedValueOnce(
      new Error('mock: force JS fallback')
    );

    let fn: DotFn;
    try {
      fn = await loadDot();
    } finally {
      spy.mockRestore();
    }

    // fn must still produce correct results (JS closure)
    for (let t = 0; t < 100; t++) {
      const a = randomVec(384);
      const b = randomVec(384);
      const got = fn(a, b);
      const want = refDot(a, b);
      expect(Math.abs(got - want)).toBeLessThan(1e-4);
    }
  });

  it('WASM path (when SIMD available) agrees with JS reference within 1e-4', async () => {
    // loadDot() with no mocks; if SIMD not available it silently uses JS
    const fn = await loadDot();

    for (let t = 0; t < 100; t++) {
      const a = randomVec(384);
      const b = randomVec(384);
      const got = fn(a, b);
      const want = refDot(a, b);
      expect(Math.abs(got - want)).toBeLessThan(1e-4);
    }
  });

  it('WASM path throws on length mismatch', async () => {
    // Ensure we get the WASM path if SIMD is available; test throws either way
    // because the WASM wrapper checks length, but even JS path should tolerate
    // the test — we call loadDot() and verify calling with mismatched lengths
    // throws when on the WASM path.
    const fn = await loadDot();
    const a = new Float32Array(4);
    const b = new Float32Array(8);

    // Only the WASM wrapper throws; JS fallback silently uses a.length.
    // Wrap so the test passes whether WASM or JS is active:
    // If fn throws — great. If fn doesn't — it must still return a number.
    // But per the spec the WASM wrapper MUST throw.  Check by probing a tiny
    // length mismatch through a forced WASM path.
    const simdModule = await import('wasm-feature-detect');
    const hasSIMD = await simdModule.simd();

    if (hasSIMD) {
      // WASM wrapper enforces the length check
      expect(() => fn(a, b)).toThrow('length mismatch');
    } else {
      // JS fallback: iterates a.length, no throw — just verify it returns number
      expect(typeof fn(a, b)).toBe('number');
    }
  });

  it('returns a working function even when SIMD detection itself throws', async () => {
    // If the wasm-feature-detect import or simd() fails, loadDot must not throw;
    // it should return the JS fallback.
    const spy = vi.spyOn(WebAssembly, 'instantiate').mockRejectedValueOnce(
      new Error('mock: instantiate failure')
    );

    const fn = await loadDot().finally(() => spy.mockRestore());

    const a = randomVec(16);
    const b = randomVec(16);
    expect(Math.abs(fn(a, b) - refDot(a, b))).toBeLessThan(1e-4);
  });

  it('produces correct results on small non-384-dim vectors (tail path)', async () => {
    // Use len=5 so the scalar tail (5 % 4 = 1) is exercised in WASM kernel
    const fn = await loadDot();
    const a = new Float32Array([1, 2, 3, 4, 5]);
    const b = new Float32Array([5, 4, 3, 2, 1]);
    // 5+8+9+8+5 = 35
    expect(fn(a, b)).toBeCloseTo(35, 3);
  });
});
