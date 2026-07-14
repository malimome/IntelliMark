import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'test/e2e/chromium',
  retries: 1,
  timeout: 60_000,
  projects: [
    {
      name: 'chromium',
      use: {},
    },
  ],
  reporter: [['list'], ['html', { open: 'never' }]],
});
