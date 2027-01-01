import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  type ApiClient,
  apiAs,
  createTestContext,
  createUser,
  TEST_PASSWORD,
  type TestFile,
  WITH_REPORTS,
} from './helpers.js';

/**
 * Phase 9 cross-module journeys (spec 12.3, ADR 0011). Each journey goes
 * through the public API only, as the departments that do the work in
 * production: an administrator sets up an operations desk and a finance desk,
 * Operations registers customers, orders, operations and waybills, Finance
 * posts money, and the reports must agree with the ledger. Dates are in 2010
 * so no other suite's exchange rates apply.
 */
const { app, container } = createTestContext(WITH_REPORTS);

const RATE_DATE = '2010-01-01';
const PERIOD = { from: '2010-01-01', to: '2011-01-01' };

interface Envelope<T> {
  data: T;
  meta: { total?: number };
}
interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
interface OrderDto {
  id: string;
  orderNumber: string;
  status: string;
  version: number;
  chargesTotalUsd: string;
  progress: { unit: string; planned: string; shipped: string; remaining: string };
  containers: { id: string; containerNumber: string; waybillNumber: string | null }[];
  charges: { lines: { kind: string; quantity: string; amountUsd: string }[]; totalUsd: string };
  statusHistory: { fromStatus: string | null; toStatus: string }[];
}
interface OperationDto {
  id: string;
  fileNumber: string;
  operationType: string;
  amountUsd: string;
  statusEffect: { from: string; to: string } | null;
}
interface LedgerEntryDto {
  id: string;
  number: string;
  kind: string;
  currency: string;
  amount: string;
  unitsPerUsd: string;
  amountUsd: string;
  signedUsd: string;
}
interface TransactionReportDto {
  openingBalanceUsd: string;
  closingBalanceUsd: string;
  reconciled: boolean;
  transactionCount: number;
  periodTotals: { group: string; totalUsd: string }[];
}

const pdf = (label = 'document'): Buffer =>
  Buffer.from(`%PDF-1.7\n% ${label} ${randomUUID()}\n%%EOF\n`);
const suffix = randomUUID().slice(0, 6).toUpperCase();
const containerNumber = () => `JRNU${randomUUID().replace(/\D/g, '').padEnd(7, '1').slice(0, 7)}`;

let admin: ApiClient;
let operations: ApiClient;
let finance: ApiClient;
let customerId: string;
let customerInitials: string;
let agentId: string;
let employeeId: string;
let portClearanceId: string;
let no9ApprovedId: string;

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the envelope's type
function dataOf<T>(response: { body: unknown }): T {
  return (response.body as Envelope<T>).data;
}

/** Signs in a user created by an administrator and replaces the temporary password, as on first login. */
async function firstLogin(username: string): Promise<ApiClient> {
  const temporary = await apiAs(app, { username, password: TEST_PASSWORD });
  const newPassword = `Journey passphrase ${suffix} 9`;
  await temporary
    .post('/api/v1/auth/change-password', { currentPassword: TEST_PASSWORD, newPassword })
    .expect(200);
  return apiAs(app, { username, password: newPassword });
}

/** Administrator: a department with exactly `permissionCodes`, an employee in it and their account. */
async function desk(
  name: string,
  permissionCodes: string[],
): Promise<{ client: ApiClient; employeeId: string }> {
  const department = dataOf<{ id: string; version: number }>(
    await admin.post('/api/v1/departments', { name: `${name} ${suffix}` }).expect(201),
  );
  await admin
    .put(`/api/v1/departments/${department.id}/permissions`, {
      version: department.version,
      permissionCodes,
    })
    .expect(200);
  const employee = dataOf<{ id: string }>(
    await admin
      .post('/api/v1/employees', {
        fullName: `${name} Clerk`,
        hiredDate: '2009-06-01',
        departmentId: department.id,
      })
      .expect(201),
  );
  const username = `${name.toLowerCase().replace(/\W/g, '')}-${suffix.toLowerCase()}`;
  await admin
    .post('/api/v1/users', { employeeId: employee.id, username, temporaryPassword: TEST_PASSWORD })
    .expect(201);
  return { client: await firstLogin(username), employeeId: employee.id };
}

