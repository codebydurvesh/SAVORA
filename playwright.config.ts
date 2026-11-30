import { defineConfig, devices } from '@playwright/test';

/**
 * SAVORA end-to-end suite (real browser, real Next server, real MongoDB).
 *
 *   npm run build && npm run test:e2e              (reuses a server already listening on :3000, else starts `npm run start`)
 *   E2E_AI=1 npm run test:e2e                      (also runs the @ai specs that call Groq)
 *   npx playwright show-report                     (open the HTML report in playwright-report/)
 *
 * Port 3000 matters: CSRF / Origin checks expect NEXT_PUBLIC_APP_URL=http://localhost:3000.
 * All requests share the 127.0.0.1 rate-limit buckets, so global-setup logs in ONCE per role and every spec reuses
 * the saved storageState (tests/e2e/.auth/*.json, git-ignored). One worker keeps the shared demo account deterministic.
 */
const PORT = Number(process.env.E2E_PORT ?? 3000);
const BASE_URL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;
const withAi = process.env.E2E_AI === '1';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: /.*\.spec\.ts$/,
  // @ai specs call Groq (rate limited, non deterministic): opt in with E2E_AI=1
  grepInvert: withAi ? undefined : /@ai/,
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: withAi ? 120_000 : 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  outputDir: 'test-results',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 12_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: /mobile\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'mobile',
      testMatch: /mobile\.spec\.ts$/,
      // 375 px wide (iPhone SE/mini class). Chromium only, so no webkit download is needed.
      use: { ...devices['Desktop Chrome'], viewport: { width: 375, height: 740 }, isMobile: true, hasTouch: true },
    },
  ],
  webServer: {
    command: 'npm run start',
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: true,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
