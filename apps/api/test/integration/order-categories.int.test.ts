import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPrismaClient } from '../../src/lib/prisma.js';
import {
  type ApiClient,
  apiAs,
  createTestContext,
  createUser,
  shipWholeOrder,
  type TestUser,
  WITH_REPORTS,
} from './helpers.js';

/** Request 6: the category of an order and the fields that belong to it (ADR 0016). */

const { app, container } = createTestContext(WITH_REPORTS);
let admin: ApiClient;
let adminUser: TestUser;
let customerId: string;
let agentId: string;

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the data's type
const dataOf = <T>(response: { body: unknown }): T => (response.body as { data: T }).data;
const fieldsOf = (response: { body: unknown }) =>
  (response.body as { error: { fields?: Record<string, string> } }).error.fields;

interface OrderDto {
  id: string;
  orderNumber: string;
  status: string;
  category: string | null;
  atdRtaOperation: string | null;
  eslOperation: string | null;
  partialShipment: boolean | null;
  chargesTotalUsd: string;
  version: number;
}

const details = () => ({
  orderDate: '2025-06-02',
  customerId,
  agentId,
  goodsDescription: 'Bulk cement',
  shipmentType: 'BULK',
  bulk: { quantity: '10', quantityUnit: 'MT', weightTons: '10' },
});

const newOrder = (fields: Record<string, unknown>) =>
  admin.post('/api/v1/orders', {
    orderNumber: `BL-CAT-${randomUUID().slice(0, 8).toUpperCase()}`,
    ...details(),
    ...fields,
  });

const create = async (fields: Record<string, unknown>) =>
  dataOf<OrderDto>(await newOrder(fields).expect(201));

const read = async (id: string) =>
  dataOf<OrderDto>(await admin.get(`/api/v1/orders/${id}`).expect(200));

const save = (order: OrderDto, fields: Record<string, unknown>) =>
  admin.put(`/api/v1/orders/${order.id}`, {
    version: order.version,
    orderNumber: order.orderNumber,
    ...details(),
    category: order.category,
    ...fields,
  });

/**
 * Makes an order look like one created before categories existed. Only the
 * owner can, by switching the trigger off for one transaction on the test
 * database (global-setup refuses any other).
 */
async function removeCategory(id: string): Promise<void> {
  const owner = createPrismaClient({ url: process.env.DATABASE_MIGRATION_URL ?? '', poolMax: 1 });
  try {
    await owner.$transaction([
      owner.$executeRawUnsafe('ALTER TABLE "orders" DISABLE TRIGGER "orders_check_write"'),
      owner.$executeRaw`UPDATE "orders" SET "category" = NULL WHERE "id" = ${id}::uuid`,
      owner.$executeRawUnsafe('ALTER TABLE "orders" ENABLE TRIGGER "orders_check_write"'),
    ]);
  } finally {
    await owner.$disconnect();
  }
}

beforeAll(async () => {
  adminUser = await createUser(container);
  admin = await apiAs(app, adminUser);
  customerId = dataOf<{ id: string }>(
    await admin
      .post('/api/v1/customers', {
        customerName: 'Sara Haile',
        companyName: `Category Trading ${randomUUID().slice(0, 8)}`,
        registrationDate: '2025-01-01',
      })
      .expect(201),
  ).id;
  agentId = dataOf<{ id: string }>(
    await admin
      .post('/api/v1/agents', { name: `Category Agent ${randomUUID().slice(0, 8)}` })
      .expect(201),
  ).id;
});

afterAll(async () => {
  await container.dispose();
});

