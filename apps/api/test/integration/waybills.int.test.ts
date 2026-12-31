import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { businessToday } from '../../src/lib/dates.js';
import { pdfText } from '../pdf-text.js';
import {
  type ApiClient,
  apiAs,
  createDepartmentWith,
  createTestContext,
  createUser,
  WITH_WAYBILLS,
} from './helpers.js';

const { app, container } = createTestContext(WITH_WAYBILLS);
let admin: ApiClient;
let today: string;

/** DJF rates of this file are far in the past, so other test files never change them. */
const RATE_DATE = '2004-01-01';
const OPERATION_DATE = '2004-01-15';
const ORDER_DATE = '2025-06-02';
const WAYBILL_DATE = '2026-01-10';

interface Envelope<T> {
  data: T;
  meta: { requestId: string; page?: number; pageSize?: number; total?: number };
}
interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
interface ProgressDto {
  unit: string;
  planned: string;
  shipped: string;
  remaining: string;
}
interface WaybillOrderDto {
  id: string;
  customer: { companyName: string; telephone: string | null };
  orderNumber: string;
  status: string;
  progress: ProgressDto;
  acceptsWaybills: boolean;
  preShipmentStatus: string;
}
interface AllocationDto {
  order: WaybillOrderDto;
  containers: {
    id: string;
    containerNumber: string;
    waybill: { id: string; waybillNumber: string } | null;
  }[];
  unrecordedContainers: number;
}
interface WaybillDto {
  id: string;
  waybillNumber: string;
  status: string;
  order: WaybillOrderDto;
  shipmentType: string;
  allocation: { quantity: string; unit: string };
  vehiclePlate: string;
  driverName: string;
  tariffReturnUsd: string | null;
  revision: number;
  revisionOutputs: number;
  version: number;
  lines: { containerId: string | null; containerNumber: string | null; quantity: string }[];
  statusEffect: { from: string; to: string };
  reversal: { reason: string; statusEffect: { from: string; to: string } } | null;
  revisions: { revision: number; vehiclePlate: string; reason: string | null }[];
  outputs: { revision: number; sequence: number; purpose: string; reason: string | null }[];
}
interface OrderDto {
  id: string;
  orderNumber: string;
  status: string;
  version: number;
  progress: ProgressDto;
  editable: { shipmentTotals: boolean };
  containerPlan: { planned20ft: number; planned40ft: number } | null;
  bulk: { quantity: string; quantityUnit: string; weightTons: string } | null;
  containers: {
    id: string;
    containerNumber: string;
    sealNumber: string;
    size: string;
    weightKg: string;
    waybillNumber: string | null;
    waybillId: string | null;
  }[];
  statusHistory: { fromStatus: string | null; toStatus: string; reason: string | null }[];
  customer: { id: string };
  agent: { id: string };
  orderDate: string;
  remarks: string | null;
}

let customerId: string;
let agentId: string;
let employeeId: string;
let portClearanceId: string;
let no9ApprovedId: string;

const uniqueContainer = () => `WBCU-${randomUUID().replace(/-/g, '').slice(0, 7).toUpperCase()}`;
const pdf = () => Buffer.from(`%PDF-1.7\n% ${randomUUID()}\n%%EOF\n`);

async function createOrder(body: Record<string, unknown>): Promise<OrderDto> {
  const response = await admin
    .post('/api/v1/orders', {
      orderNumber: `BL-WB-${randomUUID().slice(0, 8).toUpperCase()}`,
      orderDate: ORDER_DATE,
      customerId,
      agentId,
      goodsDescription: 'Fertilizer',
      category: 'IMPORT',
      ...body,
    })
    .expect(201);
  return (response.body as Envelope<OrderDto>).data;
}

function containerOrder(count = 2) {
  return createOrder({
    shipmentType: 'CONTAINER',
    containerPlan: { planned20ft: count, planned40ft: 0 },
    containers: Array.from({ length: count }, (_, index) => ({
      containerNumber: uniqueContainer(),
      sealNumber: `SEAL-${String(index + 1)}`,
      size: 'FT20',
      weightKg: '19600',
    })),
  });
}

function bulkOrder(quantity = '1000', owner = customerId) {
  return createOrder({
    customerId: owner,
    goodsDescription: 'Bulk cement',
    shipmentType: 'BULK',
    bulk: { quantity, quantityUnit: 'MT', weightTons: quantity },
  });
}

