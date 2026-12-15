import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { PERMISSION_CODES, type PermissionCode } from '@lcs/contracts';

import { createContainer } from '../../src/container.js';
import { createLogger } from '../../src/lib/logger.js';
import resetDatabase from '../integration/global-setup.js';
import { testConfig } from '../integration/helpers.js';

/**
 * Prepares the browser-test database (Phase 9, ADR 0011): resets the `_test`
 * database exactly as the integration tests do, then creates three accounts
 * with fresh random passwords: an administrator (every permission), an
 * operations clerk and a finance clerk with the grants of the journeys. The
 * accounts are written to the file named by E2E_SEED_FILE (git-ignored);
 * everything else is created by Playwright through the public API.
 *
 * Run by apps/e2e/global-setup.ts: E2E_SEED_FILE=<file> tsx test/e2e/seed.ts
 */
const OPERATIONS: readonly PermissionCode[] = [
  'customers.view',
  'customers.manage',
  'agents.view',
  'agents.manage',
  'employees.view',
  'expense-types.view',
  'exchange-rates.view',
  'charge-rates.view',
  'orders.view',
  'orders.manage',
  'operations.view',
  'operations.manage',
  'operations.correct',
  'waybills.view',
  'waybills.manage',
  'waybills.correct',
  'reports.order-dashboard',
  'reports.operation-expenses',
  'dashboard.operations',
];

const FINANCE: readonly PermissionCode[] = [
  'customers.view',
  'employees.view',
  'orders.view',
  'operations.view',
  'exchange-rates.view',
  'exchange-rates.manage',
  'expense-types.view',
  'finance.view',
  'finance.post',
  'finance.reverse',
  'invoices.view',
  'invoices.manage',
  'invoices.pay',
  'reports.customer-transactions',
  'reports.employee-transactions',
  'reports.expenses-by-order',
  'reports.customer-operation',
  'dashboard.finance',
];

async function main(): Promise<void> {
  const output = process.env.E2E_SEED_FILE;
  if (!output) throw new Error('Set E2E_SEED_FILE to the path of the accounts file to write');

  await resetDatabase();
  const container = createContainer(
    testConfig({ ENABLED_MODULES: 'identity' }),
    createLogger(testConfig({ ENABLED_MODULES: 'identity' })),
  );
  try {
    const accounts: Record<string, { username: string; password: string; displayName: string }> =
      {};
    for (const [key, name, permissions] of [
      ['admin', 'E2E Administration', PERMISSION_CODES],
      ['operations', 'E2E Operations', OPERATIONS],
      ['finance', 'E2E Finance', FINANCE],
    ] as const) {
      const code = `E2E_${key.toUpperCase()}`;
      const department = await container.prisma.department.create({
        data: {
          code,
          name,
          permissions: { create: permissions.map((permissionCode) => ({ permissionCode })) },
        },
      });
      const username = `e2e-${key}`;
      const password = `Sora ${randomBytes(12).toString('base64url')} 7`;
      const displayName = `${key.charAt(0).toUpperCase()}${key.slice(1)} Tester`;
      await container.prisma.user.create({
        data: {
          id: randomUUID(),
          username,
          usernameNormalized: username,
          displayName,
          passwordHash: await container.hasher.hash(password),
          departmentId: department.id,
          mustChangePassword: false,
          status: 'ACTIVE',
        },
      });
      accounts[key] = { username, password, displayName };
    }
    mkdirSync(path.dirname(output), { recursive: true });
    writeFileSync(output, JSON.stringify({ accounts }, null, 2), { mode: 0o600 });
  } finally {
    await container.dispose();
  }
}

await main();