describe('categories and their own fields', () => {
  it('requires a category on a new order', async () => {
    expect(fieldsOf(await newOrder({}).expect(422))).toEqual({ category: 'Select a category' });
    expect(fieldsOf(await newOrder({ category: null }).expect(422))).toEqual({
      category: 'Select a category',
    });
    await newOrder({ category: 'TRANSIT' }).expect(422);
  });

  it('accepts each category with its own fields, all optional', async () => {
    for (const category of ['LOCAL', 'IMPORT', 'MULTIMODAL', 'EXPORT', 'TRANSPORT']) {
      expect(await create({ category })).toMatchObject({
        category,
        atdRtaOperation: null,
        eslOperation: null,
        partialShipment: null,
      });
    }
    expect(
      await create({ category: 'MULTIMODAL', atdRtaOperation: ' ATD  7 ', eslOperation: '' }),
    ).toMatchObject({ atdRtaOperation: 'ATD 7', eslOperation: null });
  });

  it('keeps Yes, No and not answered apart', async () => {
    expect((await create({ category: 'EXPORT', partialShipment: true })).partialShipment).toBe(
      true,
    );
    const no = await create({ category: 'EXPORT', partialShipment: false });
    expect((await read(no.id)).partialShipment).toBe(false);
    const cleared = dataOf<OrderDto>(await save(no, { partialShipment: null }).expect(200));
    expect(cleared.partialShipment).toBeNull();
  });

  it('refuses the fields of another category on create and update, also an answered No', async () => {
    for (const category of ['LOCAL', 'IMPORT', 'EXPORT', 'TRANSPORT']) {
      const refused = await newOrder({ category, atdRtaOperation: 'A', eslOperation: 'E' });
      expect(refused.status).toBe(422);
      expect(fieldsOf(refused)).toEqual({
        atdRtaOperation: 'Only for Multimodal orders',
        eslOperation: 'Only for Multimodal orders',
      });
    }
    for (const category of ['LOCAL', 'IMPORT', 'MULTIMODAL', 'TRANSPORT']) {
      const refused = await newOrder({ category, partialShipment: false });
      expect(refused.status).toBe(422);
      expect(fieldsOf(refused)).toEqual({ partialShipment: 'Only for Export orders' });
    }
    const order = await create({ category: 'LOCAL' });
    expect(fieldsOf(await save(order, { eslOperation: 'E' }).expect(422))).toEqual({
      eslOperation: 'Only for Multimodal orders',
    });
  });

  it('is refused by the service itself, not only by the request check', async () => {
    const context = {
      actor: { id: adminUser.id, username: adminUser.username },
      request: { requestId: randomUUID(), ipAddress: undefined, userAgent: undefined },
      permissions: new Set<never>(),
    };
    await expect(
      container.orders.create(
        {
          ...details(),
          orderNumber: `BL-CAT-${randomUUID().slice(0, 8).toUpperCase()}`,
          category: 'IMPORT',
          partialShipment: true,
          shipmentType: 'BULK',
          bulk: { quantity: '10', quantityUnit: 'MT', weightTons: '10' },
        },
        context,
      ),
    ).rejects.toMatchObject({ fields: { partialShipment: 'Only for Export orders' } });
  });
});

describe('changing the category', () => {
  it('clears the old fields and keeps their values in the audit history', async () => {
    const order = await create({
      category: 'MULTIMODAL',
      atdRtaOperation: 'ATD-7',
      eslOperation: 'ESL-9',
    });
    // After Processing too: the category is open until the order is Completed.
    await container.prisma.order.update({
      where: { id: order.id },
      data: { status: 'PROCESSING', version: { increment: 1 } },
    });
    const changed = dataOf<OrderDto>(
      await save(await read(order.id), { category: 'EXPORT', partialShipment: false }).expect(200),
    );
    expect(changed).toMatchObject({
      status: 'PROCESSING',
      category: 'EXPORT',
      atdRtaOperation: null,
      eslOperation: null,
      partialShipment: false,
      chargesTotalUsd: order.chargesTotalUsd,
    });
    const event = await container.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'order.updated', entityId: order.id },
    });
    expect(event.changes).toEqual({
      category: { from: 'MULTIMODAL', to: 'EXPORT' },
      atdRtaOperation: { from: 'ATD-7', to: null },
      eslOperation: { from: 'ESL-9', to: null },
      partialShipment: { from: null, to: false },
    });
  });

  it('never clears a category that is set', async () => {
    const order = await create({ category: 'IMPORT' });
    expect(fieldsOf(await save(order, { category: null }).expect(422))).toEqual({
      category: 'The category can change but not be cleared',
    });
    await save(order, { category: undefined }).expect(422);
    expect(await read(order.id)).toMatchObject({ category: 'IMPORT', version: order.version });
  });
});

describe('orders from before categories', () => {
  it('can be saved without a category, and then given one', async () => {
    const created = await create({ category: 'IMPORT' });
    await removeCategory(created.id);
    const order = await read(created.id);
    expect(order.category).toBeNull();
    expect(fieldsOf(await save(order, { partialShipment: true }).expect(422))).toEqual({
      partialShipment: 'Only for Export orders',
    });
    const saved = dataOf<OrderDto>(await save(order, { remarks: 'Checked' }).expect(200));
    expect(saved.category).toBeNull();
    const set = dataOf<OrderDto>(await save(saved, { category: 'TRANSPORT' }).expect(200));
    expect(set.category).toBe('TRANSPORT');
    await save(set, { category: null }).expect(422);
  });

  it('stay "Not set" once Completed, and still open, print, report and reopen', async () => {
    const created = await create({ category: 'IMPORT' });
    await shipWholeOrder(container, created.id, adminUser);
    await removeCategory(created.id);
    const order = await read(created.id);
    expect(order).toMatchObject({ status: 'COMPLETED', category: null });
    await save(order, { category: 'IMPORT' }).expect(409);

    const [waybill] = dataOf<{ id: string; version: number; waybillNumber: string }[]>(
      await admin.get(`/api/v1/waybills?orderId=${order.id}`).expect(200),
    );
    if (!waybill) throw new Error('expected a waybill');
    const printed = await admin
      .post(`/api/v1/waybills/${waybill.id}/outputs`, { revision: 1, purpose: 'PRINT' })
      .expect(200);
    expect(printed.headers['content-type']).toBe('application/pdf');
    await admin.get(`/api/v1/reports/expenses-by-order/${order.id}`).expect(200);
    await admin.get(`/api/v1/reports/customer-operation/${order.id}`).expect(200);
    const dashboard = dataOf<{ rows: { items: { orderNumber: string }[] } }>(
      await admin
        .get(`/api/v1/reports/order-dashboard?customerId=${customerId}&classification=COMPLETED`)
        .expect(200),
    );
    expect(dashboard.rows.items.map((row) => row.orderNumber)).toContain(order.orderNumber);

    await admin
      .post(`/api/v1/waybills/${waybill.id}/reversal`, {
        version: waybill.version,
        reason: 'Waybill issued against the wrong vehicle movement',
        confirmation: waybill.waybillNumber,
      })
      .expect(200);
    const reopened = await read(order.id);
    expect(reopened).toMatchObject({ status: 'PROCESSING', category: null });
    await save(reopened, { category: 'LOCAL' }).expect(200);
  });
});

