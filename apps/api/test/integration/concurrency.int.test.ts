import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type ApiClient, apiAs, createTestContext, createUser, WITH_REPORTS } from './helpers.js';

/**
 * Phase 9 duplicate submission and concurrent updates (spec 7.5, 12.3, ADR
 * 0011). Competing requests are fired together; exactly one may win, the
 * others are refused with a conflict or validation error, never a server
 * error, and the stored records stay consistent. Dates are in 2011.
 */
const { app, container } = createTestContext(WITH_REPORTS);

interface Envelope<T> {
  data: T;
}
interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
interface OrderDto {
  id: string;
  orderNumber: string;
  orderDate: string;
  status: string;
  version: number;
  goodsDescription: string;
  remarks: string | null;
  customer: { id: string };
  agent: { id: string };
  bulk: { quantity: string; quantityUnit: string; weightTons: string } | null;
  progress: { shipped: string; remaining: string };
  containers: { id: string }[];
}

const PARALLEL = 6;
const suffix = randomUUID().slice(0, 6).toUpperCase();
const pdf = () => Buffer.from(`%PDF-1.7\n% ${randomUUID()}\n%%EOF\n`);

let admin: ApiClient;
let second: ApiClient;
let customerId: string;
let customerInitials: string;
let agentId: string;
let employeeId: string;
let expenseTypeId: string;

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the envelope's type
const dataOf = <T>(response: { body: unknown }): T => (response.body as Envelope<T>).data;
const statuses = (responses: readonly { status: number }[]) =>
  responses.map((response) => response.status).sort();

async function createBulkOrder(quantity = '1000'): Promise<OrderDto> {
  return dataOf<OrderDto>(
    await admin
      .post('/api/v1/orders', {
        orderNumber: `BL-CC-${randomUUID().slice(0, 8).toUpperCase()}`,
        orderDate: '2011-02-01',
        customerId,
        agentId,
        goodsDescription: 'Bulk cement',
        category: 'IMPORT',
        shipmentType: 'BULK',
        bulk: { quantity, quantityUnit: 'MT', weightTons: quantity },
      })
      .expect(201),
  );
}

function postOperation(orderId: string, client: ApiClient = admin) {
  return client.multipart('/api/v1/operations', {
    fields: {
      operation: JSON.stringify({
        orderId,
        operationType: 'DIRECT_SHIPMENT',
        operationDate: '2011-02-05',
        expenseTypeId,
        paidByEmployeeId: employeeId,
        supplierReference: 'SUP-1001',
        quantity: '1',
        unitCostDjf: '17700',
      }),
    },
    files: [{ field: 'invoiceAttachment', content: pdf() }],
  });
}

const bulkWaybill = (orderId: string, quantity: string) => ({
  orderId,
  shipmentType: 'BULK',
  quantity,
  driverName: 'Abdi Hassan',
  vehiclePlate: 'DJ-4587',
  waybillDate: '2011-03-01',
  checkpoint: 'PK12 Gate',
  finalDestination: 'Addis Ababa',
  inspectionLocation: 'DEWELE',
  weightKg: '19600',
  tariffDestinationUsd: '420',
  goodsDescription: 'Bulk cement',
});

beforeAll(async () => {
  const adminUser = await createUser(container);
  admin = await apiAs(app, adminUser);
  second = await apiAs(app, await createUser(container));
  const customer = dataOf<{ id: string; initials: string }>(
    await admin
      .post('/api/v1/customers', {
        customerName: 'Concurrent Customer',
        companyName: `Concurrent Imports ${suffix}`,
        registrationDate: '2011-01-01',
      })
      .expect(201),
  );
  customerId = customer.id;
  customerInitials = customer.initials;
  agentId = dataOf<{ id: string }>(
    await admin.post('/api/v1/agents', { name: `Concurrent Agent ${suffix}` }).expect(201),
  ).id;
  const department = await container.prisma.department.findFirstOrThrow({
    where: { code: 'OPERATION' },
  });
  employeeId = dataOf<{ id: string }>(
    await admin
      .post('/api/v1/employees', {
        fullName: 'Concurrent Clerk',
        hiredDate: '2010-01-01',
        departmentId: department.id,
      })
      .expect(201),
  ).id;
  expenseTypeId = dataOf<{ id: string }>(
    await admin.post('/api/v1/expense-types', { name: `Concurrent Fees ${suffix}` }).expect(201),
  ).id;
  for (const [currency, unitsPerUsd] of [
    ['ETB', '130'],
    ['DJF', '177'],
  ] as const) {
    await admin
      .post('/api/v1/exchange-rates', { currency, unitsPerUsd, effectiveDate: '2011-01-01' })
      .expect(201);
  }
});

afterAll(async () => {
  await container.dispose();
});

