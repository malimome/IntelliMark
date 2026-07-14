/**
 * Build script: assembles the SIMD dot-product WAT source into a .wasm binary.
 *
 * Run once (or whenever the WAT changes):
 *   pnpm wasm:build
 *
 * Requires wabt (devDependency). The resulting .wasm is committed to the repo
 * at src/query/assets/dot-simd.wasm — CI does NOT rerun this script.
 *
 * WAT kernel overview:
 *   - memory export (min 1 page = 64 KiB)
 *   - dot(len: i32) → f32
 *       Vector A lives at byte offset 0, vector B at byte offset len*4.
 *       SIMD inner loop: f32x4.mul + f32x4.add accumulator, 4 lanes per step.
 *       Scalar tail for len % 4 != 0 (never fires for len=384 but correct).
 */

import { writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const WAT = `
(module
  (memory (export "memory") 1)

  (func (export "dot") (param $len i32) (result f32)
    (local $i i32)
    (local $acc v128)
    (local $offB i32)
    (local $tailStart i32)
    (local $s f32)

    ;; byte offset to start of vector B = len * 4
    (local.set $offB (i32.shl (local.get $len) (i32.const 2)))

    ;; acc = {0,0,0,0}
    (local.set $acc (v128.const f32x4 0 0 0 0))

    ;; tailStart = len & ~3  (last SIMD-aligned index)
    (local.set $tailStart (i32.and (local.get $len) (i32.const -4)))

    ;; SIMD loop: 4 f32 lanes per iteration
    (block $done
      (loop $body
        (br_if $done (i32.ge_s (local.get $i) (local.get $tailStart)))
        (local.set $acc
          (f32x4.add
            (local.get $acc)
            (f32x4.mul
              (v128.load (i32.shl (local.get $i) (i32.const 2)))
              (v128.load (i32.add (local.get $offB) (i32.shl (local.get $i) (i32.const 2)))))))
        (local.set $i (i32.add (local.get $i) (i32.const 4)))
        (br $body)))

    ;; horizontal add: sum 4 lanes into $s
    (local.set $s
      (f32.add
        (f32.add
          (f32x4.extract_lane 0 (local.get $acc))
          (f32x4.extract_lane 1 (local.get $acc)))
        (f32.add
          (f32x4.extract_lane 2 (local.get $acc))
          (f32x4.extract_lane 3 (local.get $acc)))))

    ;; scalar tail for len % 4 != 0
    (block $tailDone
      (loop $tail
        (br_if $tailDone (i32.ge_s (local.get $i) (local.get $len)))
        (local.set $s
          (f32.add
            (local.get $s)
            (f32.mul
              (f32.load (i32.shl (local.get $i) (i32.const 2)))
              (f32.load (i32.add (local.get $offB) (i32.shl (local.get $i) (i32.const 2)))))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $tail)))

    (local.get $s)))
`.trim();

// Dynamically import wabt so this script stays pure ESM and wabt loads lazily.
const wabt = (await import('wabt')).default;
const w = await wabt();

const module = w.parseWat('dot-simd.wat', WAT, {
  simd: true,
  exceptions: false,
  mutable_globals: true,
  sat_float_to_int: true,
  sign_extension: true,
  bulk_memory: false,
  reference_types: false,
  multi_value: true,
  tail_call: false,
  gc: false,
  memory64: false,
  extended_const: false,
  threads: false,
  relaxed_simd: false,
});

const { buffer } = module.toBinary({ log: false });
module.destroy();

const outPath = resolve(ROOT, 'src/query/assets/dot-simd.wasm');
await mkdir(resolve(ROOT, 'src/query/assets'), { recursive: true });
await writeFile(outPath, buffer);
console.log(`Wrote ${buffer.byteLength} bytes → ${outPath}`);
