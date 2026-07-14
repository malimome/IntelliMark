/**
 * WASM SIMD dot-product loader.
 *
 * loadDot() returns a WASM SIMD f32x4 implementation when:
 *   1. wasm-feature-detect reports SIMD support, AND
 *   2. fetch of the .wasm binary succeeds, AND
 *   3. WebAssembly.instantiate succeeds.
 *
 * On any failure the function silently falls back to a plain JS loop.
 *
 * The WASM kernel (src/query/assets/dot-simd.wasm) is pre-compiled from
 * scripts/build-dot-wasm.mjs and committed; rebuild with `pnpm wasm:build`.
 */

export type DotFn = (a: Float32Array, b: Float32Array) => number;

/** Naive JS dot product — always available as a fallback. */
function jsDot(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) throw new Error('length mismatch');
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/**
 * Builds a DotFn backed by the WASM SIMD kernel.
 *
 * Layout in WASM memory (1 page = 64 KiB):
 *   [0 … len*4)         → Float32Array A
 *   [len*4 … len*8)     → Float32Array B
 *
 * The exported `dot(len: i32) → f32` reads from those offsets.
 */
function buildWasmDot(instance: WebAssembly.Instance): DotFn {
  const memory = instance.exports['memory'] as WebAssembly.Memory;
  const dotFn = instance.exports['dot'] as (len: number) => number;

  return (a: Float32Array, b: Float32Array): number => {
    if (a.length !== b.length) throw new Error('length mismatch');
    const len = a.length;
    const needed = len * 2 * 4; // bytes for both vectors
    while (memory.buffer.byteLength < needed) memory.grow(1);
    const v = new Float32Array(memory.buffer);
    v.set(a, 0);
    v.set(b, len);
    return dotFn(len);
  };
}

/** Fetches the WASM bytes from a URL, with fs.readFile fallback for file:// (Node tests). */
async function loadBytes(url: URL): Promise<ArrayBuffer> {
  if (url.protocol === 'file:') {
    // Node.js fetch does not support file:// — use fs instead.
    const { readFile } = await import('node:fs/promises');
    const buf = await readFile(url);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  }
  const response = await fetch(url);
  return response.arrayBuffer();
}

/**
 * Returns a DotFn: WASM SIMD when supported, JS loop otherwise.
 *
 * Never throws — any failure silently yields the JS fallback.
 */
export async function loadDot(): Promise<DotFn> {
  try {
    const { simd } = await import('wasm-feature-detect');
    if (!(await simd())) return jsDot;

    const url = new URL('./assets/dot-simd.wasm', import.meta.url);
    const bytes = await loadBytes(url);
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return buildWasmDot(instance);
  } catch {
    return jsDot;
  }
}