describe('the category filter', () => {
  it('takes several categories and "Not set", together with every other filter', async () => {
    const goods = `Filter ${randomUUID().slice(0, 8)}`;
    const make = (category: string) => create({ category, goodsDescription: goods });
    const imported = await make('IMPORT');
    const exported = await make('EXPORT');
    const unset = await make('LOCAL');
    const completed = await make('LOCAL');
    await shipWholeOrder(container, completed.id, adminUser);
    await removeCategory(unset.id);
    await removeCategory(completed.id);
    const other = await create({ category: 'IMPORT' });

    const find = async (query: string) =>
      dataOf<OrderDto[]>(
        await admin
          .get(`/api/v1/orders?customerId=${customerId}&pageSize=100&${query}`)
          .expect(200),
      )
        .map((row) => row.id)
        .sort();
    const ids = (...orders: OrderDto[]) => orders.map((order) => order.id).sort();
    const search = `search=${encodeURIComponent(goods)}`;

    expect(await find(search)).toEqual(ids(imported, exported, unset, completed));
    expect(await find(`${search}&category=IMPORT`)).toEqual(ids(imported));
    expect(await find(`${search}&category=IMPORT,EXPORT`)).toEqual(ids(imported, exported));
    expect(await find(`${search}&category=NOT_SET`)).toEqual(ids(unset, completed));
    expect(await find(`${search}&category=EXPORT,NOT_SET`)).toEqual(
      ids(exported, unset, completed),
    );
    expect(await find(`${search}&category=NOT_SET&status=COMPLETED`)).toEqual(ids(completed));
    expect(await find(`${search}&category=NOT_SET&status=PENDING&shipmentType=BULK`)).toEqual(
      ids(unset),
    );
    expect(await find(`${search}&category=NOT_SET&shipmentType=CONTAINER`)).toEqual([]);
    expect(await find('category=IMPORT')).toContain(other.id);
    await admin.get('/api/v1/orders?category=TRANSIT').expect(422);
  });
});

describe('the database rules', () => {
  const update = (id: string, data: object) =>
    container.prisma.order.update({ where: { id }, data });

  it('refuse what the API refuses', async () => {
    const order = await create({ category: 'IMPORT' });
    await expect(update(order.id, { partialShipment: false })).rejects.toThrow(
      /orders_category_fields_chk/,
    );
    await expect(update(order.id, { atdRtaOperation: 'A' })).rejects.toThrow(
      /orders_category_fields_chk/,
    );
    await expect(update(order.id, { category: null })).rejects.toThrow(/not be cleared/);
    await expect(
      update(order.id, { category: 'MULTIMODAL', eslOperation: ' untrimmed' }),
    ).rejects.toThrow(/orders_esl_operation_chk/);

    // An order without a category takes no field either.
    await removeCategory(order.id);
    await expect(update(order.id, { eslOperation: 'E' })).rejects.toThrow(
      /orders_category_fields_chk/,
    );
  });

  it('refuse a new order without a category', async () => {
    await expect(
      container.prisma.order.create({
        data: {
          orderNumber: `BL-CAT-${randomUUID().slice(0, 8).toUpperCase()}`,
          customerId,
          agentId,
          orderDate: new Date('2025-06-02'),
          goodsDescription: 'Bulk cement',
          shipmentType: 'BULK',
          bulkQuantity: '1',
          bulkQuantityUnit: 'MT',
          bulkWeightTons: '1',
          createdByUserId: adminUser.id,
          updatedByUserId: adminUser.id,
        },
      }),
    ).rejects.toThrow(/needs a category/);
  });

  it('lock the category and its fields of a Completed order', async () => {
    const order = await create({ category: 'EXPORT' });
    await shipWholeOrder(container, order.id, adminUser);
    await expect(update(order.id, { category: 'IMPORT' })).rejects.toThrow(/Completed order/);
    await expect(update(order.id, { partialShipment: true })).rejects.toThrow(/Completed order/);
  });
});