/** Posts an operation, which moves a Pending order to Processing (or Goods in Freezone for No9). */
async function postOperation(orderId: string, no9 = false): Promise<void> {
  await admin
    .multipart('/api/v1/operations', {
      fields: {
        operation: JSON.stringify({
          orderId,
          operationType: 'FREE_ZONE_SHIPMENT',
          operationDate: OPERATION_DATE,
          expenseTypeId: no9 ? no9ApprovedId : portClearanceId,
          paidByEmployeeId: employeeId,
          supplierReference: 'SUP-1001',
          quantity: '1',
          unitCostDjf: '17700',
        }),
      },
      files: [{ field: 'invoiceAttachment', content: pdf() }],
    })
    .expect(201);
}

const details = {
  driverName: 'Abdi Hassan',
  vehiclePlate: 'DJ-4587',
  waybillDate: WAYBILL_DATE,
  checkpoint: 'PK12 Gate',
  finalDestination: 'Addis Ababa',
  inspectionLocation: 'GALAFI',
  weightKg: '19600',
  tariffDestinationUsd: '420',
  goodsDescription: 'Fertilizer',
};

const containerBody = (orderId: string, containerIds: string[], overrides = {}) => ({
  orderId,
  shipmentType: 'CONTAINER',
  containerIds,
  ...details,
  tariffReturnUsd: '90',
  ...overrides,
});

const bulkBody = (orderId: string, quantity: string, overrides = {}) => ({
  orderId,
  shipmentType: 'BULK',
  quantity,
  ...details,
  goodsDescription: 'Bulk cement',
  ...overrides,
});

async function commit(body: object, client: ApiClient = admin): Promise<WaybillDto> {
  const response = await client.post('/api/v1/waybills', body).expect(201);
  return (response.body as Envelope<WaybillDto>).data;
}

async function getWaybill(id: string): Promise<WaybillDto> {
  return ((await admin.get(`/api/v1/waybills/${id}`).expect(200)).body as Envelope<WaybillDto>)
    .data;
}

async function getOrder(id: string): Promise<OrderDto> {
  return ((await admin.get(`/api/v1/orders/${id}`).expect(200)).body as Envelope<OrderDto>).data;
}

async function allocation(orderId: string): Promise<AllocationDto> {
  return (
    (await admin.get(`/api/v1/waybills/order-options/${orderId}`).expect(200))
      .body as Envelope<AllocationDto>
  ).data;
}

function output(id: string, body: object, client: ApiClient = admin) {
  return client
    .post(`/api/v1/waybills/${id}/outputs`, body)
    .buffer(true)
    .parse((response, callback) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        callback(null, Buffer.concat(chunks));
      });
    });
}

function reverse(waybill: WaybillDto, overrides: Record<string, unknown> = {}) {
  return admin.post(`/api/v1/waybills/${waybill.id}/reversal`, {
    version: waybill.version,
    reason: 'Waybill issued against the wrong vehicle movement',
    confirmation: waybill.waybillNumber,
    ...overrides,
  });
}

beforeAll(async () => {
  admin = await apiAs(app, await createUser(container));
  today = businessToday(container.clock);

  customerId = (
    (
      await admin
        .post('/api/v1/customers', {
          customerName: 'Hana Bekele',
          companyName: `EthioAgri Imports ${randomUUID().slice(0, 8)}`,
          registrationDate: today,
        })
        .expect(201)
    ).body as Envelope<{ id: string }>
  ).data.id;
  agentId = (
    (
      await admin
        .post('/api/v1/agents', { name: `Waybill Agent ${randomUUID().slice(0, 8)}` })
        .expect(201)
    ).body as Envelope<{ id: string }>
  ).data.id;
  await admin
    .post('/api/v1/exchange-rates', {
      currency: 'DJF',
      unitsPerUsd: '177',
      effectiveDate: RATE_DATE,
    })
    .expect(201);
  const department = await container.prisma.department.findFirstOrThrow({
    where: { code: 'OPERATION' },
  });
  employeeId = (
    (
      await admin
        .post('/api/v1/employees', {
          fullName: 'Mekdes Tadesse',
          hiredDate: '2020-01-01',
          departmentId: department.id,
        })
        .expect(201)
    ).body as Envelope<{ id: string }>
  ).data.id;
  portClearanceId = (
    (
      await admin
        .post('/api/v1/expense-types', { name: `Port Clearance ${randomUUID().slice(0, 6)}` })
        .expect(201)
    ).body as Envelope<{ id: string }>
  ).data.id;
  const options = (await admin.get('/api/v1/operations/expense-type-options').expect(200))
    .body as Envelope<{ id: string; systemKey: string | null }[]>;
  no9ApprovedId = options.data.find((option) => option.systemKey === 'NO9_APPROVED')?.id ?? '';
  expect(no9ApprovedId).not.toBe('');
});

afterAll(async () => {
  await container.dispose();
});