async function getOrder(id: string): Promise<OrderDto> {
  return dataOf<OrderDto>(await operations.get(`/api/v1/orders/${id}`).expect(200));
}

async function postOperation(
  orderId: string,
  overrides: Record<string, unknown> = {},
): Promise<OperationDto> {
  return dataOf<OperationDto>(
    await operations
      .multipart('/api/v1/operations', {
        fields: {
          operation: JSON.stringify({
            orderId,
            operationType: 'DIRECT_SHIPMENT',
            operationDate: '2010-02-05',
            expenseTypeId: portClearanceId,
            paidByEmployeeId: employeeId,
            supplierReference: 'SUP-1001',
            quantity: '1',
            unitCostDjf: '17700',
            ...overrides,
          }),
        },
        files: [{ field: 'invoiceAttachment', content: pdf('invoice') }],
      })
      .expect(201),
  );
}

const waybillDetails = {
  driverName: 'Abdi Hassan',
  vehiclePlate: 'DJ-4587',
  waybillDate: '2010-03-01',
  checkpoint: 'PK12 Gate',
  finalDestination: 'Addis Ababa',
  inspectionLocation: 'GALAFI',
  weightKg: '19600',
  tariffDestinationUsd: '420',
  goodsDescription: 'Fertilizer',
};

async function balance(accountType: 'CUSTOMER' | 'EMPLOYEE', id: string): Promise<string> {
  return dataOf<{ balanceUsd: string }>(
    await finance.get(`/api/v1/finance/accounts/${accountType}/${id}`).expect(200),
  ).balanceUsd;
}

function ledgerPost(
  path: 'deposits' | 'expenses',
  body: Record<string, unknown>,
  files: TestFile[] = [],
) {
  return finance.multipart(`/api/v1/finance/${path}`, {
    fields: { [path === 'deposits' ? 'deposit' : 'expense']: JSON.stringify(body) },
    files,
  });
}

const sum = (values: readonly string[]) =>
  values.reduce((total, value) => total + Number(value), 0).toFixed(2);
/** Amounts are returned at database precision (four decimals); compare them in cents. */
const usd = (value: string | null | undefined) => Number(value ?? 'NaN').toFixed(2);

beforeAll(async () => {
  admin = await apiAs(app, await createUser(container));

  // Scenario 1: an administrator adds departments, grants permissions and the
  // users see only what was granted.
  operations = (
    await desk('Operations Desk', [
      'customers.view',
      'customers.manage',
      'agents.view',
      'agents.manage',
      'employees.view',
      'expense-types.view',
      'exchange-rates.view',
      'orders.view',
      'orders.manage',
      'operations.view',
      'operations.manage',
      'operations.correct',
      'waybills.view',
      'waybills.manage',
      'reports.order-dashboard',
      'reports.operation-expenses',
    ])
  ).client;
  finance = (
    await desk('Finance Desk', [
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
    ])
  ).client;

  const operationDepartment = await container.prisma.department.findFirstOrThrow({
    where: { code: 'OPERATION' },
  });
  employeeId = dataOf<{ id: string }>(
    await admin
      .post('/api/v1/employees', {
        fullName: 'Mekdes Tadesse',
        hiredDate: '2009-01-01',
        departmentId: operationDepartment.id,
      })
      .expect(201),
  ).id;
  portClearanceId = dataOf<{ id: string }>(
    await admin.post('/api/v1/expense-types', { name: `Port Clearance ${suffix}` }).expect(201),
  ).id;
  for (const [currency, unitsPerUsd] of [
    ['ETB', '120'],
    ['DJF', '177'],
  ] as const) {
    await finance
      .post('/api/v1/exchange-rates', { currency, unitsPerUsd, effectiveDate: RATE_DATE })
      .expect(201);
  }

  // Operations registers the customer and agent.
  const customer = dataOf<{ id: string; initials: string }>(
    await operations
      .post('/api/v1/customers', {
        customerName: 'Selam Girma',
        companyName: `Journey Trading ${suffix}`,
        registrationDate: '2010-01-01',
      })
      .expect(201),
  );
  customerId = customer.id;
  customerInitials = customer.initials;
  agentId = dataOf<{ id: string }>(
    await operations.post('/api/v1/agents', { name: `Journey Agent ${suffix}` }).expect(201),
  ).id;
  const options = dataOf<{ id: string; systemKey: string | null }[]>(
    await operations.get('/api/v1/operations/expense-type-options').expect(200),
  );
  no9ApprovedId = options.find((option) => option.systemKey === 'NO9_APPROVED')?.id ?? '';
  expect(no9ApprovedId).not.toBe('');
});

