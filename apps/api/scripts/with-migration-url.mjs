// Runs a Prisma CLI command with DATABASE_URL replaced by
// DATABASE_MIGRATION_URL, so schema changes are applied by the migration
// owner role while the API itself connects as the least-privilege app role.
// Cross-platform (works in Windows shells) and loads apps/api/.env if present.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
if (!migrationUrl) {
  console.error('DATABASE_MIGRATION_URL is not set. See apps/api/.env.example.');
  process.exit(1);
}

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error('Usage: node scripts/with-migration-url.mjs <command> [...args]');
  process.exit(1);
}

const result = spawnSync(command, args, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, DATABASE_URL: migrationUrl },
});

process.exit(result.status ?? 1);