describe('module flag and permissions', () => {
  it('answers 404 while the module is switched off', async () => {
    const disabled = createTestContext({
      ENABLED_MODULES: 'identity,master-data,orders,operations',
    });
    try {
      const client = await apiAs(disabled.app, await createUser(disabled.container));
      await client.get('/api/v1/waybills').expect(404);
      await client.post('/api/v1/waybills', {}).expect(404);
    } finally {
      await disabled.container.dispose();
    }
  });

  it('checks view, manage, correct and reverse separately', async () => {
    const order = await containerOrder(1);
    await postOperation(order.id);
    const viewer = await apiAs(
      app,
      await createUser(container, {
        departmentCode: await createDepartmentWith(container, ['waybills.view']),
      }),
    );
    const containerId = order.containers[0]?.id ?? '';
    await viewer.post('/api/v1/waybills', containerBody(order.id, [containerId])).expect(403);
    const waybill = await commit(containerBody(order.id, [containerId]));
    await viewer.get('/api/v1/waybills').expect(200);
    await viewer
      .post(`/api/v1/waybills/${waybill.id}/corrections`, {
        ...details,
        tariffReturnUsd: '90',
        version: 1,
        reason: 'x',
      })
      .expect(403);
    await viewer.get(`/api/v1/waybills/${waybill.id}/reversal-preview`).expect(403);
    await viewer
      .post(`/api/v1/waybills/${waybill.id}/reversal`, {
        version: 1,
        reason: 'x',
        confirmation: waybill.waybillNumber,
      })
      .expect(403);
    // Viewers may print, and every copy is recorded.
    await output(waybill.id, { revision: 1, purpose: 'PRINT' }, viewer).expect(200);
  });
});

