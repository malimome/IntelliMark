/**
 * Vitest config for the eval suite (`pnpm test:eval`).
 *
 * Covers both the existing *.test.ts eval files and the *.eval.ts benchmark
 * harnesses. This config is intentionally separate from vitest.config.ts so
 * that eval fixtures never count toward the default `pnpm test` run.
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    __E2E__: 'false',
  },
  test: {
    environment: 'node',
    include: ['test/eval/**/*.test.ts', 'test/eval/**/*.eval.ts'],
    setupFiles: ['test/setup.ts'],
  },
});
