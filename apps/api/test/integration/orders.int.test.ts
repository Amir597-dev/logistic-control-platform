import { randomInt, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { businessToday } from '../../src/lib/dates.js';
import {
  type ApiClient,
  apiAs,
  createDepartmentWith,
  createTestContext,
  createUser,
  shipWholeOrder,
  type TestUser,
  WITH_ORDERS,
} from './helpers.js';

const { app, container } = createTestContext(WITH_ORDERS);
let admin: ApiClient;
let adminUser: TestUser;
let today: string;

/**
 * Charge rates recorded by other test files take effect today or later, so a
 * past order date always prices with the client's initial rates: USD 30 File
 * Cost, 250 per 20-foot and 400 per 40-foot container, 6 per bulk ton.
 */
const PAST_DATE = '2025-06-02';

interface Envelope<T> {
  data: T;
  meta: { requestId: string; page?: number; pageSize?: number; total?: number };
}
interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
interface ChargeLineDto {
  kind: string;
  quantity: string;
  rateUsd: string;
  amountUsd: string;
  rateEffectiveDate: string;
}
interface ContainerDto {
  id: string;
  containerNumber: string;
  sealNumber: string;
  size: 'FT20' | 'FT40';
  weightKg: string;
  waybillNumber: string | null;
  waybillId: string | null;
}
interface OrderDto {
  id: string;
  orderNumber: string;
  orderDate: string;
  status: string;
  category: string | null;
  atdRtaOperation: string | null;
  eslOperation: string | null;
  partialShipment: boolean | null;
  shipmentType: 'BULK' | 'CONTAINER';
  customer: { id: string; code: string; companyName: string };
  agent: { id: string; name: string };
  bulk: { quantity: string; quantityUnit: string; weightTons: string } | null;
  containerPlan: { planned20ft: number; planned40ft: number } | null;
  progress: { unit: string; planned: string; shipped: string; remaining: string };
  chargesTotalUsd: string;
  version: number;
  remarks: string | null;
  editable: { order: boolean; orderNumber: boolean; customer: boolean; shipmentType: boolean };
  containers: ContainerDto[];
  charges: { lines: ChargeLineDto[]; totalUsd: string };
  statusHistory: {
    fromStatus: string | null;
    toStatus: string;
    changedBy: { id: string } | null;
  }[];
  createdBy: { id: string; displayName: string };
  updatedBy: { id: string; displayName: string };
}

const uniqueOrderNumber = () => `BL-IT-${randomUUID().slice(0, 8).toUpperCase()}`;
/** Four letters and seven digits, shown with dashes like the templates (TSTU-123456-7). */
const uniqueContainer = () => {
  const digits = String(randomInt(1_000_000, 10_000_000));
  return `TSTU-${digits.slice(0, 6)}-${digits.slice(6)}`;
};

async function createCustomer(client: ApiClient = admin): Promise<{ id: string; version: number }> {
  const response = await client
    .post('/api/v1/customers', {
      customerName: 'Almaz Bekele',
      companyName: `EthioAgri Imports ${randomUUID().slice(0, 8)}`,
      registrationDate: today,
    })
    .expect(201);
  return (response.body as Envelope<{ id: string; version: number }>).data;
}

async function createAgent(
  client: ApiClient = admin,
): Promise<{ id: string; version: number; name: string }> {
  const response = await client
    .post('/api/v1/agents', { name: `Horn Logistics ${randomUUID().slice(0, 8)}` })
    .expect(201);
  return (response.body as Envelope<{ id: string; version: number; name: string }>).data;
}

let customerId: string;
let agentId: string;

function bulkOrder(overrides: Record<string, unknown> = {}) {
  return {
    orderNumber: uniqueOrderNumber(),
    orderDate: PAST_DATE,
    customerId,
    agentId,
    goodsDescription: 'Bulk Cement',
    category: 'IMPORT',
    remarks: 'Portland cement - keep dry',
    shipmentType: 'BULK',
    bulk: { quantity: '1,000', quantityUnit: 'MT', weightTons: '1000.5' },
    ...overrides,
  };
}

function containerOrder(overrides: Record<string, unknown> = {}) {
  return {
    orderNumber: uniqueOrderNumber(),
    orderDate: PAST_DATE,
    customerId,
    agentId,
    goodsDescription: 'Fertilizer',
    category: 'IMPORT',
    shipmentType: 'CONTAINER',
    containerPlan: { planned20ft: 2, planned40ft: 1 },
    containers: [
      {
        containerNumber: uniqueContainer(),
        sealNumber: 'SEAL-88241',
        size: 'FT20',
        weightKg: '18500',
      },
      {
        containerNumber: uniqueContainer(),
        sealNumber: 'SEAL-88242',
        size: 'FT40',
        weightKg: '21800.5',
      },
    ],
    ...overrides,
  };
}

async function create(body: object, client: ApiClient = admin): Promise<OrderDto> {
  const response = await client.post('/api/v1/orders', body).expect(201);
  return (response.body as Envelope<OrderDto>).data;
}

async function read(id: string): Promise<OrderDto> {
  return ((await admin.get(`/api/v1/orders/${id}`).expect(200)).body as Envelope<OrderDto>).data;
}

/** The body that saves `order` unchanged, for update tests to modify. */
function updateBody(order: OrderDto, overrides: Record<string, unknown> = {}) {
  const base = {
    version: order.version,
    orderNumber: order.orderNumber,
    orderDate: order.orderDate,
    customerId: order.customer.id,
    agentId: order.agent.id,
    goodsDescription: 'Fertilizer',
    remarks: order.remarks,
    category: order.category,
    atdRtaOperation: order.atdRtaOperation,
    eslOperation: order.eslOperation,
    partialShipment: order.partialShipment,
  };
  const shipment =
    order.shipmentType === 'BULK'
      ? { shipmentType: 'BULK', bulk: order.bulk }
      : {
          shipmentType: 'CONTAINER',
          containerPlan: order.containerPlan,
          containers: order.containers.map(
            ({ waybillNumber: _waybill, waybillId: _waybillId, ...rest }) => rest,
          ),
        };
  return { ...base, ...shipment, ...overrides };
}

/**
 * Moves an order along the state machine as a posted operation does. The
 * orders_check_write trigger accepts only the transitions of spec 5.1.
 */
async function advance(orderId: string, statuses: readonly string[]): Promise<void> {
  for (const status of statuses) {
    await container.prisma.order.update({
      where: { id: orderId },
      data: { status: status as 'PROCESSING', version: { increment: 1 } },
    });
  }
}

/** Completes an order with one waybill of everything (Phase 6). */
const complete = (orderId: string) => shipWholeOrder(container, orderId, adminUser);

const linesByKind = (order: OrderDto) =>
  Object.fromEntries(order.charges.lines.map((line) => [line.kind, line]));

beforeAll(async () => {
  adminUser = await createUser(container);
  admin = await apiAs(app, adminUser);
  today = businessToday(container.clock);
  customerId = (await createCustomer()).id;
  agentId = (await createAgent()).id;
});

afterAll(async () => {
  await container.dispose();
});

describe('module flag and permissions', () => {
  it('answers 404 for order routes while the module is switched off', async () => {
    const disabled = createTestContext({ ENABLED_MODULES: 'identity,master-data' });
    try {
      const client = await apiAs(disabled.app, await createUser(disabled.container));
      await client.get('/api/v1/orders').expect(404);
      await client.post('/api/v1/orders', bulkOrder()).expect(404);
      await client.get('/api/v1/customers').expect(200);
    } finally {
      await disabled.container.dispose();
    }
  });

  it('requires orders.view to read and orders.manage to write', async () => {
    const viewer = await apiAs(
      app,
      await createUser(container, {
        departmentCode: await createDepartmentWith(container, ['orders.view']),
      }),
    );
    await viewer.get('/api/v1/orders').expect(200);
    await viewer.get('/api/v1/orders/agent-options').expect(200);
    await viewer.post('/api/v1/orders', bulkOrder()).expect(403);
    await viewer
      .get(`/api/v1/orders/charge-preview?orderDate=${PAST_DATE}&shipmentType=BULK`)
      .expect(403);

    const outsider = await apiAs(
      app,
      await createUser(container, { departmentCode: await createDepartmentWith(container, []) }),
    );
    await outsider.get('/api/v1/orders').expect(403);
    await outsider.get('/api/v1/orders/customer-options').expect(403);
  });
});

describe('creating orders (ORD 01-05, OPS 06)', () => {
  it('creates a Pending bulk order with File Cost and USD 6 per ton, history and audit', async () => {
    const order = await create(bulkOrder());
    expect(order.status).toBe('PENDING');
    expect(order.bulk).toEqual({
      quantity: '1000.0000',
      quantityUnit: 'MT',
      weightTons: '1000.500',
    });
    expect(order.containerPlan).toBeNull();
    expect(order.progress).toEqual({
      unit: 'MT',
      planned: '1000.0000',
      shipped: '0.0000',
      remaining: '1000.0000',
    });
    expect(order.charges.lines).toEqual([
      {
        kind: 'FILE_COST',
        quantity: '1.0000',
        rateUsd: '30.0000',
        amountUsd: '30.0000',
        rateEffectiveDate: '2000-01-01',
      },
      {
        kind: 'SERVICE_CHARGE_BULK_TON',
        quantity: '1000.5000',
        rateUsd: '6.0000',
        amountUsd: '6003.0000',
        rateEffectiveDate: '2000-01-01',
      },
    ]);
    expect(order.charges.totalUsd).toBe('6033.0000');
    expect(order.chargesTotalUsd).toBe('6033.0000');
    expect(order.statusHistory).toEqual([
      expect.objectContaining({ fromStatus: null, toStatus: 'PENDING' }),
    ]);
    expect(order.editable).toEqual({
      order: true,
      orderNumber: true,
      customer: true,
      shipmentType: true,
      shipmentTotals: true,
    });

    const event = await container.prisma.auditEvent.findFirst({
      where: { action: 'order.created', entityId: order.id },
    });
    expect(event?.changes).toMatchObject({
      orderNumber: { from: null, to: order.orderNumber },
      bulkWeightTons: { from: null, to: '1000.5' },
    });
    expect(event?.metadata).toMatchObject({ chargesTotalUsd: '6033.0000' });
  });

  it('creates a container order charged per planned container, with containers recorded later', async () => {
    const order = await create(containerOrder());
    expect(order.containerPlan).toEqual({ planned20ft: 2, planned40ft: 1 });
    expect(order.containers.map((row) => row.size)).toEqual(['FT20', 'FT40']);
    expect(order.containers[1]?.weightKg).toBe('21800.5000');
    expect(order.progress).toEqual({
      unit: 'CONTAINER',
      planned: '3',
      shipped: '0',
      remaining: '3',
    });
    const lines = linesByKind(order);
    expect(lines.SERVICE_CHARGE_20FT).toMatchObject({ quantity: '2.0000', amountUsd: '500.0000' });
    expect(lines.SERVICE_CHARGE_40FT).toMatchObject({ quantity: '1.0000', amountUsd: '400.0000' });
    expect(order.charges.totalUsd).toBe('930.0000');
  });

  it('leaves out the Service Charge line of a size with no planned containers', async () => {
    const order = await create(
      containerOrder({ containerPlan: { planned20ft: 2, planned40ft: 0 }, containers: [] }),
    );
    expect(order.charges.lines.map((line) => line.kind)).toEqual([
      'FILE_COST',
      'SERVICE_CHARGE_20FT',
    ]);
    expect(order.charges.totalUsd).toBe('530.0000');
  });

  it('normalises the order number and rejects duplicates ignoring case and spacing', async () => {
    const number = uniqueOrderNumber();
    const order = await create(bulkOrder({ orderNumber: `  ${number.toLowerCase()} ` }));
    expect(order.orderNumber).toBe(number);

    const response = await admin
      .post('/api/v1/orders', bulkOrder({ orderNumber: number }))
      .expect(409);
    const body = response.body as ErrorBody;
    expect(body.error.code).toBe('CONFLICT');
    expect(body.error.fields?.orderNumber).toBe(
      'This B/L number already exists. Enter a unique Order Number.',
    );

    const availability = (
      await admin
        .get(`/api/v1/orders/number-availability?orderNumber=${number.toLowerCase()}`)
        .expect(200)
    ).body as Envelope<{ available: boolean }>;
    expect(availability.data.available).toBe(false);
    const own = (
      await admin
        .get(`/api/v1/orders/number-availability?orderNumber=${number}&exceptId=${order.id}`)
        .expect(200)
    ).body as Envelope<{ available: boolean }>;
    expect(own.data.available).toBe(true);
  });

  it('lets the database decide between two simultaneous orders with the same number', async () => {
    const number = uniqueOrderNumber();
    const results = await Promise.all([
      admin.post('/api/v1/orders', bulkOrder({ orderNumber: number })),
      admin.post('/api/v1/orders', bulkOrder({ orderNumber: number })),
    ]);
    expect(results.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await container.prisma.order.count({ where: { orderNumber: number } })).toBe(1);
  });

  it('rejects mixed detail structures and invalid shipment details (ORD 03, ORD 04)', async () => {
    const mixed = await admin
      .post('/api/v1/orders', bulkOrder({ containerPlan: { planned20ft: 1, planned40ft: 0 } }))
      .expect(422);
    expect((mixed.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');

    const negative = await admin
      .post(
        '/api/v1/orders',
        bulkOrder({ bulk: { quantity: '0', quantityUnit: 'MT', weightTons: '1.2345' } }),
      )
      .expect(422);
    expect(Object.keys((negative.body as ErrorBody).error.fields ?? {})).toEqual(
      expect.arrayContaining(['bulk.quantity', 'bulk.weightTons']),
    );

    const nothingPlanned = await admin
      .post(
        '/api/v1/orders',
        containerOrder({ containerPlan: { planned20ft: 0, planned40ft: 0 }, containers: [] }),
      )
      .expect(422);
    expect((nothingPlanned.body as ErrorBody).error.fields?.['containerPlan.planned20ft']).toBe(
      'Plan at least one container',
    );
  });

  it('never accepts more actual containers of a size than planned, or one container twice (ORD 05)', async () => {
    const number = uniqueContainer();
    const overPlan = await admin
      .post(
        '/api/v1/orders',
        containerOrder({
          containerPlan: { planned20ft: 1, planned40ft: 1 },
          containers: [
            {
              containerNumber: uniqueContainer(),
              sealNumber: 'S1',
              size: 'FT20',
              weightKg: '1000',
            },
            {
              containerNumber: uniqueContainer(),
              sealNumber: 'S2',
              size: 'FT20',
              weightKg: '1000',
            },
          ],
        }),
      )
      .expect(422);
    expect((overPlan.body as ErrorBody).error.fields?.['containers.1.size']).toBe(
      'More 20 ft containers than planned',
    );

    const twice = await admin
      .post(
        '/api/v1/orders',
        containerOrder({
          containers: [
            { containerNumber: number, sealNumber: 'S1', size: 'FT20', weightKg: '1000' },
            {
              containerNumber: number.replace(/-/g, ' '),
              sealNumber: 'S2',
              size: 'FT20',
              weightKg: '1000',
            },
          ],
        }),
      )
      .expect(422);
    expect((twice.body as ErrorBody).error.fields?.['containers.1.containerNumber']).toBe(
      'Already entered in row 1',
    );
  });

  it('keeps a container on one open order at a time and frees it when that order is Completed', async () => {
    const number = uniqueContainer();
    const first = await create(
      containerOrder({
        containerPlan: { planned20ft: 1, planned40ft: 0 },
        containers: [{ containerNumber: number, sealNumber: 'S1', size: 'FT20', weightKg: '1000' }],
      }),
    );
    // The same letters and digits written differently are the same container.
    const clash = await admin
      .post(
        '/api/v1/orders',
        containerOrder({
          containers: [
            {
              containerNumber: number.replace(/-/g, ''),
              sealNumber: 'S9',
              size: 'FT40',
              weightKg: '1000',
            },
          ],
        }),
      )
      .expect(409);
    expect((clash.body as ErrorBody).error.fields?.['containers.0.containerNumber']).toBe(
      `Already on open order ${first.orderNumber}`,
    );

    await complete(first.id);
    const reused = await create(
      containerOrder({
        containers: [{ containerNumber: number, sealNumber: 'S9', size: 'FT20', weightKg: '1000' }],
      }),
    );
    expect(reused.containers[0]?.containerNumber).toBe(number);
  });

  it('lets the database decide between two simultaneous orders with the same container', async () => {
    const number = uniqueContainer();
    const body = () =>
      containerOrder({
        containers: [{ containerNumber: number, sealNumber: 'S1', size: 'FT20', weightKg: '1000' }],
      });
    const results = await Promise.all([
      admin.post('/api/v1/orders', body()),
      admin.post('/api/v1/orders', body()),
    ]);
    expect(results.map((response) => response.status).sort()).toEqual([201, 409]);
    const refused = results.find((response) => response.status === 409);
    expect((refused?.body as ErrorBody).error.fields?.['containers.0.containerNumber']).toMatch(
      /^Already on open order /,
    );
  });

  it('refuses archived or unknown customers and agents, and future order dates (ORD 02)', async () => {
    const archivedCustomer = await createCustomer();
    await admin
      .post(`/api/v1/customers/${archivedCustomer.id}/archive`, {
        version: archivedCustomer.version,
      })
      .expect(200);
    const customerResponse = await admin
      .post('/api/v1/orders', bulkOrder({ customerId: archivedCustomer.id }))
      .expect(422);
    expect((customerResponse.body as ErrorBody).error.fields?.customerId).toMatch(/archived/);

    const agentResponse = await admin
      .post('/api/v1/orders', bulkOrder({ agentId: randomUUID() }))
      .expect(422);
    expect((agentResponse.body as ErrorBody).error.fields?.agentId).toBe(
      'Select an existing agent',
    );

    const tomorrow = new Date(`${today}T00:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const future = await admin
      .post('/api/v1/orders', bulkOrder({ orderDate: tomorrow.toISOString().slice(0, 10) }))
      .expect(422);
    expect((future.body as ErrorBody).error.fields?.orderDate).toBe(
      'The order date cannot be in the future',
    );
  });

  it('prices an order with the rates in force on its order date', async () => {
    const order = await create(containerOrder({ orderDate: today, containers: [] }));
    const current = (
      (await admin.get('/api/v1/order-charge-rates/current').expect(200)).body as Envelope<{
        rates: { kind: string; current: { amountUsd: string; effectiveDate: string } }[];
      }>
    ).data.rates;
    const inForce = Object.fromEntries(current.map((rate) => [rate.kind, rate.current]));
    for (const line of order.charges.lines) {
      expect(line.rateUsd).toBe(inForce[line.kind]?.amountUsd);
      expect(line.rateEffectiveDate).toBe(inForce[line.kind]?.effectiveDate);
    }

    const preview = (
      (
        await admin
          .get(
            `/api/v1/orders/charge-preview?orderDate=${PAST_DATE}&shipmentType=CONTAINER&planned20ft=2&planned40ft=1`,
          )
          .expect(200)
      ).body as Envelope<{ totalUsd: string }>
    ).data;
    expect(preview.totalUsd).toBe('930.0000');
  });
});

describe('updating orders (ORD 08-10)', () => {
  it('refuses a stale version (ORD 09)', async () => {
    const order = await create(bulkOrder());
    await admin
      .put(`/api/v1/orders/${order.id}`, updateBody(order, { goodsDescription: 'Clinker' }))
      .expect(200);
    const stale = await admin
      .put(`/api/v1/orders/${order.id}`, updateBody(order, { goodsDescription: 'Gypsum' }))
      .expect(409);
    expect((stale.body as ErrorBody).error.code).toBe('VERSION_CONFLICT');
    const latest = await read(order.id);
    expect(latest.version).toBe(order.version + 1);
    expect(latest.updatedBy.id).toBe(order.createdBy.id);
  });

  it('recalculates the charges, superseding only the lines that changed, and audits it', async () => {
    const order = await create(containerOrder({ containers: [] }));
    const before = await container.prisma.orderCharge.findMany({ where: { orderId: order.id } });
    const updated = (
      (
        await admin
          .put(
            `/api/v1/orders/${order.id}`,
            updateBody(order, { containerPlan: { planned20ft: 3, planned40ft: 0 } }),
          )
          .expect(200)
      ).body as Envelope<OrderDto>
    ).data;
    expect(updated.charges.lines.map((line) => [line.kind, line.amountUsd])).toEqual([
      ['FILE_COST', '30.0000'],
      ['SERVICE_CHARGE_20FT', '750.0000'],
    ]);
    expect(updated.charges.totalUsd).toBe('780.0000');

    const after = await container.prisma.orderCharge.findMany({ where: { orderId: order.id } });
    const fileCost = before.find((row) => row.kind === 'FILE_COST');
    expect(after.find((row) => row.id === fileCost?.id)?.supersededAt).toBeNull();
    expect(
      after
        .filter((row) => row.supersededAt !== null)
        .map((row) => row.kind)
        .sort(),
    ).toEqual(['SERVICE_CHARGE_20FT', 'SERVICE_CHARGE_40FT']);
    expect(after).toHaveLength(4);

    const event = await container.prisma.auditEvent.findFirst({
      where: { action: 'order.charges.recalculated', entityId: order.id },
    });
    expect(event?.changes).toEqual({ chargesTotalUsd: { from: '930.0000', to: '780.0000' } });
  });

  it('re-prices with the rates of a new order date', async () => {
    const order = await create(containerOrder({ orderDate: today, containers: [] }));
    const updated = (
      (
        await admin
          .put(`/api/v1/orders/${order.id}`, updateBody(order, { orderDate: PAST_DATE }))
          .expect(200)
      ).body as Envelope<OrderDto>
    ).data;
    expect(linesByKind(updated).SERVICE_CHARGE_20FT).toMatchObject({
      rateUsd: '250.0000',
      rateEffectiveDate: '2000-01-01',
    });
  });

  it('adds, changes, swaps and removes containers, keeping removed ones as history', async () => {
    const order = await create(containerOrder());
    const [first, second] = order.containers.map(
      ({ waybillNumber: _waybill, waybillId: _waybillId, ...rest }) => rest,
    );
    if (!first || !second) throw new Error('expected two containers');
    const added = uniqueContainer();
    const body = updateBody(order, {
      containers: [
        // The 20-foot and 40-foot rows swap numbers.
        { ...first, containerNumber: second.containerNumber, weightKg: '19000' },
        { ...second, containerNumber: first.containerNumber },
        { containerNumber: added, sealNumber: 'SEAL-3', size: 'FT20', weightKg: '17000' },
      ],
    });
    const updated = (
      (await admin.put(`/api/v1/orders/${order.id}`, body).expect(200)).body as Envelope<OrderDto>
    ).data;
    expect(
      updated.containers.map((row) => [row.containerNumber, row.size, row.weightKg]).sort(),
    ).toEqual(
      [
        [second.containerNumber, 'FT20', '19000.0000'],
        [first.containerNumber, 'FT40', '21800.5000'],
        [added, 'FT20', '17000.0000'],
      ].sort(),
    );

    const removal = (
      (
        await admin
          .put(
            `/api/v1/orders/${order.id}`,
            updateBody(updated, {
              containers: updated.containers
                .slice(0, 1)
                .map(({ waybillNumber: _w, waybillId: _id, ...rest }) => rest),
            }),
          )
          .expect(200)
      ).body as Envelope<OrderDto>
    ).data;
    expect(removal.containers).toHaveLength(1);
    const rows = await container.prisma.orderContainer.findMany({ where: { orderId: order.id } });
    expect(rows.filter((row) => row.removedAt === null)).toHaveLength(1);
    expect(rows.length).toBeGreaterThanOrEqual(4);
  });

  it('refuses a container id that is not on the order', async () => {
    const order = await create(containerOrder());
    const other = await create(containerOrder());
    const foreign = other.containers[0];
    if (!foreign) throw new Error('expected a container');
    const response = await admin
      .put(
        `/api/v1/orders/${order.id}`,
        updateBody(order, {
          containers: [
            {
              ...foreign,
              waybillNumber: undefined,
              waybillId: undefined,
              containerNumber: uniqueContainer(),
            },
          ],
        }),
      )
      .expect(422);
    expect((response.body as ErrorBody).error.fields?.['containers.0.id']).toMatch(
      /no longer on the order/,
    );
  });

  it('switches a Pending order from containers to bulk and re-prices it', async () => {
    const order = await create(containerOrder());
    const updated = (
      (
        await admin
          .put(
            `/api/v1/orders/${order.id}`,
            updateBody(order, {
              shipmentType: 'BULK',
              containerPlan: undefined,
              containers: undefined,
              bulk: { quantity: '20', quantityUnit: 'BAG', weightTons: '2.125' },
            }),
          )
          .expect(200)
      ).body as Envelope<OrderDto>
    ).data;
    expect(updated.shipmentType).toBe('BULK');
    expect(updated.containers).toEqual([]);
    expect(linesByKind(updated).SERVICE_CHARGE_BULK_TON).toMatchObject({
      quantity: '2.1250',
      amountUsd: '12.7500',
    });
    expect(updated.charges.totalUsd).toBe('42.7500');
  });

  it('allows the order number, customer and shipment type to change only while Pending', async () => {
    const order = await create(bulkOrder());
    const renamed = (
      (
        await admin
          .put(
            `/api/v1/orders/${order.id}`,
            updateBody(order, { orderNumber: uniqueOrderNumber() }),
          )
          .expect(200)
      ).body as Envelope<OrderDto>
    ).data;

    await advance(order.id, ['PROCESSING']);
    const processing = await read(order.id);
    expect(processing.editable).toEqual({
      order: true,
      orderNumber: false,
      customer: false,
      shipmentType: false,
      // Nothing has shipped yet (ADR 0008).
      shipmentTotals: true,
    });
    const otherCustomer = await createCustomer();
    const refused = await admin
      .put(
        `/api/v1/orders/${order.id}`,
        updateBody(processing, { orderNumber: uniqueOrderNumber(), customerId: otherCustomer.id }),
      )
      .expect(409);
    expect((refused.body as ErrorBody).error.fields).toEqual({
      orderNumber: 'Can only change while the order is Pending',
      customerId: 'Can only change while the order is Pending',
    });

    // The bulk details may still change while the order is open.
    const reweighed = (
      (
        await admin
          .put(
            `/api/v1/orders/${order.id}`,
            updateBody(processing, {
              bulk: { quantity: '900', quantityUnit: 'MT', weightTons: '900' },
            }),
          )
          .expect(200)
      ).body as Envelope<OrderDto>
    ).data;
    expect(reweighed.orderNumber).toBe(renamed.orderNumber);
    expect(reweighed.charges.totalUsd).toBe('5430.0000');
  });

  it('locks a Completed order (ORD 10)', async () => {
    const order = await create(bulkOrder());
    await complete(order.id);
    const completed = await read(order.id);
    expect(completed.editable.order).toBe(false);
    expect(completed.statusHistory.map((entry) => entry.toStatus)).toEqual([
      'PENDING',
      'COMPLETED',
    ]);
    const response = await admin
      .put(`/api/v1/orders/${order.id}`, updateBody(completed, { remarks: 'Late note' }))
      .expect(409);
    expect((response.body as ErrorBody).error.message).toMatch(/Completed orders are locked/);
  });
});

describe('listing orders (ORD 07)', () => {
  it('combines search, status, shipment type, customer, agent and date filters', async () => {
    const listCustomer = await createCustomer();
    const listAgent = await createAgent();
    const goods = `Teff ${randomUUID().slice(0, 6)}`;
    const old = await create(
      bulkOrder({
        customerId: listCustomer.id,
        agentId: listAgent.id,
        goodsDescription: goods,
        orderDate: '2025-01-10',
      }),
    );
    const recent = await create(
      containerOrder({
        customerId: listCustomer.id,
        agentId: listAgent.id,
        goodsDescription: goods,
        orderDate: '2025-03-10',
      }),
    );
    await advance(recent.id, ['PROCESSING']);
    const otherAgent = await createAgent();
    const other = await create(
      bulkOrder({ agentId: otherAgent.id, goodsDescription: 'Maize', orderDate: '2025-02-10' }),
    );

    const list = async (query: string) =>
      (await admin.get(`/api/v1/orders?${query}`).expect(200)).body as Envelope<OrderDto[]>;

    const all = await list(`search=${encodeURIComponent(goods)}`);
    expect(all.data.map((row) => row.id)).toEqual([recent.id, old.id]);
    expect(all.meta.total).toBe(2);
    expect(all.data[0]?.chargesTotalUsd).toBe('930.0000');

    expect(
      (await list(`customerId=${listCustomer.id}&status=PROCESSING`)).data.map((row) => row.id),
    ).toEqual([recent.id]);
    expect(
      (await list(`agentId=${listAgent.id}&shipmentType=BULK`)).data.map((row) => row.id),
    ).toEqual([old.id]);
    expect(
      (await list(`agentId=${listAgent.id},${otherAgent.id}`)).data.map((row) => row.id),
    ).toEqual([recent.id, other.id, old.id]);
    await admin.get(`/api/v1/orders?agentId=${listAgent.id},not-a-uuid`).expect(422);
    expect(
      (await list(`agentId=${listAgent.id}&from=2025-01-01&to=2025-03-10`)).data.map(
        (row) => row.id,
      ),
    ).toEqual([old.id]);
    expect(
      (await list(`search=${encodeURIComponent(goods)}&sort=orderDate&order=asc`)).data.map(
        (row) => row.id,
      ),
    ).toEqual([old.id, recent.id]);
    const byContainer = recent.containers[0]?.containerNumber ?? '';
    expect(
      (await list(`search=${encodeURIComponent(byContainer)}`)).data.map((row) => row.id),
    ).toEqual([recent.id]);
    await admin.get('/api/v1/orders?from=2025-03-10&to=2025-01-01').expect(422);
    await admin.get('/api/v1/orders?status=SHIPPED').expect(422);
  });

  it('offers active customers and agents for new orders, and all of them for filters', async () => {
    const archived = await createAgent();
    await admin
      .post(`/api/v1/agents/${archived.id}/archive`, { version: archived.version })
      .expect(200);
    const search = encodeURIComponent(archived.name);
    const active = (
      (await admin.get(`/api/v1/orders/agent-options?search=${search}`).expect(200))
        .body as Envelope<{ id: string; archived: boolean }[]>
    ).data;
    expect(active).toEqual([]);
    const all = (
      (await admin.get(`/api/v1/orders/agent-options?search=${search}&status=all`).expect(200))
        .body as Envelope<{ id: string; archived: boolean }[]>
    ).data;
    expect(all).toEqual([expect.objectContaining({ id: archived.id, archived: true })]);
  });
});

describe('archiving customers and agents with open orders (ADR 0006)', () => {
  it('refuses until every order of the customer and agent is Completed', async () => {
    const customer = await createCustomer();
    const agent = await createAgent();
    const order = await create(bulkOrder({ customerId: customer.id, agentId: agent.id }));

    const refused = await admin
      .post(`/api/v1/customers/${customer.id}/archive`, { version: customer.version })
      .expect(409);
    expect((refused.body as ErrorBody).error.message).toMatch(/open orders/);
    await admin.post(`/api/v1/agents/${agent.id}/archive`, { version: agent.version }).expect(409);

    // The database refuses it too.
    await expect(
      container.prisma.customer.update({
        where: { id: customer.id },
        data: { archivedAt: new Date() },
      }),
    ).rejects.toThrow();

    await complete(order.id);
    await admin
      .post(`/api/v1/customers/${customer.id}/archive`, { version: customer.version })
      .expect(200);
    await admin.post(`/api/v1/agents/${agent.id}/archive`, { version: agent.version }).expect(200);
  });
});

describe('database integrity rules', () => {
  it('enforces the status state machine and keeps orders, charges and history', async () => {
    const order = await create(bulkOrder());
    await expect(
      container.prisma.order.update({ where: { id: order.id }, data: { status: 'COMPLETED' } }),
    ).rejects.toThrow();
    await expect(container.prisma.order.delete({ where: { id: order.id } })).rejects.toThrow();
    await expect(
      container.prisma.orderCharge.updateMany({
        where: { orderId: order.id },
        data: { amountUsd: '1' },
      }),
    ).rejects.toThrow();
    await expect(
      container.prisma.orderStatusChange.deleteMany({ where: { orderId: order.id } }),
    ).rejects.toThrow();
    await expect(
      container.prisma.order.update({
        where: { id: order.id },
        data: { shipmentType: 'CONTAINER' },
      }),
    ).rejects.toThrow();
  });

  it('refuses containers beyond the plan at commit', async () => {
    const order = await create(
      containerOrder({ containerPlan: { planned20ft: 1, planned40ft: 0 }, containers: [] }),
    );
    await expect(
      container.prisma.$transaction(async (tx) => {
        for (let index = 0; index < 2; index += 1) {
          const number = uniqueContainer();
          await tx.orderContainer.create({
            data: {
              orderId: order.id,
              containerNumber: number,
              numberKey: number.replace(/-/g, ''),
              sealNumber: 'S',
              size: 'FT20',
              weightKg: '1',
            },
          });
        }
      }),
    ).rejects.toThrow();
    expect(await container.prisma.orderContainer.count({ where: { orderId: order.id } })).toBe(0);
  });
});
