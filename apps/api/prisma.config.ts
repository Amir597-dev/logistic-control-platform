import { existsSync } from 'node:fs';

import { defineConfig } from 'prisma/config';

/**
 * Prisma CLI configuration (Prisma 7). Used by `prisma generate`,
 * `prisma migrate *` and `prisma db *`; the running API does not read it.
 *
 * Prisma 7 no longer loads `.env` itself. For local development the file is
 * loaded here; variables already set in the environment (CI, containers, the
 * scripts/with-migration-url.mjs wrapper) take precedence.
 *
 * DATABASE_URL is only needed by commands that talk to the database.
 * `prisma generate` runs without it (for example during the Docker build).
 */
if (existsSync('.env')) process.loadEnvFile('.env');

const databaseUrl = process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  ...(databaseUrl ? { datasource: { url: databaseUrl } } : {}),
});
