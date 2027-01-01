import { randomInt, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  type ApiClient,
  apiAs,
  createTestContext,
  createUser,
  type TestFile,
  WITH_FINANCE,
} from './helpers.js';

/**
 * Finding a file from a container number (client request 1): every list and
 * order picker, with and without the number's dashes, and not from a
 * container that was removed from the order.
 */
const { app, container } = createTestContext(WITH_FINANCE);
let admin: ApiClient;

/** The rate of this file is dated in 2005, so other test files never change it. */
const RATE_DATE = '2005-01-01';
const TX_DATE = '2005-01-20';
const ORDER_DATE = '2025-06-02';

interface Envelope<T> {
  data: T;
}
interface Row {
  id: string;
}
interface OrderOption extends Row {
  status: string;
  matchedContainer: string | null;
}
interface OrderDto extends Row {
  orderNumber: string;
  version: number;
  status: string;
  containers: {
    id: string;
    containerNumber: string;
    sealNumber: string;
    size: string;
    weightKg: string;
  }[];
}

let customerId: string;
let agentId: string;
let employeeId: string;
let expenseTypeId: string;

const pdf = (field: string): TestFile => ({
  field,
  content: Buffer.from(`%PDF-1.7\n% ${randomUUID()}\n%%EOF\n`),
});

/** "ZQXU-123456-7": invented, written with dashes and different in every call. */
const containerNumber = () =>
  `ZQXU-${String(randomInt(1_000_000)).padStart(6, '0')}-${String(randomInt(10))}`;
/** Ways a shipping line may write the same number. */
const spellings = (number: string) => [
  number,
  number.replace(/-/g, ''),
  number.replace(/-/g, ' ').toLowerCase(),
  // The first part only, without its dash.
  number.replace(/-/g, '').slice(0, 10),
];

async function create(path: string, body: object): Promise<Row> {
  return ((await admin.post(path, body).expect(201)).body as Envelope<Row>).data;
}

async function find<T extends Row = Row>(path: string, search: string): Promise<T[]> {
  const url = `${path}${path.includes('?') ? '&' : '?'}search=${encodeURIComponent(search)}`;
  return ((await admin.get(url).expect(200)).body as Envelope<T[]>).data;
}

const ids = (rows: readonly Row[]) => rows.map((row) => row.id).sort();

async function createOrder(numbers: readonly string[]): Promise<OrderDto> {
  const response = await admin
    .post('/api/v1/orders', {
      orderNumber: `BL-CS-${randomUUID().slice(0, 8).toUpperCase()}`,
      orderDate: ORDER_DATE,
      customerId,
      agentId,
      goodsDescription: 'Fertilizer',
      category: 'IMPORT',
      shipmentType: 'CONTAINER',
      containerPlan: { planned20ft: numbers.length, planned40ft: 0 },
      containers: numbers.map((number, index) => ({
        containerNumber: number,
        sealNumber: `SEAL-${String(index + 1)}`,
        size: 'FT20',
        weightKg: '19600',
      })),
    })
    .expect(201);
  return (response.body as Envelope<OrderDto>).data;
}

async function postOperation(orderId: string): Promise<Row> {
  const response = await admin
    .multipart('/api/v1/operations', {
      fields: {
        operation: JSON.stringify({
          orderId,
          operationType: 'FREE_ZONE_SHIPMENT',
          operationDate: TX_DATE,
          expenseTypeId,
          paidByEmployeeId: employeeId,
          supplierReference: 'SUP-1001',
          quantity: '1',
          unitCostDjf: '17700',
        }),
      },
      files: [pdf('invoiceAttachment')],
    })
    .expect(201);
  return (response.body as Envelope<Row>).data;
}

function commitWaybill(orderId: string, containerIds: readonly string[]): Promise<Row> {
  return create('/api/v1/waybills', {
    orderId,
    shipmentType: 'CONTAINER',
    containerIds,
    driverName: 'Abdi Hassan',
    vehiclePlate: 'DJ-4587',
    waybillDate: ORDER_DATE,
    checkpoint: 'PK12 Gate',
    finalDestination: 'Addis Ababa',
    inspectionLocation: 'GALAFI',
    weightKg: '19600',
    tariffDestinationUsd: '420',
    tariffReturnUsd: '90',
    goodsDescription: 'Fertilizer',
  });
}

beforeAll(async () => {
  admin = await apiAs(app, await createUser(container));
  const suffix = randomUUID().slice(0, 8);
  customerId = (
    await create('/api/v1/customers', {
      customerName: 'Hana Bekele',
      companyName: `Search Imports ${suffix}`,
      registrationDate: '2020-01-01',
    })
  ).id;
  agentId = (await create('/api/v1/agents', { name: `Search Agent ${suffix}` })).id;
  await create('/api/v1/exchange-rates', {
    currency: 'DJF',
    unitsPerUsd: '177',
    effectiveDate: RATE_DATE,
  });
  const department = await container.prisma.department.findFirstOrThrow({
    where: { code: 'OPERATION' },
  });
  employeeId = (
    await create('/api/v1/employees', {
      fullName: 'Mekdes Tadesse',
      hiredDate: '2020-01-01',
      departmentId: department.id,
    })
  ).id;
  expenseTypeId = (await create('/api/v1/expense-types', { name: `Search Clearance ${suffix}` }))
    .id;
});

afterAll(async () => {
  await container.dispose();
});

