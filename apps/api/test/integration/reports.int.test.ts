import { randomUUID } from 'node:crypto';

import type { PermissionCode } from '@lcs/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  type ApiClient,
  apiAs,
  createDepartmentWith,
  createTestContext,
  createUser,
  shipWholeOrder,
  type TestFile,
  type TestUser,
  WITH_FINANCE,
  WITH_REPORTS,
} from './helpers.js';

/**
 * Phase 8 reports and dashboards (ADR 0010). Every figure is checked against
 * the records this file posts itself: one customer with a container order
 * (charges, two operations, a correction, an order-related expense, an
 * invoice payment), a deposit, an expense reversed, and a completed bulk
 * order. Dates are in 2009 so no other test file's rates apply.
 */
const { app, container, clock } = createTestContext(WITH_REPORTS);

const RATE_DATE = '2009-01-01';
const PERIOD = { from: '2009-02-01', to: '2009-03-01' };

interface Envelope<T> {
  data: T;
  meta: { requestId: string; page?: number; pageSize?: number; total?: number };
}
interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
interface TransactionReportDto {
  filtered: boolean;
  openingBalanceUsd: string;
  closingBalanceUsd: string;
  reconciled: boolean;
  periodTotals: { group: string; totalUsd: string }[];
  groups: {
    group: string;
    count: number;
    totalUsd: string;
    orders: { order: { orderNumber: string }; count: number; totalUsd: string }[];
  }[];
  transactionCount: number;
  rows: {
    items: {
      number: string;
      group: string;
      signedUsd: string;
      description: string;
      reversed: boolean;
    }[];
    total: number;
  };
}
interface ExportDto {
  id: string;
  number: string;
  status: string;
  stage: string;
  progress: number;
  totalRows: number | null;
  failureMessage: string | null;
  reused?: boolean;
  fileName: string | null;
  dataSnapshotAt: string | null;
  requestedBy: { id: string };
}

let adminUser: TestUser;
let admin: ApiClient;
let customerId: string;
let agentId: string;
let employeeId: string;
let expenseTypeId: string;
let containerOrder: { id: string; orderNumber: string };
let bulkOrder: { id: string; orderNumber: string };

const pdf = (): TestFile => ({
  field: 'attachment',
  content: Buffer.from(`%PDF-1.7\n% ${randomUUID()}\n%%EOF\n`),
  fileName: 'expense-invoice.pdf',
});

function idOf(response: { body: unknown }): string {
  return (response.body as Envelope<{ id: string }>).data.id;
}

async function as(
  permissions: readonly PermissionCode[],
): Promise<{ user: TestUser; client: ApiClient }> {
  const user = await createUser(container, {
    departmentCode: await createDepartmentWith(container, permissions),
  });
  return { user, client: await apiAs(app, user) };
}