afterAll(async () => {
  await container.dispose();
});

describe('department set-up (spec 12.3, scenario 1)', () => {
  it('lets each desk use only the modules its department was granted', async () => {
    const operationsSession = dataOf<{ permissions: string[] }>(
      await operations.get('/api/v1/auth/me').expect(200),
    );
    expect(operationsSession.permissions).toContain('orders.manage');
    expect(operationsSession.permissions).not.toContain('finance.post');

    await operations.get('/api/v1/finance/ledger').expect(403);
    await operations.get('/api/v1/invoices').expect(403);
    await operations.get('/api/v1/users').expect(403);
    await operations
      .get(`/api/v1/reports/customer-transactions?customerId=${customerId}`)
      .expect(403);
    await finance.post('/api/v1/orders', {}).expect(403);
    await finance.post('/api/v1/waybills', {}).expect(403);
    await finance.get('/api/v1/audit-events').expect(403);
  });
});

describe('bulk order journey (scenario 2)', () => {
  let orderId: string;

  it('takes the File Cost and per-ton Service Charge and refuses a duplicate Order Number', async () => {
    const orderNumber = `BL-JRN-BULK-${suffix}`;
    const body = {
      orderNumber,
      orderDate: '2010-02-01',
      customerId,
      agentId,
      goodsDescription: 'Bulk wheat',
      category: 'IMPORT',
      shipmentType: 'BULK',
      bulk: { quantity: '1000', quantityUnit: 'MT', weightTons: '1000' },
    };
    const order = dataOf<OrderDto>(await operations.post('/api/v1/orders', body).expect(201));
    orderId = order.id;
    expect(order.status).toBe('PENDING');
    const detail = await getOrder(orderId);
    expect(detail.charges.lines.map((line) => [line.kind, usd(line.amountUsd)])).toEqual([
      ['FILE_COST', '30.00'],
      ['SERVICE_CHARGE_BULK_TON', '6000.00'],
    ]);
    expect(usd(detail.charges.totalUsd)).toBe('6030.00');

    const duplicate = await operations
      .post('/api/v1/orders', { ...body, orderNumber: orderNumber.toLowerCase() })
      .expect(409);
    expect((duplicate.body as ErrorBody).error.fields?.orderNumber).toBeDefined();
  });

  it('moves Pending → Processing → Partially Shipped → Completed and refuses over-allocation', async () => {
    const first = await postOperation(orderId);
    expect(first.statusEffect).toMatchObject({ from: 'PENDING', to: 'PROCESSING' });

    const bulkWaybill = (quantity: string) => ({
      orderId,
      shipmentType: 'BULK',
      quantity,
      ...waybillDetails,
      goodsDescription: 'Bulk wheat',
    });
    await operations.post('/api/v1/waybills', bulkWaybill('400')).expect(201);
    let order = await getOrder(orderId);
    expect(order.status).toBe('PARTIALLY_SHIPPED');
    expect([order.progress.shipped, order.progress.remaining].map(Number)).toEqual([400, 600]);

    const over = await operations.post('/api/v1/waybills', bulkWaybill('600.0001')).expect(422);
    expect((over.body as ErrorBody).error.fields?.quantity).toBe('Only 600 MT remain to ship');

    await operations.post('/api/v1/waybills', bulkWaybill('600')).expect(201);
    order = await getOrder(orderId);
    expect(order.status).toBe('COMPLETED');
    expect([order.progress.shipped, order.progress.remaining].map(Number)).toEqual([1000, 0]);
    expect(order.statusHistory.map((change) => change.toStatus)).toEqual([
      'PENDING',
      'PROCESSING',
      'PARTIALLY_SHIPPED',
      'COMPLETED',
    ]);
    // A Completed order is no longer open for waybills.
    await operations.post('/api/v1/waybills', bulkWaybill('1')).expect(409);
  });
});