describe('find a file by container number', () => {
  it('finds the order and its operations, waybills, invoices and ledger entries', async () => {
    const [first, second] = [containerNumber(), containerNumber()];
    const order = await createOrder([first, second]);
    const other = await createOrder([containerNumber()]);
    const operation = await postOperation(order.id);
    await postOperation(other.id);
    const [one, two] = order.containers.map((row) => row.id);
    const shippedIn = new Map([
      [order.containers[0]?.containerNumber, (await commitWaybill(order.id, one ? [one] : [])).id],
      [order.containers[1]?.containerNumber, (await commitWaybill(order.id, two ? [two] : [])).id],
    ]);
    const invoice = await create('/api/v1/invoices', {
      customerId,
      orderId: order.id,
      issueDate: ORDER_DATE,
      lines: [{ description: 'Clearing', quantity: '1', unitPriceUsd: '100' }],
    });
    const entries = await container.prisma.ledgerTransaction.findMany({
      where: { orderId: order.id },
      select: { id: true },
    });
    // The order's charges, and the customer and employee side of the operation.
    expect(entries.length).toBeGreaterThanOrEqual(4);

    for (const number of [first, second]) {
      for (const search of spellings(number)) {
        expect(ids(await find('/api/v1/orders', search)), search).toEqual([order.id]);
        expect(ids(await find('/api/v1/operations', search)), search).toEqual([operation.id]);
        // A waybill is found by the containers it carries, not by the order's others.
        expect(ids(await find('/api/v1/waybills', search)), search).toEqual([
          shippedIn.get(number),
        ]);
        expect(ids(await find('/api/v1/invoices', search)), search).toEqual([invoice.id]);
        expect(ids(await find('/api/v1/finance/ledger?pageSize=100', search)), search).toEqual(
          ids(entries),
        );
      }
    }
  });

  it('finds the order in every picker and says which container matched', async () => {
    const [first, second] = [containerNumber(), containerNumber()];
    const order = await createOrder([first, second]);
    const pickers = [
      '/api/v1/operations/order-options',
      '/api/v1/waybills/order-options',
      '/api/v1/finance/order-options',
      `/api/v1/finance/order-options?customerId=${customerId}`,
    ];
    await postOperation(order.id);
    for (const picker of pickers) {
      for (const search of spellings(second)) {
        const found = await find<OrderOption>(picker, search);
        expect(found, `${picker} ${search}`).toEqual([
          expect.objectContaining({ id: order.id, matchedContainer: second }),
        ]);
      }
      // Found by its B/L number, or not searched at all: no container to show.
      const byNumber = await find<OrderOption>(picker, order.orderNumber);
      expect(byNumber).toEqual([expect.objectContaining({ id: order.id, matchedContainer: null })]);
      const all = ((await admin.get(picker).expect(200)).body as Envelope<OrderOption[]>).data;
      expect(all.length).toBeGreaterThan(0);
      expect(all.every((row) => row.matchedContainer === null)).toBe(true);
    }

    // Completed: Finance still finds it, the operation and waybill forms do not offer it.
    await commitWaybill(
      order.id,
      order.containers.map((row) => row.id),
    );
    expect(await find<OrderOption>('/api/v1/finance/order-options', first)).toEqual([
      expect.objectContaining({ id: order.id, status: 'COMPLETED', matchedContainer: first }),
    ]);
    expect(await find('/api/v1/operations/order-options', first)).toEqual([]);
    expect(await find('/api/v1/waybills/order-options', first)).toEqual([]);
    expect(ids(await find('/api/v1/operations/order-options?scope=all', first))).toEqual([
      order.id,
    ]);
  });

  it('no longer finds an order by a container removed from it', async () => {
    const [kept, removed] = [containerNumber(), containerNumber()];
    const created = await createOrder([kept, removed]);
    await postOperation(created.id);
    await create('/api/v1/invoices', {
      customerId,
      orderId: created.id,
      issueDate: ORDER_DATE,
      lines: [{ description: 'Clearing', quantity: '1', unitPriceUsd: '100' }],
    });
    const order = (
      (await admin.get(`/api/v1/orders/${created.id}`).expect(200)).body as Envelope<OrderDto>
    ).data;
    await admin
      .put(`/api/v1/orders/${order.id}`, {
        version: order.version,
        orderNumber: order.orderNumber,
        orderDate: ORDER_DATE,
        customerId,
        agentId,
        goodsDescription: 'Fertilizer',
        category: 'IMPORT',
        shipmentType: 'CONTAINER',
        containerPlan: { planned20ft: 2, planned40ft: 0 },
        containers: order.containers
          .filter((row) => row.containerNumber === kept)
          .map((row) => ({
            id: row.id,
            containerNumber: row.containerNumber,
            sealNumber: row.sealNumber,
            size: row.size,
            weightKg: row.weightKg,
          })),
      })
      .expect(200);

    for (const path of [
      '/api/v1/orders',
      '/api/v1/operations',
      '/api/v1/invoices',
      '/api/v1/finance/ledger',
      '/api/v1/operations/order-options',
      '/api/v1/waybills/order-options',
      '/api/v1/finance/order-options',
    ]) {
      for (const search of spellings(removed)) {
        expect(await find(path, search), `${path} ${search}`).toEqual([]);
      }
      expect((await find(path, kept)).length, path).toBeGreaterThan(0);
    }
  });

  it('does not match every container when a search has no letters or digits', async () => {
    await createOrder([containerNumber()]);
    for (const path of [
      '/api/v1/orders',
      '/api/v1/operations',
      '/api/v1/waybills',
      '/api/v1/invoices',
      '/api/v1/finance/ledger',
      '/api/v1/operations/order-options',
      '/api/v1/waybills/order-options',
      '/api/v1/finance/order-options',
    ]) {
      expect(await find(path, '- -'), path).toEqual([]);
      expect(await find(path, '%'), path).toEqual([]);
      // Only its "9" is a letter or digit of a container number.
      expect(await find(path, 'ሰላም 9'), path).toEqual([]);
    }
  });
});
