import type { ModuleId } from '@lcs/contracts';
import { describe, expect, it } from 'vitest';

import { buildOpenApiDocument } from './document.js';

function build(enabled: readonly ModuleId[]) {
  return buildOpenApiDocument({
    release: 'test',
    session: {
      secret: 's'.repeat(32),
      idleTimeoutMs: 1,
      absoluteTimeoutMs: 1,
      cookieName: 'lcs_session',
      cookieSecure: false,
    },
    modules: { enabled },
  });
}

const paths = (document: Record<string, unknown>) => Object.keys(document.paths as object);

describe('buildOpenApiDocument', () => {
  const document = build(['identity', 'master-data']);

  it('documents the Phase 2 and Phase 3 endpoints', () => {
    expect(paths(document)).toEqual(
      expect.arrayContaining([
        '/auth/change-password',
        '/auth/login',
        '/auth/logout',
        '/auth/me',
        '/health/live',
        '/health/ready',
        '/departments',
        '/departments/{id}/permissions',
        '/department-permissions',
        '/permissions/{code}/departments',
        '/users',
        '/users/linkable-employees',
        '/users/{id}/reset-password',
        '/audit-events',
        '/audit-events/usernames',
        '/company',
        '/company/bank-accounts/{id}/archive',
        '/customers',
        '/customers/{id}/restore',
        '/employees/{id}',
        '/agents',
        '/expense-types/{id}/archive',
        '/exchange-rates',
        '/exchange-rates/current',
      ]),
    );
  });

  it('documents the Phase 4 order endpoints when the orders module is on', () => {
    const withOrders = paths(build(['identity', 'master-data', 'orders']));
    expect(withOrders).toEqual(
      expect.arrayContaining([
        '/orders',
        '/orders/{id}',
        '/orders/number-availability',
        '/orders/charge-preview',
        '/orders/customer-options',
        '/orders/agent-options',
      ]),
    );
    expect(paths(document).some((path) => path.startsWith('/orders'))).toBe(false);
  });

  it('documents the Phase 5 operation endpoints, with multipart uploads, when switched on', () => {
    const withOperations = build(['identity', 'master-data', 'orders', 'operations']);
    expect(paths(withOperations)).toEqual(
      expect.arrayContaining([
        '/operations',
        '/operations/{id}',
        '/operations/{id}/documents',
        '/operations/{id}/corrections',
        '/operations/{id}/documents/{documentId}/content',
        '/operations/order-options',
        '/operations/conversion',
      ]),
    );
    const serialized = JSON.stringify(withOperations);
    expect(serialized).toContain('multipart/form-data');
    expect(serialized).toContain('Idempotency-Key');
    expect(serialized).toContain('Requires `operations.correct`.');
    expect(paths(document).some((path) => path.startsWith('/operations'))).toBe(false);
  });

  it('leaves out the paths of a module that is switched off', () => {
    const identityOnly = paths(build(['identity']));
    expect(identityOnly).toContain('/users');
    expect(identityOnly.some((path) => path.startsWith('/customers'))).toBe(false);
  });

  it('derives request schemas from the shared contracts and states the permission', () => {
    const serialized = JSON.stringify(document);
    expect(serialized).toContain('"additionalProperties":false');
    expect(serialized).toContain('"minLength":12');
    expect(serialized).toContain('Requires `customers.manage`.');
    expect(serialized).not.toContain('$schema');
  });

  it('documents the Phase 7 finance endpoints only when the finance module is on', () => {
    const without = paths(build(['identity', 'master-data', 'orders', 'operations']));
    expect(without).not.toContain('/finance/ledger');
    const withFinance = paths(
      build(['identity', 'master-data', 'orders', 'operations', 'finance']),
    );
    expect(withFinance).toEqual(
      expect.arrayContaining([
        '/finance/ledger',
        '/finance/ledger/{id}/reversal',
        '/finance/deposits',
        '/finance/expenses',
        '/finance/accounts/{accountType}/{id}',
        '/invoices',
        '/invoices/{id}/payments',
        '/invoices/{id}/cancellation',
        '/invoices/{id}/pdf',
      ]),
    );
  });

  it('documents the Phase 8 report and dashboard endpoints only when the reports module is on', () => {
    expect(paths(build(['identity', 'finance']))).not.toContain('/reports/exports');
    expect(paths(build(['identity', 'reports']))).toEqual(
      expect.arrayContaining([
        '/reports/overview',
        '/reports/order-dashboard',
        '/reports/customer-transactions',
        '/reports/employee-transactions',
        '/reports/operation-expenses',
        '/reports/expenses-by-order',
        '/reports/customer-operation/{id}',
        '/reports/print',
        '/reports/exports',
        '/reports/exports/{id}/retry',
        '/reports/exports/{id}/content',
        '/dashboards/operations',
        '/dashboards/finance',
        '/dashboards/admin',
      ]),
    );
  });
});
