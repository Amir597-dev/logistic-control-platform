import { defineConfig } from 'vitest/config';

/** Unit tests: pure business rules and adapters, no database. */
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/server.ts', 'src/database/cli.ts', 'src/types/**'],
    },
  },
});