function query(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

async function customerReport(params: Record<string, string> = {}): Promise<TransactionReportDto> {
  const response = await admin
    .get(`/api/v1/reports/customer-transactions?${query({ customerId, ...PERIOD, ...params })}`)
    .expect(200);
  return (response.body as Envelope<TransactionReportDto>).data;
}

async function balance(accountType: 'CUSTOMER' | 'EMPLOYEE', id: string): Promise<string> {
  const response = await admin.get(`/api/v1/finance/accounts/${accountType}/${id}`).expect(200);
  return (response.body as Envelope<{ balanceUsd: string }>).data.balanceUsd;
}

beforeAll(async () => {
  adminUser = await createUser(container);
  admin = await apiAs(app, adminUser);
  const suffix = randomUUID().slice(0, 8);
  customerId = idOf(
    await admin
      .post('/api/v1/customers', {
        customerName: 'Hana Bekele',
        companyName: `Report Imports ${suffix}`,
        registrationDate: '2009-01-01',
      })
      .expect(201),
  );
  agentId = idOf(
    await admin.post('/api/v1/agents', { name: `Report Agent ${suffix}` }).expect(201),
  );
  const department = await container.prisma.department.findFirstOrThrow({
    where: { code: 'OPERATION' },
  });
  employeeId = idOf(
    await admin
      .post('/api/v1/employees', {
        fullName: 'Dawit Mekonnen',
        hiredDate: '2008-01-01',
        departmentId: department.id,
      })
      .expect(201),
  );
  expenseTypeId = idOf(
    await admin.post('/api/v1/expense-types', { name: `Port Clearance ${suffix}` }).expect(201),
  );
  for (const [currency, unitsPerUsd] of [
    ['ETB', '150'],
    ['DJF', '177'],
  ] as const) {
    await admin
      .post('/api/v1/exchange-rates', { currency, unitsPerUsd, effectiveDate: RATE_DATE })
      .expect(201);
  }

  // Container order: File Cost 30 + 2 x 250 = USD 530 debited on the order date.
  containerOrder = (
    (
      await admin
        .post('/api/v1/orders', {
          orderNumber: `BL-RPT-${suffix.toUpperCase()}`,
          orderDate: '2009-02-01',
          customerId,
          agentId,
          goodsDescription: 'Fertilizer',
          category: 'IMPORT',
          shipmentType: 'CONTAINER',
          containerPlan: { planned20ft: 2, planned40ft: 0 },
          containers: [],
        })
        .expect(201)
    ).body as Envelope<{ id: string; orderNumber: string }>
  ).data;

  const postOperation = async (date: string, amountDjf: string) =>
    idOf(
      await admin
        .multipart('/api/v1/operations', {
          fields: {
            operation: JSON.stringify({
              orderId: containerOrder.id,
              operationType: 'FREE_ZONE_SHIPMENT',
              operationDate: date,
              expenseTypeId,
              paidByEmployeeId: employeeId,
              supplierReference: 'SUP-1001',
              quantity: '1',
              unitCostDjf: amountDjf,
            }),
          },
          files: [{ field: 'invoiceAttachment', content: pdf().content }],
        })
        .expect(201),
    );
  await postOperation('2009-02-05', '17700'); // USD 100
  const second = await postOperation('2009-02-06', '8850'); // USD 50
  // Corrected to USD 100: an adjustment of USD 50 dated today (outside February 2009).
  await admin
    .multipart(`/api/v1/operations/${second}/corrections`, {
      fields: {
        correction: JSON.stringify({
          version: 1,
          reason: 'Wrong amount',
          supplierReference: 'SUP-1001',
          quantity: '1',
          unitCostDjf: '17700',
        }),
      },
    })
    .expect(200);

  const ledgerPost = (
    path: string,
    field: string,
    body: Record<string, unknown>,
    files: TestFile[] = [],
  ) =>
    admin.multipart(`/api/v1/finance/${path}`, {
      fields: { [field]: JSON.stringify(body) },
      files,
    });
  // Customer deposit ETB 30,000 at 150 = USD 200.
  await ledgerPost('deposits', 'deposit', {
    accountType: 'CUSTOMER',
    accountId: customerId,
    transactionDate: '2009-02-03',
    paymentMethod: 'BANK',
    currency: 'ETB',
    amount: '30000',
    bankReference: 'TRX-2009',
    remarks: 'Advance for clearing',
  }).expect(201);
  // Order-related customer expense USD 40.
  await ledgerPost(
    'expenses',
    'expense',
    {
      accountType: 'CUSTOMER',
      accountId: customerId,
      transactionDate: '2009-02-07',
      paymentMethod: 'CASH',
      currency: 'USD',
      amount: '40',
      expenseScope: 'ORDER',
      orderId: containerOrder.id,
      expenseTypeId,
      reason: 'Inspection handling',
    },
    [pdf()],
  ).expect(201);
  // Other customer expense USD 25, reversed the next day: nets to zero.
  const other = (
    (
      await ledgerPost(
        'expenses',
        'expense',
        {
          accountType: 'CUSTOMER',
          accountId: customerId,
          transactionDate: '2009-02-08',
          paymentMethod: 'CASH',
          currency: 'USD',
          amount: '25',
          expenseScope: 'OTHER',
          expenseTypeId,
          reason: 'Office handling',
        },
        [pdf()],
      ).expect(201)
    ).body as Envelope<{ id: string; number: string }>
  ).data;
  await admin
    .multipart(`/api/v1/finance/ledger/${other.id}/reversal`, {
      fields: {
        reversal: JSON.stringify({
          reason: 'DUPLICATE',
          explanation: 'Posted twice',
          reversalDate: '2009-02-09',
          confirmation: other.number,
        }),
      },
    })
    .expect(200);
  // Employee deposit USD 300.
  await ledgerPost('deposits', 'deposit', {
    accountType: 'EMPLOYEE',
    accountId: employeeId,
    transactionDate: '2009-02-02',
    paymentMethod: 'CASH',
    currency: 'USD',
    amount: '300',
    remarks: 'Cash advance',
  }).expect(201);
  // Invoice and a USD 100 payment (credits the customer).
  const invoice = idOf(
    await admin
      .post('/api/v1/invoices', {
        customerId,
        orderId: containerOrder.id,
        issueDate: '2009-02-10',
        lines: [{ description: 'Logistics services', quantity: '1', unitPriceUsd: '500' }],
      })
      .expect(201),
  );
  await admin
    .multipart(`/api/v1/invoices/${invoice}/payments`, {
      fields: {
        payment: JSON.stringify({
          paymentDate: '2009-02-10',
          paymentMethod: 'CASH',
          currency: 'USD',
          amount: '100',
        }),
      },
    })
    .expect(201);

  // A completed bulk order of the same customer, after the period: File Cost 30 +
  // 1,000 t x USD 6 = USD 6,030 debited on 5 March 2009.
  bulkOrder = (
    (
      await admin
        .post('/api/v1/orders', {
          orderNumber: `BL-RPT-BULK-${suffix.toUpperCase()}`,
          orderDate: '2009-03-05',
          customerId,
          agentId,
          goodsDescription: 'Bulk cement',
          category: 'IMPORT',
          shipmentType: 'BULK',
          bulk: { quantity: '1000', quantityUnit: 'MT', weightTons: '1000' },
        })
        .expect(201)
    ).body as Envelope<{ id: string; orderNumber: string }>
  ).data;
  await shipWholeOrder(container, bulkOrder.id, adminUser);
});

afterAll(async () => {
  await container.dispose();
});

describe('module flag and permissions', () => {
  it('answers 404 for reports and dashboards while the module is off', async () => {
    const disabled = createTestContext(WITH_FINANCE);
    try {
      const client = await apiAs(disabled.app, await createUser(disabled.container));
      await client.get('/api/v1/reports/overview').expect(404);
      await client.get('/api/v1/dashboards/operations').expect(404);
    } finally {
      await disabled.container.dispose();
    }
  });

  it('opens each report with its own code only (REP 04)', async () => {
    const { client } = await as(['reports.order-dashboard']);
    await client.get(`/api/v1/reports/order-dashboard?customerId=${customerId}`).expect(200);
    await client.get(`/api/v1/reports/customer-transactions?customerId=${customerId}`).expect(403);
    await client.get('/api/v1/reports/operation-expenses').expect(403);
    await client.get('/api/v1/dashboards/operations').expect(403);
    const overview = (
      (await client.get('/api/v1/reports/overview').expect(200)).body as Envelope<{
        orders: unknown;
        customerExpensesUsd: string | null;
        employeeExpensesUsd: string | null;
      }>
    ).data;
    expect(overview.orders).not.toBeNull();
    expect(overview.customerExpensesUsd).toBeNull();
    expect(overview.employeeExpensesUsd).toBeNull();
    const refused = await client
      .post('/api/v1/reports/print', {
        reportType: 'CUSTOMER_TRANSACTIONS',
        parameters: { customerId },
      })
      .expect(403);
    expect((refused.body as ErrorBody).error.code).toBe('FORBIDDEN');

    const none = await as(['orders.view']);
    await none.client.get('/api/v1/reports/overview').expect(403);
  });
});

describe('order dashboard (REP 02)', () => {
  it('classifies orders with the status machine and reports planned, waybilled and remaining', async () => {
    const incomplete = (
      (await admin.get(`/api/v1/reports/order-dashboard?customerId=${customerId}`).expect(200))
        .body as Envelope<{
        totals: {
          total: number;
          incomplete: number;
          completed: number;
          completionRate: string;
          byStatus: Record<string, number>;
        };
        rows: {
          items: {
            orderNumber: string;
            status: string;
            operations: number;
            progress: Record<string, unknown>;
          }[];
          total: number;
        };
      }>
    ).data;
    expect(incomplete.totals).toMatchObject({
      total: 2,
      incomplete: 1,
      completed: 1,
      completionRate: '50.0',
    });
    expect(incomplete.totals.byStatus).toMatchObject({ PROCESSING: 1, COMPLETED: 1, PENDING: 0 });
    expect(incomplete.rows.total).toBe(1);
    expect(incomplete.rows.items[0]).toMatchObject({
      orderNumber: containerOrder.orderNumber,
      status: 'PROCESSING',
      operations: 2,
      progress: {
        shipmentType: 'CONTAINER',
        planned: '2',
        waybilled: '0',
        remaining: '2',
        planned20ft: 2,
      },
    });

    const completed = (
      (
        await admin
          .get(`/api/v1/reports/order-dashboard?customerId=${customerId}&classification=COMPLETED`)
          .expect(200)
      ).body as Envelope<{
        rows: { items: { orderNumber: string; progress: Record<string, unknown> }[] };
      }>
    ).data;
    expect(completed.rows.items).toHaveLength(1);
    expect(completed.rows.items[0]).toMatchObject({
      orderNumber: bulkOrder.orderNumber,
      progress: {
        shipmentType: 'BULK',
        bulkUnit: 'MT',
        planned: '1000',
        waybilled: '1000',
        remaining: '0',
      },
    });

    // Filters combine: a B/L search narrows the counts too.
    const searched = (
      (
        await admin
          .get(`/api/v1/reports/order-dashboard?${query({ customerId, search: 'bulk' })}`)
          .expect(200)
      ).body as Envelope<{ totals: { total: number } }>
    ).data;
    expect(searched.totals.total).toBe(1);
  });
});

describe('customer and employee transaction reports (FIN 05, FIN 10)', () => {
  it('groups the period, nets reversals in their group and reconciles opening to closing', async () => {
    const report = await customerReport();
    expect(report).toMatchObject({
      filtered: false,
      openingBalanceUsd: '0.0000',
      closingBalanceUsd: '-420.0000',
      reconciled: true,
    });
    expect(
      Object.fromEntries(report.periodTotals.map((total) => [total.group, total.totalUsd])),
    ).toEqual({
      DEPOSITS: '200.0000',
      INVOICE_PAYMENTS: '100.0000',
      // File Cost 30 + Service Charge 500 + operations 100 + 50 + expense 40.
      ORDER_RELATED: '-720.0000',
      // USD 25 expense and its reversal.
      OTHER_EXPENSES: '0.0000',
    });
    const orderGroup = report.groups.find((group) => group.group === 'ORDER_RELATED');
    expect(orderGroup?.orders).toEqual([
      {
        order: expect.objectContaining({ orderNumber: containerOrder.orderNumber }) as unknown,
        count: 5,
        totalUsd: '-720.0000',
      },
    ]);
    const other = report.rows.items.filter((row) => row.group === 'OTHER_EXPENSES');
    expect(other).toHaveLength(2);
    expect(other[0]?.reversed).toBe(true);
    expect(other[1]?.description).toMatch(/^Reversal of FTX-\d{6}/);
    expect(report.transactionCount).toBe(report.rows.total);
  });

  it('keeps the whole-account balances when type or currency filters narrow the entries', async () => {
    const deposits = await customerReport({ group: 'DEPOSITS' });
    expect(deposits.filtered).toBe(true);
    expect(deposits.closingBalanceUsd).toBe('-420.0000');
    expect(deposits.rows.items.map((row) => row.group)).toEqual(['DEPOSITS']);
    const etb = await customerReport({ currency: 'ETB' });
    expect(etb.transactionCount).toBe(1);
    const paged = await customerReport({ pageSize: '2', page: '2' });
    expect(paged.rows.items).toHaveLength(2);
    expect(paged.rows.total).toBe(paged.transactionCount);
  });

  it('closes at the ledger balance over all dates (balances reconcile to the report)', async () => {
    const all = (
      (
        await admin
          .get(`/api/v1/reports/customer-transactions?customerId=${customerId}`)
          .expect(200)
      ).body as Envelope<TransactionReportDto>
    ).data;
    // February's -420, the correction (-50) and the bulk order's charges (-6,030).
    expect(all.closingBalanceUsd).toBe('-6500.0000');
    expect(all.closingBalanceUsd).toBe(await balance('CUSTOMER', customerId));

    const employee = (
      (
        await admin
          .get(`/api/v1/reports/employee-transactions?${query({ employeeId, ...PERIOD })}`)
          .expect(200)
      ).body as Envelope<TransactionReportDto>
    ).data;
    expect(employee).toMatchObject({ closingBalanceUsd: '150.0000', reconciled: true });
    expect(employee.periodTotals.map((total) => total.group)).toEqual([
      'DEPOSITS',
      'ORDER_RELATED',
      'OTHER_EXPENSES',
    ]);
    const employeeAll = (
      (
        await admin
          .get(`/api/v1/reports/employee-transactions?employeeId=${employeeId}`)
          .expect(200)
      ).body as Envelope<TransactionReportDto>
    ).data;
    expect(employeeAll.closingBalanceUsd).toBe(await balance('EMPLOYEE', employeeId));
    await admin
      .get(`/api/v1/reports/employee-transactions?employeeId=${employeeId}&group=INVOICE_PAYMENTS`)
      .expect(422);
  });
});

describe('operation expenses and expenses by order', () => {
  it('lists operations at their current amounts with documents', async () => {
    const report = (
      (await admin.get(`/api/v1/reports/operation-expenses?customerId=${customerId}`).expect(200))
        .body as Envelope<{
        totals: Record<string, unknown>;
        rows: { items: { amountUsd: string; version: number; invoiceAttachment: boolean }[] };
      }>
    ).data;
    expect(report.totals).toEqual({
      totalUsd: '200.0000',
      orders: 1,
      operations: 2,
      invoiceAttachments: 2,
    });
    expect(
      report.rows.items.map((row) => [row.amountUsd, row.version, row.invoiceAttachment]),
    ).toEqual([
      ['100.0000', 2, true],
      ['100.0000', 1, true],
    ]);
  });

  it('adds up every amount charged to the customer for each order, net of corrections', async () => {
    const all = (
      (await admin.get(`/api/v1/reports/expenses-by-order?customerId=${customerId}`).expect(200))
        .body as Envelope<{
        totals: Record<string, unknown>;
        rows: { items: Record<string, unknown>[] };
      }>
    ).data;
    expect(all.totals).toEqual({
      totalUsd: '6800.0000',
      orders: 2,
      operations: 2,
      averagePerOrderUsd: '3400.0000',
    });
    expect(all.rows.items.map((row) => row.totalUsd)).toEqual(['6030.0000', '770.0000']);
    expect(all.rows.items[1]).toMatchObject({
      orderChargesUsd: '530.0000',
      operationsUsd: '200.0000',
      otherUsd: '40.0000',
      totalUsd: '770.0000',
    });
    const period = (
      (
        await admin
          .get(`/api/v1/reports/expenses-by-order?${query({ customerId, ...PERIOD })}`)
          .expect(200)
      ).body as Envelope<{ totals: { totalUsd: string } }>
    ).data;
    // The correction (USD 50) is dated on the day it was made.
    expect(period.totals.totalUsd).toBe('720.0000');

    const lines = (
      (await admin.get(`/api/v1/reports/expenses-by-order/${containerOrder.id}`).expect(200))
        .body as Envelope<{
        totalUsd: string;
        attachments: number;
        lines: { source: string; amountUsd: string }[];
      }>
    ).data;
    expect(lines.totalUsd).toBe('770.0000');
    expect(lines.attachments).toBe(3);
    expect(lines.lines.map((line) => [line.source, line.amountUsd])).toEqual([
      ['ORDER_CHARGE', '30.0000'],
      ['ORDER_CHARGE', '500.0000'],
      ['OPERATION', '100.0000'],
      ['OPERATION', '100.0000'],
      ['EXPENSE', '40.0000'],
    ]);

    const invoiceStyle = (
      (
        await admin
          .get(`/api/v1/reports/customer-operation/${containerOrder.id}?attachmentReferences=false`)
          .expect(200)
      ).body as Envelope<{
        totalUsd: string;
        sections: Record<string, boolean>;
        company: { name: string };
      }>
    ).data;
    expect(invoiceStyle.totalUsd).toBe('770.0000');
    expect(invoiceStyle.sections).toEqual({
      orderDetails: true,
      operationExpenses: true,
      attachmentReferences: false,
    });
  });
});

describe('PDF exports and prints (REP 03-05)', () => {
  const request = () => ({
    reportType: 'CUSTOMER_TRANSACTIONS',
    parameters: { customerId, ...PERIOD },
  });

  it('queues an export, reuses an identical one in progress and renders it in the background', async () => {
    const created = await admin.post('/api/v1/reports/exports', request()).expect(201);
    const job = (created.body as Envelope<ExportDto>).data;
    expect(job).toMatchObject({ status: 'QUEUED', stage: 'QUEUED', progress: 0, reused: false });
    expect(job.number).toMatch(/^RPT-\d{6}$/);

    // The same filters in another order are the same request.
    const again = await admin
      .post('/api/v1/reports/exports', {
        reportType: 'CUSTOMER_TRANSACTIONS',
        parameters: { to: PERIOD.to, from: PERIOD.from, customerId },
      })
      .expect(200);
    expect((again.body as Envelope<ExportDto>).data).toMatchObject({ id: job.id, reused: true });
    await admin.get(`/api/v1/reports/exports/${job.id}/content`).expect(409);

    expect(await container.reportWorker.drain()).toBeGreaterThanOrEqual(1);
    const ready = (
      (await admin.get(`/api/v1/reports/exports/${job.id}`).expect(200)).body as Envelope<ExportDto>
    ).data;
    expect(ready).toMatchObject({
      status: 'READY',
      stage: 'READY',
      progress: 100,
      failureMessage: null,
    });
    expect(ready.totalRows).toBe((await customerReport()).transactionCount);
    expect(ready.fileName).toBe(`Customer_transactions_${job.number}.pdf`);
    expect(ready.dataSnapshotAt).not.toBeNull();

    const file = await admin.download(`/api/v1/reports/exports/${job.id}/content`).expect(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect((file.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    // A ready export is final: a new request starts a new job.
    const next = await admin.post('/api/v1/reports/exports', request()).expect(201);
    expect((next.body as Envelope<ExportDto>).data.id).not.toBe(job.id);
    await container.reportWorker.drain();
  });

  it('checks the report permission at request, generation and download', async () => {
    const { user, client } = await as(['reports.customer-transactions']);
    const job = (
      (await client.post('/api/v1/reports/exports', request()).expect(201))
        .body as Envelope<ExportDto>
    ).data;
    const orderViewer = await as(['reports.order-dashboard']);
    await orderViewer.client.get(`/api/v1/reports/exports/${job.id}`).expect(404);
    const list = (
      (await orderViewer.client.get('/api/v1/reports/exports?pageSize=100').expect(200))
        .body as Envelope<ExportDto[]>
    ).data;
    expect(list.some((item) => item.id === job.id)).toBe(false);

    // The grant is withdrawn before the worker runs: the job fails for good.
    const userRow = await container.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    await container.prisma.departmentPermission.deleteMany({
      where: { departmentId: userRow.departmentId },
    });
    await container.reportWorker.drain();
    const failed = (
      (await admin.get(`/api/v1/reports/exports/${job.id}`).expect(200)).body as Envelope<ExportDto>
    ).data;
    expect(failed.status).toBe('FAILED');
    expect(failed.failureMessage).toMatch(/can no longer open this report/);
    const retry = await admin.post(`/api/v1/reports/exports/${job.id}/retry`).expect(409);
    expect((retry.body as ErrorBody).error.message).toMatch(/Only the user who requested/);
    await client.post(`/api/v1/reports/exports/${job.id}/retry`).expect(403);
  });

  it('lets the requester retry a failed export and refuses unknown filters', async () => {
    const job = (
      (
        await admin
          .post('/api/v1/reports/exports', {
            reportType: 'ORDER_DASHBOARD',
            parameters: { customerId },
          })
          .expect(201)
      ).body as Envelope<ExportDto>
    ).data;
    // Simulate a failed run, then retry it.
    await container.prisma.$executeRaw`
      UPDATE "report_exports" SET "status" = 'RUNNING', "started_at" = now(), "lease_expires_at" = now() + interval '1 minute' WHERE "id" = ${job.id}::uuid`;
    await container.prisma.$executeRaw`
      UPDATE "report_exports" SET "status" = 'FAILED', "lease_expires_at" = NULL, "failed_at" = now(), "failure_message" = 'Boom' WHERE "id" = ${job.id}::uuid`;
    const retried = (
      (await admin.post(`/api/v1/reports/exports/${job.id}/retry`).expect(200))
        .body as Envelope<ExportDto>
    ).data;
    expect(retried).toMatchObject({ status: 'QUEUED', failureMessage: null });
    await container.reportWorker.drain();
    const ready = (
      (await admin.get(`/api/v1/reports/exports/${job.id}`).expect(200)).body as Envelope<ExportDto>
    ).data;
    expect(ready.status).toBe('READY');

    const unknown = await admin
      .post('/api/v1/reports/exports', {
        reportType: 'CUSTOMER_TRANSACTIONS',
        parameters: { customerId: randomUUID() },
      })
      .expect(422);
    expect((unknown.body as ErrorBody).error.fields?.customerId).toMatch(/does not exist/);
  });

  it('keeps export jobs in the database for good', async () => {
    const row = await container.prisma.reportExport.findFirstOrThrow({
      where: { status: 'READY' },
    });
    await expect(container.prisma.reportExport.delete({ where: { id: row.id } })).rejects.toThrow();
    await expect(
      container.prisma.reportExport.update({ where: { id: row.id }, data: { title: 'Changed' } }),
    ).rejects.toThrow();
  });

  it('prints every report type as a PDF with the same template', async () => {
    for (const body of [
      { reportType: 'ORDER_DASHBOARD', parameters: { customerId } },
      request(),
      { reportType: 'EMPLOYEE_TRANSACTIONS', parameters: { employeeId } },
      { reportType: 'OPERATION_EXPENSES', parameters: { customerId } },
      { reportType: 'EXPENSES_BY_ORDER', parameters: { customerId } },
      { reportType: 'CUSTOMER_OPERATION', parameters: { orderId: containerOrder.id } },
    ]) {
      const printed = await admin.post('/api/v1/reports/print', body).buffer(true).expect(200);
      expect(printed.headers['content-type']).toBe('application/pdf');
    }
  });
});

describe('role dashboards', () => {
  it('builds the operations queue from the orders the user created', async () => {
    const dashboard = (
      (await admin.get('/api/v1/dashboards/operations?owner=me').expect(200)).body as Envelope<{
        orders: {
          totals: { total: number; incomplete: number };
          readyForWaybill: number;
          containersNotRecorded: number;
          queue: { orderNumber: string; nextAction: string; priority: string }[];
        };
        operations: { active: number; allDocuments: number; missingOptional: number };
        actions: { key: string; count: number }[];
        activity: { title: string }[];
      }>
    ).data;
    expect(dashboard.orders.totals).toMatchObject({ total: 2, incomplete: 1 });
    expect(dashboard.orders.readyForWaybill).toBe(1);
    expect(dashboard.orders.containersNotRecorded).toBe(1);
    expect(dashboard.orders.queue).toEqual([
      expect.objectContaining({
        orderNumber: containerOrder.orderNumber,
        nextAction: 'RECORD_CONTAINERS',
        priority: 'MEDIUM',
      }),
    ]);
    expect(dashboard.operations).toEqual({ active: 2, allDocuments: 0, missingOptional: 2 });
    expect(dashboard.activity.length).toBeGreaterThan(0);

    // Two days later (a new sign-in: the first session has expired by then).
    clock.advance(49 * 60 * 60 * 1000);
    try {
      const laterClient = await apiAs(app, adminUser);
      const later = (
        (await laterClient.get('/api/v1/dashboards/operations?owner=me').expect(200))
          .body as Envelope<{
          orders: { queue: { priority: string }[] };
          actions: { key: string; count: number }[];
        }>
      ).data;
      expect(later.orders.queue[0]?.priority).toBe('HIGH');
      expect(later.actions.find((action) => action.key === 'stale-orders')?.count).toBe(1);
    } finally {
      clock.advance(-49 * 60 * 60 * 1000);
    }
  });

  it('hides panels whose records the user may not view', async () => {
    const { client } = await as(['dashboard.operations', 'dashboard.finance', 'dashboard.admin']);
    const operations = (
      (await client.get('/api/v1/dashboards/operations').expect(200)).body as Envelope<{
        orders: unknown;
        operations: unknown;
        activity: unknown[];
      }>
    ).data;
    expect(operations).toMatchObject({ orders: null, operations: null, activity: [] });
    const finance = (
      (await client.get('/api/v1/dashboards/finance').expect(200)).body as Envelope<{
        ledger: unknown;
        invoices: unknown;
        rates: unknown;
      }>
    ).data;
    expect(finance).toMatchObject({ ledger: null, invoices: null, rates: null });
    const adminDashboard = (
      (await client.get('/api/v1/dashboards/admin').expect(200)).body as Envelope<{
        users: unknown;
        auditEvents: unknown;
        services: Record<string, string>;
      }>
    ).data;
    expect(adminDashboard.users).toBeNull();
    expect(adminDashboard.auditEvents).toBeNull();
    expect(adminDashboard.services.database).toBe('OPERATIONAL');
  });

  it('shows balances, negative accounts and invoices on the finance dashboard', async () => {
    const finance = (
      (await admin.get('/api/v1/dashboards/finance?accountType=CUSTOMER').expect(200))
        .body as Envelope<{
        ledger: { negativeBalances: { id: string; balanceUsd: string }[] };
        invoices: { outstandingCount: number };
        rates: { currency: string }[];
      }>
    ).data;
    expect(finance.ledger.negativeBalances).toContainEqual(
      expect.objectContaining({ id: customerId, balanceUsd: '-6500.0000' }),
    );
    expect(finance.invoices.outstandingCount).toBeGreaterThanOrEqual(1);
    expect(finance.rates.map((rate) => rate.currency)).toEqual(['ETB', 'DJF', 'USD']);
    await admin.get('/api/v1/dashboards/admin?area=reports').expect(200);
  });
});
