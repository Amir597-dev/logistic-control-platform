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
 *     expense types, initial order charge rates).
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
    // Rate histories, order, operation and waybill records refuse TRUNCATE. Only here, on a
    // *_test database and as the owner, the triggers are switched off for the
    // duration of one transaction. RESTART IDENTITY resets record codes.
    await owner.$transaction([
      ...APPEND_ONLY_TRUNCATE_TRIGGERS.map(([table, trigger]) =>
        owner.$executeRawUnsafe(`ALTER TABLE "${table}" DISABLE TRIGGER "${trigger}"`),
      ),
      owner.$executeRawUnsafe(
        `TRUNCATE TABLE ${TRUNCATED_TABLES.map((table) => `"${table}"`).join(', ')} RESTART IDENTITY`,
      ),
      ...APPEND_ONLY_TRUNCATE_TRIGGERS.map(([table, trigger]) =>
        owner.$executeRawUnsafe(`ALTER TABLE "${table}" ENABLE TRIGGER "${trigger}"`),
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

/** Tables that refuse TRUNCATE (rate histories, order and finance records) and the trigger on each. */
const APPEND_ONLY_TRUNCATE_TRIGGERS = [
  ['exchange_rates', 'exchange_rates_prevent_truncate'],
  ['order_charge_rates', 'order_charge_rates_prevent_truncate'],
  ['orders', 'orders_prevent_truncate'],
  ['order_containers', 'order_containers_prevent_truncate'],
  ['order_charges', 'order_charges_prevent_truncate'],
  ['order_status_changes', 'order_status_changes_prevent_truncate'],
  ['operation_file_counters', 'operation_file_counters_prevent_truncate'],
  ['operations', 'operations_prevent_truncate'],
  ['operation_versions', 'operation_versions_prevent_truncate'],
  ['operation_documents', 'operation_documents_prevent_truncate'],
  ['waybill_counters', 'waybill_counters_prevent_truncate'],
  ['waybills', 'waybills_prevent_truncate'],
  ['waybill_revisions', 'waybill_revisions_prevent_truncate'],
  ['waybill_lines', 'waybill_lines_prevent_truncate'],
  ['waybill_outputs', 'waybill_outputs_prevent_truncate'],
  ['finance_counters', 'finance_counters_prevent_truncate'],
  ['ledger_transactions', 'ledger_transactions_prevent_truncate'],
  ['ledger_documents', 'ledger_documents_prevent_truncate'],
  ['invoices', 'invoices_prevent_truncate'],
  ['invoice_lines', 'invoice_lines_prevent_truncate'],
  ['invoice_payments', 'invoice_payments_prevent_truncate'],
  ['report_exports', 'report_exports_prevent_truncate'],
] as const;

/** Every table except the append-only audit trail and Prisma's migration history. */
const TRUNCATED_TABLES = [
  'report_exports',
  'idempotency_keys',
  'invoice_payments',
  'invoice_lines',
  'invoices',
  'ledger_documents',
  'ledger_transactions',
  'finance_counters',
  'waybill_outputs',
  'waybill_lines',
  'waybill_revisions',
  'waybills',
  'waybill_counters',
  'operation_documents',
  'operation_versions',
  'operations',
  'operation_file_counters',
  'order_status_changes',
  'order_charges',
  'order_containers',
  'orders',
  'order_charge_rates',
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