describe('container shipments (client validation: partial and complete)', () => {
  it('ships the containers one waybill at a time and completes the order', async () => {
    const order = await containerOrder(2);
    const [first, second] = order.containers;
    if (!first || !second) throw new Error('expected two containers');

    // A Pending order takes no waybill and is not offered.
    const pending = await admin
      .post('/api/v1/waybills', containerBody(order.id, [first.id]))
      .expect(409);
    expect((pending.body as ErrorBody).error.fields?.orderId).toMatch(/Pending/);
    let options = (await admin.get(`/api/v1/waybills/order-options?search=${order.orderNumber}`))
      .body as Envelope<WaybillOrderDto[]>;
    expect(options.data).toHaveLength(0);

    await postOperation(order.id);
    options = (await admin.get(`/api/v1/waybills/order-options?search=${order.orderNumber}`))
      .body as Envelope<WaybillOrderDto[]>;
    expect(options.data[0]).toMatchObject({
      status: 'PROCESSING',
      acceptsWaybills: true,
      preShipmentStatus: 'PROCESSING',
      progress: { unit: 'CONTAINER', planned: '2', shipped: '0', remaining: '2' },
    });
    expect((await allocation(order.id)).containers.every((row) => row.waybill === null)).toBe(true);

    const one = await commit(containerBody(order.id, [first.id]));
    expect(one.waybillNumber).toMatch(/^WB-\d{6}$/);
    expect(one).toMatchObject({
      status: 'COMMITTED',
      shipmentType: 'CONTAINER',
      allocation: { quantity: '1', unit: 'CONTAINER' },
      revision: 1,
      version: 1,
      statusEffect: { from: 'PROCESSING', to: 'PARTIALLY_SHIPPED' },
      order: { status: 'PARTIALLY_SHIPPED', progress: { shipped: '1', remaining: '1' } },
    });
    expect(one.lines).toEqual([
      expect.objectContaining({
        containerId: first.id,
        containerNumber: first.containerNumber,
        quantity: '1',
      }),
    ]);

    // Only containers not yet waybilled are available.
    const step = await allocation(order.id);
    expect(step.containers.map((row) => [row.id, row.waybill?.waybillNumber ?? null])).toEqual([
      [second.id, null],
      [first.id, one.waybillNumber],
    ]);
    const again = await admin
      .post('/api/v1/waybills', containerBody(order.id, [first.id]))
      .expect(409);
    expect((again.body as ErrorBody).error.fields?.['containerIds.0']).toContain(one.waybillNumber);

    const orderAfterOne = await getOrder(order.id);
    expect(orderAfterOne.containers.find((row) => row.id === first.id)?.waybillNumber).toBe(
      one.waybillNumber,
    );
    expect(orderAfterOne.editable.shipmentTotals).toBe(false);

    const two = await commit(containerBody(order.id, [second.id]));
    expect(two.statusEffect).toEqual({ from: 'PARTIALLY_SHIPPED', to: 'COMPLETED' });
    expect(Number(two.waybillNumber.slice(3))).toBe(Number(one.waybillNumber.slice(3)) + 1);
    const completed = await getOrder(order.id);
    expect(completed.status).toBe('COMPLETED');
    expect(completed.progress).toMatchObject({ shipped: '2', remaining: '0' });
    expect(completed.statusHistory.map((entry) => entry.toStatus)).toEqual([
      'PENDING',
      'PROCESSING',
      'PARTIALLY_SHIPPED',
      'COMPLETED',
    ]);
    expect(completed.statusHistory.at(-1)?.reason).toBe(`Waybill ${two.waybillNumber} committed`);

    // A Completed order is no longer offered and takes no waybill.
    options = (await admin.get(`/api/v1/waybills/order-options?search=${order.orderNumber}`))
      .body as Envelope<WaybillOrderDto[]>;
    expect(options.data).toHaveLength(0);
  });

  it('carries several containers on one waybill and refuses foreign containers', async () => {
    const order = await containerOrder(3);
    const other = await containerOrder(1);
    await postOperation(order.id, true);
    const ids = order.containers.map((row) => row.id);

    const foreign = await admin
      .post(
        '/api/v1/waybills',
        containerBody(order.id, [ids[0] ?? '', other.containers[0]?.id ?? '']),
      )
      .expect(409);
    expect((foreign.body as ErrorBody).error.fields?.['containerIds.1']).toMatch(/not on order/);

    const waybill = await commit(containerBody(order.id, ids.slice(0, 2), { weightKg: '39200' }));
    expect(waybill.allocation.quantity).toBe('2');
    // Goods in Freezone (a No9 Approved operation) to Partially Shipped.
    expect(waybill.statusEffect).toEqual({ from: 'GOODS_IN_FREEZONE', to: 'PARTIALLY_SHIPPED' });
    expect(waybill.order.preShipmentStatus).toBe('GOODS_IN_FREEZONE');
  });

  it('requires planned containers to be recorded before they can ship', async () => {
    const order = await createOrder({
      shipmentType: 'CONTAINER',
      containerPlan: { planned20ft: 1, planned40ft: 1 },
      containers: [
        { containerNumber: uniqueContainer(), sealNumber: 'S1', size: 'FT20', weightKg: '19000' },
      ],
    });
    await postOperation(order.id);
    const step = await allocation(order.id);
    expect(step.unrecordedContainers).toBe(1);
    const waybill = await commit(containerBody(order.id, [order.containers[0]?.id ?? '']));
    // One of two planned containers shipped: not Completed while one has no number.
    expect(waybill.order.status).toBe('PARTIALLY_SHIPPED');
  });

  it('checks the return tariff and the waybill date', async () => {
    const order = await containerOrder(1);
    await postOperation(order.id);
    const id = order.containers[0]?.id ?? '';
    const { tariffReturnUsd: _omit, ...noReturn } = containerBody(order.id, [id]);
    const missing = await admin.post('/api/v1/waybills', noReturn).expect(422);
    expect((missing.body as ErrorBody).error.fields?.tariffReturnUsd).toMatch(/return container/);
    const future = await admin
      .post('/api/v1/waybills', containerBody(order.id, [id], { waybillDate: '2999-01-01' }))
      .expect(422);
    expect((future.body as ErrorBody).error.fields?.waybillDate).toMatch(/future/);
    const wrongType = await admin.post('/api/v1/waybills', bulkBody(order.id, '1')).expect(422);
    expect((wrongType.body as ErrorBody).error.fields?.shipmentType).toMatch(/container/);
  });
});

describe('bulk shipments (client validation: partial and complete)', () => {
  it('ships part of the quantity, refuses over-allocation and completes the order', async () => {
    const order = await bulkOrder('1000');
    await postOperation(order.id);
    const first = await commit(bulkBody(order.id, '250'));
    expect(first).toMatchObject({
      allocation: { quantity: '250.0000', unit: 'MT' },
      tariffReturnUsd: null,
      statusEffect: { from: 'PROCESSING', to: 'PARTIALLY_SHIPPED' },
      order: { progress: { planned: '1000.0000', shipped: '250.0000', remaining: '750.0000' } },
    });

    const over = await admin.post('/api/v1/waybills', bulkBody(order.id, '750.0001')).expect(422);
    expect((over.body as ErrorBody).error.fields?.quantity).toBe('Only 750 MT remain to ship');
    const withReturn = await admin
      .post('/api/v1/waybills', bulkBody(order.id, '10', { tariffReturnUsd: '5' }))
      .expect(422);
    expect((withReturn.body as ErrorBody).error.fields?.tariffReturnUsd).toBe(
      'Not applicable for bulk',
    );

    const second = await commit(bulkBody(order.id, '400'));
    expect(second.statusEffect).toEqual({ from: 'PARTIALLY_SHIPPED', to: 'PARTIALLY_SHIPPED' });
    const last = await commit(bulkBody(order.id, '350'));
    expect(last.statusEffect).toEqual({ from: 'PARTIALLY_SHIPPED', to: 'COMPLETED' });
    expect((await getOrder(order.id)).progress.remaining).toBe('0.0000');
    const done = await admin.post('/api/v1/waybills', bulkBody(order.id, '1')).expect(409);
    expect((done.body as ErrorBody).error.fields?.orderId).toMatch(/Completed/);
  });

  it('lets the database decide between two waybills for the last quantity', async () => {
    const order = await bulkOrder('100');
    await postOperation(order.id);
    const responses = await Promise.all([
      admin.post('/api/v1/waybills', bulkBody(order.id, '60')),
      admin.post('/api/v1/waybills', bulkBody(order.id, '60')),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 422]);
    expect((await getOrder(order.id)).progress.shipped).toBe('60.0000');
  });
});