describe('stale updates (spec 12.3: a stale update returns a conflict)', () => {
  it('lets one of two simultaneous order edits of the same version win and keeps its values', async () => {
    const order = await createBulkOrder();
    const edit = (client: ApiClient, goodsDescription: string) =>
      client.put(`/api/v1/orders/${order.id}`, {
        version: order.version,
        orderNumber: order.orderNumber,
        orderDate: order.orderDate,
        customerId,
        agentId,
        goodsDescription,
        category: 'IMPORT',
        shipmentType: 'BULK',
        bulk: { quantity: '1000', quantityUnit: 'MT', weightTons: '1000' },
      });
    const responses = await Promise.all([edit(admin, 'Cement A'), edit(second, 'Cement B')]);
    expect(statuses(responses)).toEqual([200, 409]);
    const loser = responses.find((response) => response.status === 409);
    expect((loser?.body as ErrorBody).error.code).toBe('VERSION_CONFLICT');
    const winner = dataOf<OrderDto>(
      responses.find((response) => response.status === 200) ?? { body: {} },
    );

    const stored = dataOf<OrderDto>(await admin.get(`/api/v1/orders/${order.id}`).expect(200));
    expect(stored.goodsDescription).toBe(winner.goodsDescription);
    expect(stored.version).toBe(order.version + 1);
    // A later save with the old version is still refused.
    await edit(admin, 'Cement C').expect(409);
  });

  it('refuses a stale master-record edit without overwriting the newer one', async () => {
    const customer = dataOf<{ id: string; version: number }>(
      await admin
        .post('/api/v1/customers', {
          customerName: 'Stale Check',
          companyName: `Stale Check ${suffix}`,
          registrationDate: '2011-01-01',
        })
        .expect(201),
    );
    const responses = await Promise.all(
      ['First Edit', 'Second Edit', 'Third Edit'].map((customerName, index) =>
        (index % 2 ? second : admin).patch(`/api/v1/customers/${customer.id}`, {
          version: customer.version,
          customerName,
        }),
      ),
    );
    expect(statuses(responses)).toEqual([200, 409, 409]);
    const winner = dataOf<{ customerName: string }>(
      responses.find((response) => response.status === 200) ?? { body: {} },
    );
    const stored = dataOf<{ customerName: string; version: number }>(
      await admin.get(`/api/v1/customers/${customer.id}`).expect(200),
    );
    expect(stored).toMatchObject({
      customerName: winner.customerName,
      version: customer.version + 1,
    });
  });

  it('refuses a stale permission change of a department', async () => {
    const department = dataOf<{ id: string; version: number }>(
      await admin.post('/api/v1/departments', { name: `Concurrent Desk ${suffix}` }).expect(201),
    );
    const responses = await Promise.all(
      [['agents.view'], ['customers.view']].map((permissionCodes) =>
        admin.put(`/api/v1/departments/${department.id}/permissions`, {
          version: department.version,
          permissionCodes,
        }),
      ),
    );
    expect(statuses(responses)).toEqual([200, 409]);
  });
});

describe('duplicate submissions (spec 7.5)', () => {
  it('creates one order when the same Order Number is submitted several times at once', async () => {
    const orderNumber = `BL-DUP-${randomUUID().slice(0, 8).toUpperCase()}`;
    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, () =>
        admin.post('/api/v1/orders', {
          orderNumber,
          orderDate: '2011-02-01',
          customerId,
          agentId,
          goodsDescription: 'Bulk cement',
          category: 'IMPORT',
          shipmentType: 'BULK',
          bulk: { quantity: '10', quantityUnit: 'MT', weightTons: '10' },
        }),
      ),
    );
    expect(statuses(responses)).toEqual([201, ...Array<number>(PARALLEL - 1).fill(409)]);
    const stored = await container.prisma.order.count({ where: { orderNumber } });
    expect(stored).toBe(1);
  });

  it('gives customers saved at the same time different initials', async () => {
    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, (_, index) =>
        admin.post('/api/v1/customers', {
          customerName: `Duplicate ${String(index)}`,
          companyName: `Duplicate Co ${suffix} ${String(index)}`,
          registrationDate: '2011-01-01',
        }),
      ),
    );
    expect(statuses(responses)).toEqual(Array<number>(PARALLEL).fill(201));
    const given = responses.map((response) => dataOf<{ initials: string }>(response).initials);
    expect(new Set(given).size).toBe(PARALLEL);
  });

  it('posts one deposit for a repeated Idempotency-Key sent in parallel', async () => {
    const key = randomUUID();
    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, () =>
        admin.multipart('/api/v1/finance/deposits', {
          headers: { 'Idempotency-Key': key },
          fields: {
            deposit: JSON.stringify({
              accountType: 'CUSTOMER',
              accountId: customerId,
              transactionDate: '2011-02-10',
              paymentMethod: 'CASH',
              currency: 'USD',
              amount: '10',
              remarks: 'Double click',
            }),
          },
        }),
      ),
    );
    for (const response of responses) expect([200, 201, 409]).toContain(response.status);
    const created = new Set(
      responses
        .filter((response) => response.status < 300)
        .map((response) => dataOf<{ id: string }>(response).id),
    );
    expect(created.size).toBe(1);
    const deposits = await container.prisma.ledgerTransaction.count({
      where: { customerId, kind: 'DEPOSIT', remarks: 'Double click' },
    });
    expect(deposits).toBe(1);
  });
});

