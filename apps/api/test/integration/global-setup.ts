import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

import { syncReferenceData } from '../../src/database/reference-data.js';
import { createPrismaClient } from '../../src/lib/prisma.js';
import { AuditService } from '../../src/modules/audit/index.js';

/**
 * Prepares the integration-test database once per run:
 *  1. applies all migrations as the migration owner role;
 *  2. empties every table except the append-only audit trail;
 *  3. synchronises reference data (permissions, seeded departments, system
 *     expense types).
 *
 * As a safeguard the database name must end in `_test`, so a misconfigured
 * environment can never truncate a development or production database.
 */
export default async function setup(): Promise<void> {
  if (existsSync('.env.test')) process.loadEnvFile('.env.test');
  const appUrl = requireEnv('DATABASE_URL');
  const ownerUrl = requireEnv('DATABASE_MIGRATION_URL');
  for (const url of [appUrl, ownerUrl]) {
    const database = new URL(url).pathname.replace(/^\//, '');
    if (!database.endsWith('_test')) {
      throw new Error(`Refusing to prepare "${database}": test database names must end in _test`);
    }
  }

  execFileSync('prisma', ['migrate', 'deploy'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, DATABASE_URL: ownerUrl },
  });

  const owner = createPrismaClient({ url: ownerUrl, poolMax: 2 });
  try {
    // Exchange-rate history refuses TRUNCATE (append-only trigger). Only here,
    // on a *_test database and as the owner, the trigger is switched off for
    // the duration of one transaction. RESTART IDENTITY resets record codes.
    await owner.$transaction([
      owner.$executeRawUnsafe(
        'ALTER TABLE "exchange_rates" DISABLE TRIGGER "exchange_rates_prevent_truncate"',
      ),
      owner.$executeRawUnsafe(
        `TRUNCATE TABLE ${TRUNCATED_TABLES.map((table) => `"${table}"`).join(', ')} RESTART IDENTITY`,
      ),
      owner.$executeRawUnsafe(
        'ALTER TABLE "exchange_rates" ENABLE TRIGGER "exchange_rates_prevent_truncate"',
      ),
    ]);
  } finally {
    await owner.$disconnect();
  }

  const app = createPrismaClient({ url: appUrl, poolMax: 2 });
  try {
    await syncReferenceData(app, new AuditService(app));
  } finally {
    await app.$disconnect();
  }
}

/** Every table except the append-only audit trail and Prisma's migration history. */
const TRUNCATED_TABLES = [
  'exchange_rates',
  'expense_types',
  'agents',
  'customers',
  'company_bank_accounts',
  'company_profile',
  'sessions',
  'login_throttles',
  'department_permissions',
  'users',
  'employees',
  'departments',
  'permissions',
] as const;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set for integration tests (see .env.test.example)`);
  return value;
}