describe('container order journey (scenarios 3–5)', () => {
  let order: OrderDto;
  let operationIds: string[] = [];

  it('charges USD 250 per 20-foot and USD 400 per 40-foot container and limits recorded containers to the plan', async () => {
    const twenty = containerNumber();
    const body = {
      orderNumber: `BL-JRN-CTR-${suffix}`,
      orderDate: '2010-02-02',
      customerId,
      agentId,
      goodsDescription: 'Fertilizer',
      category: 'IMPORT',
      shipmentType: 'CONTAINER',
      containerPlan: { planned20ft: 1, planned40ft: 1 },
      containers: [
        { containerNumber: twenty, sealNumber: 'S-1', size: 'FT20', weightKg: '19600' },
        { containerNumber: twenty, sealNumber: 'S-2', size: 'FT40', weightKg: '26000' },
      ],
    };
    // The same container number twice is refused.
    await operations.post('/api/v1/orders', body).expect(422);
    // More 20-foot containers than planned is refused.
    await operations
      .post('/api/v1/orders', {
        ...body,
        containers: [
          { containerNumber: containerNumber(), sealNumber: 'S-1', size: 'FT20', weightKg: '1' },
          { containerNumber: containerNumber(), sealNumber: 'S-2', size: 'FT20', weightKg: '1' },
        ],
      })
      .expect(422);

    order = dataOf<OrderDto>(
      await operations
        .post('/api/v1/orders', {
          ...body,
          containers: [
            body.containers[0],
            { ...body.containers[1], containerNumber: containerNumber() },
          ],
        })
        .expect(201),
    );
    order = await getOrder(order.id);
    expect(usd(order.charges.totalUsd)).toBe('680.00');
    expect(
      order.charges.lines.map((line) => [line.kind, Number(line.quantity), usd(line.amountUsd)]),
    ).toEqual([
      ['FILE_COST', 1, '30.00'],
      ['SERVICE_CHARGE_20FT', 1, '250.00'],
      ['SERVICE_CHARGE_40FT', 1, '400.00'],
    ]);
  });

  it('gives two operations different sequential File Numbers and lists both under the order', async () => {
    const direct = await postOperation(order.id, { operationType: 'DIRECT_SHIPMENT' });
    const freeZone = await postOperation(order.id, {
      operationType: 'FREE_ZONE_SHIPMENT',
      operationDate: '2010-02-06',
    });
    operationIds = [direct.id, freeZone.id];
    expect(direct.fileNumber).toMatch(new RegExp(`^${customerInitials}-\\d{6}$`));
    expect(Number(freeZone.fileNumber.slice(-6))).toBe(Number(direct.fileNumber.slice(-6)) + 1);
    const listed = dataOf<OperationDto[]>(
      await operations
        .get(`/api/v1/operations?orderId=${order.id}&sort=fileNumber&order=asc`)
        .expect(200),
    );
    expect(listed.map((operation) => operation.fileNumber)).toEqual([
      direct.fileNumber,
      freeZone.fileNumber,
    ]);
    expect(listed.map((operation) => operation.operationType)).toEqual([
      'DIRECT_SHIPMENT',
      'FREE_ZONE_SHIPMENT',
    ]);
  });

  it('needs a PDF Invoice Attachment, accepts the other documents as optional and moves to Goods in Freezone on No9 Approved', async () => {
    const body = JSON.stringify({
      orderId: order.id,
      operationType: 'FREE_ZONE_SHIPMENT',
      operationDate: '2010-02-07',
      expenseTypeId: no9ApprovedId,
      paidByEmployeeId: employeeId,
      supplierReference: 'SUP-1002',
      quantity: '1',
      unitCostDjf: '8850',
    });
    await operations.multipart('/api/v1/operations', { fields: { operation: body } }).expect(422);
    await operations
      .multipart('/api/v1/operations', {
        fields: { operation: body },
        files: [
          {
            field: 'invoiceAttachment',
            content: Buffer.from('not a pdf'),
            contentType: 'application/pdf',
          },
        ],
      })
      .expect(422);
    expect((await getOrder(order.id)).status).toBe('PROCESSING');

    const no9 = dataOf<OperationDto>(
      await operations
        .multipart('/api/v1/operations', {
          fields: { operation: body },
          files: [{ field: 'invoiceAttachment', content: pdf('no9') }],
        })
        .expect(201),
    );
    operationIds.push(no9.id);
    expect(no9.statusEffect).toMatchObject({ from: 'PROCESSING', to: 'GOODS_IN_FREEZONE' });
    expect(usd(no9.amountUsd)).toBe('50.00');
  });

  it('ships the containers in two waybills, offering only containers not yet waybilled', async () => {
    const [first, second] = order.containers;
    const containerWaybill = (containerIds: string[]) => ({
      orderId: order.id,
      shipmentType: 'CONTAINER',
      containerIds,
      ...waybillDetails,
      tariffReturnUsd: '90',
    });
    await operations.post('/api/v1/waybills', containerWaybill([first?.id ?? ''])).expect(201);
    expect((await getOrder(order.id)).status).toBe('PARTIALLY_SHIPPED');

    const allocation = dataOf<{ containers: { id: string; waybill: unknown }[] }>(
      await operations.get(`/api/v1/waybills/order-options/${order.id}`).expect(200),
    );
    expect(
      allocation.containers.filter((row) => row.waybill === null).map((row) => row.id),
    ).toEqual([second?.id]);
    // The waybilled container cannot be shipped again.
    await operations.post('/api/v1/waybills', containerWaybill([first?.id ?? ''])).expect(409);

    await operations.post('/api/v1/waybills', containerWaybill([second?.id ?? ''])).expect(201);
    const completed = await getOrder(order.id);
    expect(completed.status).toBe('COMPLETED');
    expect(completed.containers.every((row) => row.waybillNumber !== null)).toBe(true);
  });

  it('shows the order, its operations and charges on the operations reports', async () => {
    const report = dataOf<{ rows: { items: { fileNumber: string }[] } }>(
      await operations
        .get(`/api/v1/reports/operation-expenses?orderId=${order.id}&from=2010-01-01&to=2011-01-01`)
        .expect(200),
    );
    expect(report.rows.items).toHaveLength(operationIds.length);
    const dashboard = dataOf<{ totals: { completed: number; incomplete: number } }>(
      await operations.get(`/api/v1/reports/order-dashboard?customerId=${customerId}`).expect(200),
    );
    expect(dashboard.totals).toMatchObject({ completed: 2, incomplete: 0 });
  });
});

