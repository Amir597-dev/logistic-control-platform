import { describe, expect, it } from 'vitest';

import { permittedDashboards } from './dashboards.js';
import { PERMISSION_CATALOGUE } from './permissions.js';
import {
  classifyOrderStatus,
  CreateReportExportRequestSchema,
  CustomerTransactionsQuerySchema,
  EmployeeTransactionsQuerySchema,
  permittedReportTypes,
  REPORT_PERMISSIONS,
  REPORT_TYPES,
  transactionGroupOf,
} from './reports.js';

describe('report permissions (ADR 0010: one code per report)', () => {
  it('gives every report its own code in the reports module', () => {
    const codes = REPORT_TYPES.map((type) => REPORT_PERMISSIONS[type]);
    expect(new Set(codes).size).toBe(REPORT_TYPES.length);
    for (const code of codes) expect(PERMISSION_CATALOGUE[code].module).toBe('reports');
  });

  it('lists only the reports and dashboards a set of permissions opens', () => {
    expect(permittedReportTypes(['reports.order-dashboard', 'orders.view'])).toEqual([
      'ORDER_DASHBOARD',
    ]);
    expect(permittedDashboards(['dashboard.admin', 'dashboard.finance'])).toEqual([
      'finance',
      'admin',
    ]);
  });
});

describe('order classification (REP 02)', () => {
  it('treats every status but Completed as incomplete', () => {
    expect(classifyOrderStatus('PENDING')).toBe('INCOMPLETE');
    expect(classifyOrderStatus('PARTIALLY_SHIPPED')).toBe('INCOMPLETE');
    expect(classifyOrderStatus('COMPLETED')).toBe('COMPLETED');
  });
});

describe('transaction report groups', () => {
  it('groups entries as the client report does and reversals with their originals', () => {
    expect(transactionGroupOf({ kind: 'DEPOSIT', expenseScope: null })).toBe('DEPOSITS');
    expect(transactionGroupOf({ kind: 'INVOICE_PAYMENT', expenseScope: null })).toBe(
      'INVOICE_PAYMENTS',
    );
    for (const kind of ['ORDER_CHARGE', 'OPERATION_EXPENSE', 'OPERATION_ADJUSTMENT'] as const) {
      expect(transactionGroupOf({ kind, expenseScope: null })).toBe('ORDER_RELATED');
    }
    expect(transactionGroupOf({ kind: 'EXPENSE', expenseScope: 'ORDER' })).toBe('ORDER_RELATED');
    expect(transactionGroupOf({ kind: 'EXPENSE', expenseScope: 'OTHER' })).toBe('OTHER_EXPENSES');
    expect(
      transactionGroupOf({ kind: 'REVERSAL', expenseScope: null, reversedKind: 'DEPOSIT' }),
    ).toBe('DEPOSITS');
    expect(
      transactionGroupOf({ kind: 'REVERSAL', expenseScope: 'OTHER', reversedKind: 'EXPENSE' }),
    ).toBe('OTHER_EXPENSES');
  });
});

describe('report queries and export requests', () => {
  const customerId = '6f3c8d2e-0b1a-4c5d-9e8f-7a6b5c4d3e2f';

  it('accepts groups as a comma list in queries and as an array in exports', () => {
    const query = CustomerTransactionsQuerySchema.parse({
      customerId,
      group: 'DEPOSITS,OTHER_EXPENSES',
    });
    expect(query.group).toEqual(['DEPOSITS', 'OTHER_EXPENSES']);
    const request = CreateReportExportRequestSchema.parse({
      reportType: 'CUSTOMER_TRANSACTIONS',
      parameters: { customerId, group: ['DEPOSITS'] },
    });
    expect(request.parameters).toMatchObject({ group: ['DEPOSITS'] });
    // The stored (parsed) parameters parse again unchanged.
    expect(
      CreateReportExportRequestSchema.parse({
        reportType: request.reportType,
        parameters: request.parameters,
      }).parameters,
    ).toEqual(request.parameters);
  });

  it('refuses invoice payments for employees, reversed periods and unknown fields', () => {
    expect(
      EmployeeTransactionsQuerySchema.safeParse({
        employeeId: customerId,
        group: 'INVOICE_PAYMENTS',
      }).success,
    ).toBe(false);
    expect(
      CustomerTransactionsQuerySchema.safeParse({
        customerId,
        from: '2026-02-01',
        to: '2026-01-01',
      }).success,
    ).toBe(false);
    expect(
      CreateReportExportRequestSchema.safeParse({
        reportType: 'ORDER_DASHBOARD',
        parameters: { classification: 'COMPLETED' },
      }).success,
    ).toBe(false);
  });

  it('includes every section of the customer operation report unless told otherwise', () => {
    const request = CreateReportExportRequestSchema.parse({
      reportType: 'CUSTOMER_OPERATION',
      parameters: { orderId: customerId },
    });
    expect(request.parameters).toEqual({
      orderId: customerId,
      sections: { orderDetails: true, operationExpenses: true, attachmentReferences: true },
    });
  });
});
