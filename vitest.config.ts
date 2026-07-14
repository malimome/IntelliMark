import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    // Ensure the E2E branch is fully dead-coded in the test bundle as in prod.
    __E2E__: 'false',
  },
  test: {
    environment: 'node',
    include: ['test/unit/**/*.test.ts', 'test/integration/**/*.test.ts', 'test/eval/**/*.test.ts'],
    // *.eval.ts benchmark harnesses are excluded from default runs; use `pnpm test:eval` instead.
    exclude: ['test/eval/**/*.eval.ts'],
    setupFiles: ['test/setup.ts'],
    coverage: { provider: 'v8', reporter: ['text', 'html'] }
  }
});