describe('finance journey (scenarios 7–9)', () => {
  it('posts deposits and expenses in ETB, DJF and USD and converts each at its rate', async () => {
    const etb = dataOf<LedgerEntryDto>(
      await ledgerPost('deposits', {
        accountType: 'CUSTOMER',
        accountId: customerId,
        transactionDate: '2010-03-02',
        paymentMethod: 'BANK',
        currency: 'ETB',
        amount: '120000',
        bankReference: `TRX-${suffix}`,
        remarks: 'Advance for clearing',
      }).expect(201),
    );
    expect([Number(etb.unitsPerUsd), usd(etb.amountUsd), usd(etb.signedUsd)]).toEqual([
      120,
      '1000.00',
      '1000.00',
    ]);

    const djf = dataOf<LedgerEntryDto>(
      await ledgerPost('deposits', {
        accountType: 'CUSTOMER',
        accountId: customerId,
        transactionDate: '2010-03-03',
        paymentMethod: 'CASH',
        currency: 'DJF',
        amount: '35400',
        remarks: 'Cash advance in DJF',
      }).expect(201),
    );
    expect(usd(djf.amountUsd)).toBe('200.00');

    const expense = dataOf<LedgerEntryDto>(
      await ledgerPost(
        'expenses',
        {
          accountType: 'CUSTOMER',
          accountId: customerId,
          transactionDate: '2010-03-04',
          paymentMethod: 'CASH',
          currency: 'USD',
          amount: '75.50',
          expenseScope: 'OTHER',
          expenseTypeId: portClearanceId,
          reason: 'Storage handling',
        },
        [{ field: 'attachment', content: pdf('expense') }],
      ).expect(201),
    );
    expect(usd(expense.signedUsd)).toBe('-75.50');

    // Employee: a cash advance in USD and an expense in ETB.
    await ledgerPost('deposits', {
      accountType: 'EMPLOYEE',
      accountId: employeeId,
      transactionDate: '2010-03-02',
      paymentMethod: 'CASH',
      currency: 'USD',
      amount: '500',
      remarks: 'Cash advance',
    }).expect(201);
    const employeeExpense = dataOf<LedgerEntryDto>(
      await ledgerPost(
        'expenses',
        {
          accountType: 'EMPLOYEE',
          accountId: employeeId,
          transactionDate: '2010-03-05',
          paymentMethod: 'CASH',
          currency: 'ETB',
          amount: '3000',
          expenseScope: 'OTHER',
          expenseTypeId: portClearanceId,
          reason: 'Fuel',
        },
        [{ field: 'attachment', content: pdf('fuel') }],
      ).expect(201),
    );
    expect(usd(employeeExpense.amountUsd)).toBe('25.00');
  });

  it('keeps an earlier posted USD conversion when a new rate is saved', async () => {
    const before = dataOf<LedgerEntryDto[]>(
      await finance
        .get(`/api/v1/finance/ledger?customerId=${customerId}&currency=DJF&pageSize=100`)
        .expect(200),
    );
    expect(before.length).toBeGreaterThan(0);
    await finance
      .post('/api/v1/exchange-rates', {
        currency: 'DJF',
        unitsPerUsd: '200',
        effectiveDate: '2010-01-15',
      })
      .expect(201);
    const after = dataOf<LedgerEntryDto[]>(
      await finance
        .get(`/api/v1/finance/ledger?customerId=${customerId}&currency=DJF&pageSize=100`)
        .expect(200),
    );
    expect(after.map((entry) => [entry.number, entry.unitsPerUsd, entry.amountUsd])).toEqual(
      before.map((entry) => [entry.number, entry.unitsPerUsd, entry.amountUsd]),
    );
    // New postings dated after the new rate use it.
    const conversion = dataOf<{ amountUsd: string | null }>(
      await finance
        .get('/api/v1/finance/conversion?currency=DJF&date=2010-03-10&amount=17700')
        .expect(200),
    );
    expect(usd(conversion.amountUsd)).toBe('88.50');
  });

  it('issues an invoice, records a partial then a full payment and generates the PDF', async () => {
    const containerOrder = dataOf<{ id: string }[]>(
      await finance
        .get(`/api/v1/orders?customerId=${customerId}&shipmentType=CONTAINER`)
        .expect(200),
    )[0];
    const invoice = dataOf<{ id: string; number: string; totalUsd: string; status: string }>(
      await finance
        .post('/api/v1/invoices', {
          customerId,
          orderId: containerOrder?.id,
          issueDate: '2010-03-06',
          lines: [{ description: 'Clearing services', quantity: '2', unitPriceUsd: '150' }],
        })
        .expect(201),
    );
    expect([usd(invoice.totalUsd), invoice.status]).toEqual(['300.00', 'ISSUED']);
    const balanceBefore = await balance('CUSTOMER', customerId);

    const pay = (amount: string, currency = 'USD') =>
      finance
        .multipart(`/api/v1/invoices/${invoice.id}/payments`, {
          fields: {
            payment: JSON.stringify({
              paymentDate: '2010-03-07',
              paymentMethod: 'CASH',
              currency,
              amount,
            }),
          },
        })
        .expect(201);
    await pay('12000', 'ETB'); // USD 100
    let detail = dataOf<{ status: string; paidUsd: string; outstandingUsd: string }>(
      await finance.get(`/api/v1/invoices/${invoice.id}`).expect(200),
    );
    expect([detail.status, usd(detail.paidUsd), usd(detail.outstandingUsd)]).toEqual([
      'PARTIALLY_PAID',
      '100.00',
      '200.00',
    ]);
    await pay('200');
    detail = dataOf(await finance.get(`/api/v1/invoices/${invoice.id}`).expect(200));
    expect([detail.status, usd(detail.outstandingUsd)]).toEqual(['PAID', '0.00']);
    expect(Number(await balance('CUSTOMER', customerId))).toBeCloseTo(
      Number(balanceBefore) + 300,
      2,
    );

    const file = await finance.download(`/api/v1/invoices/${invoice.id}/pdf`).expect(200);
    expect(file.headers['content-type']).toMatch(/application\/pdf/);
    expect((file.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('reconciles each balance with the whole ledger and with the transaction reports', async () => {
    for (const [accountType, id, report] of [
      ['CUSTOMER', customerId, `customer-transactions?customerId=${customerId}`],
      ['EMPLOYEE', employeeId, `employee-transactions?employeeId=${employeeId}`],
    ] as const) {
      const entries = dataOf<LedgerEntryDto[]>(
        await finance
          .get(
            `/api/v1/finance/ledger?${accountType === 'CUSTOMER' ? 'customerId' : 'employeeId'}=${id}&pageSize=100`,
          )
          .expect(200),
      );
      const ledgerBalance = sum(entries.map((entry) => entry.signedUsd));
      expect(usd(await balance(accountType, id))).toBe(ledgerBalance);

      const result = dataOf<TransactionReportDto>(
        await finance
          .get(`/api/v1/reports/${report}&from=${PERIOD.from}&to=${PERIOD.to}`)
          .expect(200),
      );
      expect(usd(result.openingBalanceUsd)).toBe('0.00');
      expect(result.reconciled).toBe(true);
      expect(usd(result.closingBalanceUsd)).toBe(ledgerBalance);
      expect(result.transactionCount).toBe(entries.length);
      expect(sum(result.periodTotals.map((total) => total.totalUsd))).toBe(ledgerBalance);
    }
  });

  it('computes the customer balance by hand from the journey: charges, operations, deposits, expense and payments', async () => {
    // Debits: bulk order 6,030 + container order 680 + operations 100 (bulk) + 100 + 100 + 50
    // + expense 75.50. Credits: deposits 1,000 + 200, invoice payments 300.
    const expected = (1000 + 200 + 300 - (6030 + 680 + 100 + 100 + 100 + 50 + 75.5)).toFixed(2);
    expect(usd(await balance('CUSTOMER', customerId))).toBe(expected);
    // Employee: advance 500 − operations paid 350 − fuel 25.
    expect(usd(await balance('EMPLOYEE', employeeId))).toBe((500 - 350 - 25).toFixed(2));
  });
});

describe('audit trail (scenario 13)', () => {
  it('shows actor, action, record and time for the journey’s sensitive actions', async () => {
    const username = `financedesk-${suffix.toLowerCase()}`;
    const events = dataOf<
      {
        action: string;
        entityType: string;
        entityId: string | null;
        occurredAt: string;
        actor: { username: string | null };
      }[]
    >(await admin.get(`/api/v1/audit-events?actor=${username}&pageSize=100`).expect(200));
    const actions = new Set(events.map((event) => event.action));
    for (const action of [
      'auth.login.succeeded',
      'auth.password.changed',
      'exchange-rate.recorded',
      'ledger.posted',
      'invoice.issued',
      'invoice.payment.recorded',
      'invoice.pdf.generated',
    ]) {
      expect(actions, action).toContain(action);
    }
    for (const event of events) {
      expect(event.actor.username).toBe(username);
      expect(Number.isNaN(Date.parse(event.occurredAt))).toBe(false);
      expect(event.entityType).not.toBe('');
    }
  });
});
