import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

import { defineConfig, devices } from '@playwright/test';

/**
 * Browser journeys, accessibility and responsive checks (spec 11 and 12.1,
 * ADR 0011). Playwright starts its own stack so a developer's `pnpm dev`
 * (ports 3000 / 4000, development database) is never touched:
 *   - the API on E2E_API_PORT (4100) against the `_test` database of
 *     apps/api/.env.test, which global-setup resets and seeds;
 *   - a production build of the web app on E2E_WEB_PORT (3100), forwarding
 *     /api/* to that API as the reverse proxy does in production.
 * Set E2E_BASE_URL to run against an already running stack (staging smoke)
 * instead; global-setup then needs E2E_SEED_FILE with the accounts to use.
 */
const root = path.resolve(import.meta.dirname, '../..');
const apiDir = path.join(root, 'apps/api');
const webDir = path.join(root, 'apps/web');
const apiPort = Number(process.env.E2E_API_PORT ?? 4100);
const webPort = Number(process.env.E2E_WEB_PORT ?? 3100);
const external = process.env.E2E_BASE_URL;
const baseURL = external ?? `http://localhost:${String(webPort)}`;

const testEnvFile = path.join(apiDir, '.env.test');
const testEnv = existsSync(testEnvFile) ? parseEnv(readFileSync(testEnvFile, 'utf8')) : {};

/** Environment of the API under test: the `_test` database, every module, local storage. */
const apiEnv: Record<string, string> = {
  ...(process.env as Record<string, string>),
  ...(testEnv as Record<string, string>),
  NODE_ENV: 'production',
  APP_ENV: 'test',
  LOG_LEVEL: 'warn',
  HOST: '127.0.0.1',
  PORT: String(apiPort),
  WEB_ORIGINS: baseURL,
  COOKIE_SECURE: 'false',
  SESSION_SECRET: 'e2e-session-secret-0123456789abcdefghij',
  CSRF_SECRET: 'e2e-csrf-secret-0123456789abcdefghijklm',
  ENABLED_MODULES: 'identity,master-data,orders,operations,waybills,finance,reports',
  STORAGE_PROVIDER: 'local',
  STORAGE_LOCAL_ROOT: path.join(import.meta.dirname, '.storage'),
  RATE_LIMIT_MAX_REQUESTS: '100000',
  LOGIN_RATE_LIMIT_MAX_REQUESTS: '100000',
  LOGIN_IP_FAILURE_THRESHOLD: '100000',
  REPORT_RATE_LIMIT_MAX_REQUESTS: '100000',
  UPLOAD_RATE_LIMIT_MAX_REQUESTS: '100000',
};

const edgeInstalled =
  process.platform === 'win32'
    ? existsSync('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')
    : existsSync('/opt/microsoft/msedge/msedge');

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  outputDir: './test-results',
  // Journeys share one database: files run one after another, tests inside a file in order.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL,
    locale: 'en-GB',
    timezoneId: 'Africa/Addis_Ababa',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    ...(edgeInstalled
      ? [{ name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge' } }]
      : []),
    // Spec 11 "Responsive layouts": usable from a 360 px phone width.
    {
      name: 'mobile',
      use: { ...devices['Pixel 7'], viewport: { width: 360, height: 780 } },
      grep: /@mobile/,
    },
  ],
  webServer: external
    ? undefined
    : [
        {
          command: 'pnpm exec tsx src/server.ts',
          cwd: apiDir,
          env: apiEnv,
          url: `http://127.0.0.1:${String(apiPort)}/api/v1/health/live`,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
          stdout: 'ignore',
          stderr: 'pipe',
        },
        {
          command: `pnpm exec next build && pnpm exec next start --port ${String(webPort)}`,
          cwd: webDir,
          env: {
            ...(process.env as Record<string, string>),
            NODE_ENV: 'production',
            API_PROXY_URL: `http://127.0.0.1:${String(apiPort)}`,
            API_INTERNAL_URL: `http://127.0.0.1:${String(apiPort)}`,
            NEXT_TELEMETRY_DISABLED: '1',
          },
          url: `http://localhost:${String(webPort)}/login`,
          reuseExistingServer: !process.env.CI,
          timeout: 600_000,
          stdout: 'ignore',
          stderr: 'pipe',
        },
      ],
});
