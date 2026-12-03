import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

import { defineConfig } from 'vitest/config';

/**
 * API integration tests against a real PostgreSQL database (spec section 12.1).
 * Locally the connection settings come from apps/api/.env.test; in CI they are
 * provided by the workflow environment.
 */
const fileEnv = existsSync('.env.test') ? parseEnv(readFileSync('.env.test', 'utf8')) : {};

export default defineConfig({
  test: {
    include: ['test/integration/**/*.int.test.ts'],
    environment: 'node',
    env: { ...fileEnv, NODE_ENV: 'test', APP_ENV: 'test' },
    globalSetup: ['test/integration/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