describe('duplicate submissions (WB 06)', () => {
  it('returns the original waybill for a repeated Idempotency-Key', async () => {
    const order = await bulkOrder('500');
    await postOperation(order.id);
    const key = `wb-${randomUUID()}`;
    const body = bulkBody(order.id, '100');
    const first = await admin
      .post('/api/v1/waybills', body)
      .set('Idempotency-Key', key)
      .expect(201);
    const repeat = await admin
      .post('/api/v1/waybills', body)
      .set('Idempotency-Key', key)
      .expect(201);
    expect(repeat.headers['idempotent-replayed']).toBe('true');
    expect((repeat.body as Envelope<WaybillDto>).data.id).toBe(
      (first.body as Envelope<WaybillDto>).data.id,
    );
    expect((await getOrder(order.id)).progress.shipped).toBe('100.0000');
    await admin
      .post('/api/v1/waybills', bulkBody(order.id, '200'))
      .set('Idempotency-Key', key)
      .expect(409);
  });
});

describe('corrections and reprints (WB 05, WB 07)', () => {
  it('creates a revision of the details and keeps the original', async () => {
    const order = await containerOrder(1);
    await postOperation(order.id);
    const waybill = await commit(containerBody(order.id, [order.containers[0]?.id ?? '']));
    const correction = {
      ...details,
      tariffReturnUsd: '90',
      vehiclePlate: 'dj-3297',
      version: waybill.version,
      reason: 'Vehicle plate recorded incorrectly',
    };

    const unchanged = await admin
      .post(`/api/v1/waybills/${waybill.id}/corrections`, {
        ...correction,
        vehiclePlate: 'DJ-4587',
      })
      .expect(422);
    expect((unchanged.body as ErrorBody).error.fields?.reason).toMatch(/Change at least one/);

    const corrected = (
      (await admin.post(`/api/v1/waybills/${waybill.id}/corrections`, correction).expect(200))
        .body as Envelope<WaybillDto>
    ).data;
    expect(corrected).toMatchObject({ revision: 2, version: 2, vehiclePlate: 'DJ-3297' });
    expect(corrected.revisions.map((row) => [row.revision, row.vehiclePlate, row.reason])).toEqual([
      [1, 'DJ-4587', null],
      [2, 'DJ-3297', 'Vehicle plate recorded incorrectly'],
    ]);
    // The allocation and order status are untouched.
    expect(corrected.order.status).toBe('COMPLETED');
    expect(corrected.lines).toHaveLength(1);

    const stale = await admin.post(`/api/v1/waybills/${waybill.id}/corrections`, correction);
    expect(stale.status).toBe(409);
    expect((stale.body as ErrorBody).error.code).toBe('VERSION_CONFLICT');

    const audit = await container.prisma.auditEvent.findFirstOrThrow({
      where: { entityId: waybill.id, action: 'waybill.corrected' },
    });
    expect(audit.changes).toEqual({ vehiclePlate: { from: 'DJ-4587', to: 'DJ-3297' } });
  });

  it('records the first copy as the issue and needs a reason for every reprint', async () => {
    const order = await bulkOrder('300');
    await postOperation(order.id);
    const waybill = await commit(bulkBody(order.id, '300'));

    const issued = await output(waybill.id, { revision: 1, purpose: 'PRINT' }).expect(200);
    expect(issued.headers['content-type']).toBe('application/pdf');
    expect(issued.headers['x-waybill-copy']).toBe('1');
    expect(issued.headers['content-disposition']).toMatch(/^inline; filename=".*-rev1\.pdf"/);
    expect((issued.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const noReason = await output(waybill.id, { revision: 1, purpose: 'DOWNLOAD' }).expect(422);
    const refused = JSON.parse((noReason.body as Buffer).toString('utf8')) as ErrorBody;
    expect(refused.error.fields?.reason).toMatch(/reason for this reprint/);
    const reprint = await output(waybill.id, {
      revision: 1,
      purpose: 'DOWNLOAD',
      reason: 'Original copy damaged during checkpoint inspection',
    }).expect(200);
    expect(reprint.headers['x-waybill-copy']).toBe('2');
    expect(reprint.headers['content-disposition']).toMatch(/^attachment;/);
    await output(waybill.id, { revision: 2, purpose: 'PRINT' }).expect(422);

    const detail = await getWaybill(waybill.id);
    expect(detail.revisionOutputs).toBe(2);
    expect(detail.outputs.map((row) => [row.sequence, row.purpose, row.reason])).toEqual([
      [1, 'PRINT', null],
      [2, 'DOWNLOAD', 'Original copy damaged during checkpoint inspection'],
    ]);

    // After a correction, revision 1 copies are marked superseded; revision 2 is issued anew.
    await admin
      .post(`/api/v1/waybills/${waybill.id}/corrections`, {
        ...details,
        goodsDescription: 'Bulk cement',
        driverName: 'Hassan Ali',
        version: detail.version,
        reason: 'Driver changed before departure',
      })
      .expect(200);
    await output(waybill.id, { revision: 2, purpose: 'PRINT' }).expect(200);
    await output(waybill.id, { revision: 1, purpose: 'PRINT', reason: 'Archive copy' }).expect(200);
    const marked = await container.prisma.auditEvent.findMany({
      where: { entityId: waybill.id, action: { in: ['waybill.printed', 'waybill.downloaded'] } },
      orderBy: { occurredAt: 'asc' },
    });
    expect(
      marked.map((event) => (event.metadata as { watermark: string | null }).watermark),
    ).toEqual([null, null, null, 'SUPERSEDED BY REVISION 2']);
  });
});

describe("the customer's telephone", () => {
  async function customer(telephone?: string) {
    const response = await admin
      .post('/api/v1/customers', {
        customerName: 'Hana Bekele',
        companyName: `Telephone Imports ${randomUUID().slice(0, 8)}`,
        registrationDate: today,
        ...(telephone ? { telephone } : {}),
      })
      .expect(201);
    return (response.body as Envelope<{ id: string }>).data;
  }

  it('is read from the customer record for the form, the detail and the PDF', async () => {
    const owner = await customer('+251 911 000000');
    const order = await bulkOrder('300', owner.id);
    await postOperation(order.id);

    expect((await allocation(order.id)).order.customer.telephone).toBe('+251 911 000000');
    const options = (
      await admin.get(`/api/v1/waybills/order-options?search=${order.orderNumber}`).expect(200)
    ).body as Envelope<WaybillOrderDto[]>;
    expect(options.data[0]?.customer.telephone).toBe('+251 911 000000');

    const waybill = await commit(bulkBody(order.id, '300'));
    expect(waybill.order.customer.telephone).toBe('+251 911 000000');
    const issued = await output(waybill.id, { revision: 1, purpose: 'PRINT' }).expect(200);
    expect(pdfText(issued.body as Buffer)).toContain('Telephone: +251 911 000000');

    // Like the name, the telephone follows the customer record: a reprint has the new number.
    // The first operation locked the customer's initials, which raised its version.
    const { version } = (
      (await admin.get(`/api/v1/customers/${owner.id}`).expect(200)).body as Envelope<{
        version: number;
      }>
    ).data;
    await admin
      .patch(`/api/v1/customers/${owner.id}`, {
        version,
        telephone: '+251 911 111111',
      })
      .expect(200);
    const reprint = await output(waybill.id, {
      revision: 1,
      purpose: 'PRINT',
      reason: 'The customer changed their number',
    }).expect(200);
    expect(pdfText(reprint.body as Buffer)).toContain('Telephone: +251 911 111111');
  });

  it('does not block a waybill when the customer has none', async () => {
    const order = await bulkOrder('300', (await customer()).id);
    await postOperation(order.id);
    expect((await allocation(order.id)).order.customer.telephone).toBeNull();

    const waybill = await commit(bulkBody(order.id, '300'));
    expect(waybill.order.customer.telephone).toBeNull();
    const issued = await output(waybill.id, { revision: 1, purpose: 'PRINT' }).expect(200);
    expect(pdfText(issued.body as Buffer)).toContain('Telephone: —');
  });
});

describe('reversals (spec 5.2)', () => {
  it('releases the allocation and recalculates the order status', async () => {
    const order = await containerOrder(2);
    await postOperation(order.id);
    const [first, second] = order.containers;
    const one = await commit(containerBody(order.id, [first?.id ?? '']));
    const two = await commit(containerBody(order.id, [second?.id ?? '']));
    expect((await getOrder(order.id)).status).toBe('COMPLETED');

    const preview = (
      (await admin.get(`/api/v1/waybills/${one.id}/reversal-preview`).expect(200)).body as Envelope<
        Record<string, unknown>
      >
    ).data;
    expect(preview).toMatchObject({
      orderStatusBefore: 'COMPLETED',
      orderStatusAfter: 'PARTIALLY_SHIPPED',
      shippedBefore: '2',
      shippedAfter: '1',
      remainingAfter: '1',
      releasedContainers: [first?.containerNumber],
      blockingContainers: [],
    });

    const mistyped = await reverse(one, { confirmation: 'WB-999999' }).expect(422);
    expect((mistyped.body as ErrorBody).error.fields?.confirmation).toContain(one.waybillNumber);

    const reversed = ((await reverse(one).expect(200)).body as Envelope<WaybillDto>).data;
    expect(reversed).toMatchObject({
      status: 'REVERSED',
      version: 2,
      reversal: {
        reason: 'Waybill issued against the wrong vehicle movement',
        statusEffect: { from: 'COMPLETED', to: 'PARTIALLY_SHIPPED' },
      },
    });
    // The container can be allocated to a new waybill after reversal.
    expect((await allocation(order.id)).containers[0]).toMatchObject({
      id: first?.id,
      waybill: null,
    });
    await reverse(reversed).expect(409);
    await admin
      .post(`/api/v1/waybills/${one.id}/corrections`, {
        ...details,
        tariffReturnUsd: '90',
        version: reversed.version,
        reason: 'Too late',
      })
      .expect(409);

    // Reversing the last committed waybill returns the order to its pre-shipment status.
    await reverse(two).expect(200);
    const reopened = await getOrder(order.id);
    expect(reopened.status).toBe('PROCESSING');
    expect(reopened.progress.shipped).toBe('0');
    expect(reopened.editable.shipmentTotals).toBe(true);
    expect(reopened.statusHistory.at(-1)).toMatchObject({
      fromStatus: 'PARTIALLY_SHIPPED',
      toStatus: 'PROCESSING',
      reason: `Waybill ${two.waybillNumber} reversed`,
    });
    const reissued = await commit(containerBody(order.id, [first?.id ?? '']));
    expect(reissued.statusEffect).toEqual({ from: 'PROCESSING', to: 'PARTIALLY_SHIPPED' });
  });

  it('returns a No9 Approved order to Goods in Freezone', async () => {
    const order = await bulkOrder('50');
    await postOperation(order.id, true);
    const waybill = await commit(bulkBody(order.id, '50'));
    await reverse(waybill).expect(200);
    expect((await getOrder(order.id)).status).toBe('GOODS_IN_FREEZONE');
  });

  it('refuses to reopen an order whose container now travels on another open order', async () => {
    const order = await containerOrder(1);
    await postOperation(order.id);
    const waybill = await commit(containerBody(order.id, [order.containers[0]?.id ?? '']));
    const number = order.containers[0]?.containerNumber ?? '';
    // The order is Completed, so the container may start a new order.
    const next = await createOrder({
      shipmentType: 'CONTAINER',
      containerPlan: { planned20ft: 1, planned40ft: 0 },
      containers: [{ containerNumber: number, sealNumber: 'S2', size: 'FT20', weightKg: '1000' }],
    });
    const preview = (
      (await admin.get(`/api/v1/waybills/${waybill.id}/reversal-preview`).expect(200))
        .body as Envelope<{
        blockingContainers: { containerNumber: string; orderNumber: string }[];
      }>
    ).data;
    expect(preview.blockingContainers).toEqual([
      { containerNumber: number, orderNumber: next.orderNumber },
    ]);
    const refused = await reverse(waybill).expect(409);
    expect((refused.body as ErrorBody).error.message).toContain(next.orderNumber);
    expect((await getWaybill(waybill.id)).status).toBe('COMMITTED');
  });
});

describe('order locks while shipped (ADR 0008)', () => {
  it('locks the totals and the waybilled containers, not the rest', async () => {
    const order = await containerOrder(2);
    await postOperation(order.id);
    const [first, second] = order.containers;
    if (!first || !second) throw new Error('expected two containers');
    const waybill = await commit(containerBody(order.id, [first.id]));
    const current = await getOrder(order.id);
    const body = (overrides: Record<string, unknown>) => ({
      version: current.version,
      orderNumber: current.orderNumber,
      orderDate: current.orderDate,
      customerId: current.customer.id,
      agentId: current.agent.id,
      goodsDescription: 'Fertilizer',
      category: 'IMPORT',
      remarks: current.remarks,
      shipmentType: 'CONTAINER',
      containerPlan: current.containerPlan,
      containers: current.containers.map(
        ({ waybillNumber: _number, waybillId: _id, ...rest }) => rest,
      ),
      ...overrides,
    });

    const plan = await admin
      .put(
        `/api/v1/orders/${order.id}`,
        body({ containerPlan: { planned20ft: 3, planned40ft: 0 } }),
      )
      .expect(409);
    expect((plan.body as ErrorBody).error.fields?.['containerPlan.planned20ft']).toMatch(/Locked/);

    const waybilled = current.containers.findIndex((row) => row.id === first.id);
    const reseal = await admin
      .put(
        `/api/v1/orders/${order.id}`,
        body({
          containers: current.containers.map(({ waybillNumber: _n, waybillId: _i, ...rest }) =>
            rest.id === first.id ? { ...rest, sealNumber: 'SEAL-NEW' } : rest,
          ),
        }),
      )
      .expect(409);
    expect(
      (reseal.body as ErrorBody).error.fields?.[`containers.${String(waybilled)}.containerNumber`],
    ).toBe(`On waybill ${waybill.waybillNumber}; it cannot change`);

    const removal = await admin
      .put(
        `/api/v1/orders/${order.id}`,
        body({
          containers: current.containers
            .filter((row) => row.id !== first.id)
            .map(({ waybillNumber: _n, waybillId: _i, ...rest }) => rest),
        }),
      )
      .expect(409);
    expect((removal.body as ErrorBody).error.fields?.containers).toContain(waybill.waybillNumber);

    // The container not yet waybilled still changes.
    await admin
      .put(
        `/api/v1/orders/${order.id}`,
        body({
          containers: current.containers.map(({ waybillNumber: _n, waybillId: _i, ...rest }) =>
            rest.id === second.id ? { ...rest, sealNumber: 'SEAL-99' } : rest,
          ),
        }),
      )
      .expect(200);

    // The database refuses the same changes.
    await expect(
      container.prisma.orderContainer.update({
        where: { id: first.id },
        data: { sealNumber: 'X' },
      }),
    ).rejects.toThrow();
    await expect(
      container.prisma.order.update({ where: { id: order.id }, data: { planned20ft: 5 } }),
    ).rejects.toThrow();
  });
});

describe('listing waybills', () => {
  it('searches and filters by status, shipment type and date', async () => {
    const order = await bulkOrder('90');
    await postOperation(order.id);
    const plate = `ET-${randomUUID().slice(0, 5).toUpperCase()}`;
    const kept = await commit(bulkBody(order.id, '30', { vehiclePlate: plate }));
    const gone = await commit(
      bulkBody(order.id, '30', { vehiclePlate: plate, waybillDate: '2025-12-31' }),
    );
    await reverse(gone).expect(200);

    const list = async (query: string) =>
      (
        (await admin.get(`/api/v1/waybills?${query}`).expect(200)).body as Envelope<WaybillDto[]>
      ).data.map((row) => row.id);
    expect(await list(`search=${plate}`)).toEqual([kept.id, gone.id]);
    expect(await list(`search=${plate}&status=REVERSED`)).toEqual([gone.id]);
    expect(await list(`search=${plate}&shipmentType=CONTAINER`)).toEqual([]);
    expect(await list(`search=${plate}&from=2026-01-01`)).toEqual([kept.id]);
    expect(await list(`orderId=${order.id}&sort=waybillNumber&order=asc`)).toEqual([
      kept.id,
      gone.id,
    ]);
    expect(await list(`search=${order.orderNumber}`)).toHaveLength(2);

    const places = (
      (
        await admin
          .get('/api/v1/waybills/place-suggestions?field=checkpoint&search=pk1')
          .expect(200)
      ).body as Envelope<string[]>
    ).data;
    expect(places).toContain('PK12 Gate');
  });
});

describe('database integrity rules', () => {
  it('keeps waybills, their lines and the status rule consistent', async () => {
    const order = await bulkOrder('10');
    await postOperation(order.id);
    const waybill = await commit(bulkBody(order.id, '4'));
    await expect(container.prisma.waybill.delete({ where: { id: waybill.id } })).rejects.toThrow();
    await expect(
      container.prisma.waybill.update({
        where: { id: waybill.id },
        data: { quantity: '5', version: { increment: 1 } },
      }),
    ).rejects.toThrow();
    await expect(
      container.prisma.waybillRevision.updateMany({
        where: { waybillId: waybill.id },
        data: { driverName: 'Someone else' },
      }),
    ).rejects.toThrow();
    // The order status must follow the committed waybills.
    await expect(
      container.prisma.order.update({ where: { id: order.id }, data: { status: 'COMPLETED' } }),
    ).rejects.toThrow();
    // Releasing lines without reversing the waybill is refused at commit.
    await expect(
      container.prisma.waybillLine.updateMany({
        where: { waybillId: waybill.id },
        data: { releasedAt: new Date() },
      }),
    ).rejects.toThrow();
    expect((await getWaybill(waybill.id)).status).toBe('COMMITTED');
  });
});