describe('concurrent allocation and numbering (spec 7.5, 12.3)', () => {
  it('gives simultaneous operations of one customer distinct consecutive File Numbers', async () => {
    const order = await createBulkOrder();
    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, (_, index) =>
        postOperation(order.id, index % 2 ? second : admin),
      ),
    );
    expect(statuses(responses)).toEqual(Array<number>(PARALLEL).fill(201));
    const numbers = responses
      .map((response) => Number(dataOf<{ fileNumber: string }>(response).fileNumber.slice(-6)))
      .sort((a, b) => a - b);
    expect(new Set(numbers).size).toBe(PARALLEL);
    expect(numbers.at(-1)! - numbers[0]!).toBe(PARALLEL - 1);
    const stored = await container.prisma.operation.findMany({
      where: { orderId: order.id },
      select: { fileNumber: true },
    });
    expect(stored.every((row) => row.fileNumber.startsWith(`${customerInitials}-`))).toBe(true);
    // The order moved to Processing exactly once.
    const detail = dataOf<{ statusHistory: { toStatus: string }[] }>(
      await admin.get(`/api/v1/orders/${order.id}`).expect(200),
    );
    expect(detail.statusHistory.map((change) => change.toStatus)).toEqual([
      'PENDING',
      'PROCESSING',
    ]);
  });

  it('never ships more than the bulk quantity when waybills compete for the remainder', async () => {
    const order = await createBulkOrder('1000');
    await postOperation(order.id).expect(201);
    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, (_, index) =>
        (index % 2 ? second : admin).post('/api/v1/waybills', bulkWaybill(order.id, '300')),
      ),
    );
    const created = responses.filter((response) => response.status === 201);
    expect(created).toHaveLength(3);
    for (const response of responses.filter((entry) => entry.status !== 201)) {
      expect([409, 422]).toContain(response.status);
    }
    const stored = dataOf<OrderDto>(await admin.get(`/api/v1/orders/${order.id}`).expect(200));
    expect(Number(stored.progress.shipped)).toBe(900);
    expect(Number(stored.progress.remaining)).toBe(100);
    expect(stored.status).toBe('PARTIALLY_SHIPPED');
  });

  it('puts a container on one waybill only when two waybills claim it at once', async () => {
    const order = dataOf<OrderDto>(
      await admin
        .post('/api/v1/orders', {
          orderNumber: `BL-CC-CTR-${randomUUID().slice(0, 8).toUpperCase()}`,
          orderDate: '2011-02-01',
          customerId,
          agentId,
          goodsDescription: 'Fertilizer',
          category: 'IMPORT',
          shipmentType: 'CONTAINER',
          containerPlan: { planned20ft: 1, planned40ft: 0 },
          containers: [
            {
              containerNumber: `CCRU${randomUUID().replace(/\D/g, '').padEnd(7, '3').slice(0, 7)}`,
              sealNumber: 'S-1',
              size: 'FT20',
              weightKg: '19600',
            },
          ],
        })
        .expect(201),
    );
    await postOperation(order.id).expect(201);
    const containerId = order.containers[0]?.id ?? '';
    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, (_, index) =>
        (index % 2 ? second : admin).post('/api/v1/waybills', {
          ...bulkWaybill(order.id, '1'),
          shipmentType: 'CONTAINER',
          quantity: undefined,
          containerIds: [containerId],
          tariffReturnUsd: '90',
          goodsDescription: 'Fertilizer',
        }),
      ),
    );
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    for (const response of responses.filter((entry) => entry.status !== 201)) {
      expect([409, 422]).toContain(response.status);
    }
    const lines = await container.prisma.waybillLine.count({
      where: { containerId, releasedAt: null },
    });
    expect(lines).toBe(1);
  });

  it('keeps the balance equal to the ledger after simultaneous postings to one account', async () => {
    const employee = employeeId;
    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, (_, index) =>
        (index % 2 ? second : admin).multipart('/api/v1/finance/deposits', {
          fields: {
            deposit: JSON.stringify({
              accountType: 'EMPLOYEE',
              accountId: employee,
              transactionDate: '2011-02-11',
              paymentMethod: 'CASH',
              currency: 'ETB',
              amount: '1300',
              remarks: `Advance ${String(index)}`,
            }),
          },
        }),
      ),
    );
    expect(statuses(responses)).toEqual(Array<number>(PARALLEL).fill(201));
    const account = dataOf<{ balanceUsd: string }>(
      await admin.get(`/api/v1/finance/accounts/EMPLOYEE/${employee}`).expect(200),
    );
    const entries = dataOf<{ signedUsd: string }[]>(
      await admin.get(`/api/v1/finance/ledger?employeeId=${employee}&pageSize=100`).expect(200),
    );
    const ledger = entries.reduce((total, entry) => total + Number(entry.signedUsd), 0);
    expect(Number(account.balanceUsd)).toBeCloseTo(ledger, 4);
    // Each deposit is USD 10; the operations of this file debited USD 100 each.
    const numbers = await container.prisma.ledgerTransaction.findMany({
      where: { employeeId: employee },
      select: { number: true },
    });
    expect(new Set(numbers.map((row) => row.number)).size).toBe(numbers.length);
  });
});
