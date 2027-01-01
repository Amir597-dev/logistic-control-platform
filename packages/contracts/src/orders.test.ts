import { describe, expect, it } from 'vitest';

import {
  containerNumberKey,
  CreateOrderRequestSchema,
  normalizeOrderNumber,
  OrderChargePreviewQuerySchema,
  OrderListQuerySchema,
  UpdateOrderRequestSchema,
} from './orders.js';
import { PERMISSION_CATALOGUE } from './permissions.js';

const IDS = {
  customer: '0b9f2c3e-6a39-4d55-9a54-1d0f0e5f2a11',
  agent: '6c1b6f4e-3d2b-4c87-8c11-2a7c9a1d5b22',
};

const base = {
  orderNumber: 'BL-DJ-2611268',
  orderDate: '2026-12-08',
  customerId: IDS.customer,
  agentId: IDS.agent,
  goodsDescription: 'Fertilizer',
  category: 'IMPORT',
};

const bulk = {
  ...base,
  shipmentType: 'BULK',
  bulk: { quantity: '1000', quantityUnit: 'MT', weightTons: '1000' },
};

const containers = {
  ...base,
  shipmentType: 'CONTAINER',
  containerPlan: { planned20ft: 2, planned40ft: 0 },
  containers: [
    {
      containerNumber: 'djku-204815-7',
      sealNumber: 'SEAL-88241',
      size: 'FT20',
      weightKg: '18,500',
    },
  ],
};

function issues(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) {
  return Object.fromEntries(
    (result.error?.issues ?? []).map((issue) => [issue.path.map(String).join('.'), issue.message]),
  );
}

describe('order number and container number', () => {
  it('normalises the order number to single-spaced capitals', () => {
    expect(normalizeOrderNumber('  bl-dj   2611268 ')).toBe('BL-DJ 2611268');
    expect(
      CreateOrderRequestSchema.parse({ ...bulk, orderNumber: ' bl/dj.1_2 ' }).orderNumber,
    ).toBe('BL/DJ.1_2');
  });

  it('rejects order numbers that are too short or use other characters', () => {
    for (const orderNumber of ['', 'AB', '-BL1', 'BL#1', `B${'L'.repeat(50)}`]) {
      expect(CreateOrderRequestSchema.safeParse({ ...bulk, orderNumber }).success).toBe(false);
    }
  });

  it('treats container numbers with the same letters and digits as the same container', () => {
    expect(containerNumberKey('MSCU-663201-4')).toBe('MSCU6632014');
    expect(containerNumberKey('mscu 6632014')).toBe('MSCU6632014');
    const parsed = CreateOrderRequestSchema.parse(containers);
    expect(parsed.shipmentType === 'CONTAINER' && parsed.containers[0]).toMatchObject({
      containerNumber: 'DJKU-204815-7',
      weightKg: '18500',
    });
  });
});

describe('order requests', () => {
  it('accepts a bulk order and a container order with containers to come later', () => {
    expect(CreateOrderRequestSchema.safeParse(bulk).success).toBe(true);
    const parsed = CreateOrderRequestSchema.parse({ ...containers, containers: undefined });
    expect(parsed.shipmentType === 'CONTAINER' && parsed.containers).toEqual([]);
  });

  it('rejects mixed detail structures (ORD 03) and unknown fields', () => {
    expect(
      CreateOrderRequestSchema.safeParse({ ...bulk, containerPlan: containers.containerPlan })
        .success,
    ).toBe(false);
    expect(CreateOrderRequestSchema.safeParse({ ...containers, bulk: bulk.bulk }).success).toBe(
      false,
    );
    expect(CreateOrderRequestSchema.safeParse({ ...bulk, status: 'COMPLETED' }).success).toBe(
      false,
    );
    expect(CreateOrderRequestSchema.safeParse({ ...bulk, shipmentType: 'TANKER' }).success).toBe(
      false,
    );
  });

  it('requires positive quantities with declared units and limited decimals (ORD 04)', () => {
    const result = CreateOrderRequestSchema.safeParse({
      ...bulk,
      bulk: { quantity: '-5', quantityUnit: 'KG', weightTons: '10.1234' },
    });
    expect(Object.keys(issues(result)).sort()).toEqual([
      'bulk.quantity',
      'bulk.quantityUnit',
      'bulk.weightTons',
    ]);
    expect(
      CreateOrderRequestSchema.safeParse({ ...bulk, bulk: { ...bulk.bulk, weightTons: '0.000' } })
        .success,
    ).toBe(false);
  });

  it('checks the container plan: something planned, no size over its plan, no duplicate (ORD 05)', () => {
    expect(
      issues(
        CreateOrderRequestSchema.safeParse({
          ...containers,
          containerPlan: { planned20ft: 0, planned40ft: 0 },
          containers: [],
        }),
      ),
    ).toEqual({ 'containerPlan.planned20ft': 'Plan at least one container' });

    expect(
      issues(
        CreateOrderRequestSchema.safeParse({
          ...containers,
          containerPlan: { planned20ft: 1, planned40ft: 1 },
          containers: [
            { containerNumber: 'AAAU1234567', sealNumber: 'S1', size: 'FT40', weightKg: '1' },
            { containerNumber: 'BBBU1234567', sealNumber: 'S2', size: 'FT40', weightKg: '1' },
            { containerNumber: 'aaau 123456-7', sealNumber: 'S3', size: 'FT20', weightKg: '1' },
          ],
        }),
      ),
    ).toEqual({
      'containers.1.size': 'More 40 ft containers than planned',
      'containers.2.containerNumber': 'Already entered in row 1',
    });

    expect(
      CreateOrderRequestSchema.safeParse({
        ...containers,
        containerPlan: { planned20ft: 1.5, planned40ft: 0 },
      }).success,
    ).toBe(false);
  });

  it('requires the version on update and refuses the same container id twice', () => {
    expect(UpdateOrderRequestSchema.safeParse(bulk).success).toBe(false);
    const id = '9d7f5a2b-1c3e-4f60-8a9b-0c1d2e3f4a5b';
    const twice = UpdateOrderRequestSchema.safeParse({
      ...containers,
      version: 3,
      containers: [
        { id, containerNumber: 'AAAU1234567', sealNumber: 'S1', size: 'FT20', weightKg: '1' },
        { id, containerNumber: 'BBBU1234567', sealNumber: 'S2', size: 'FT20', weightKg: '1' },
      ],
    });
    expect(issues(twice)).toEqual({ 'containers.1.id': 'This container is listed twice' });
  });
});

describe('order category (ADR 0016)', () => {
  const save = (fields: object) =>
    issues(UpdateOrderRequestSchema.safeParse({ ...bulk, version: 1, ...fields }));
  const create = (fields: object) =>
    issues(CreateOrderRequestSchema.safeParse({ ...bulk, ...fields }));

  it('is required on a new order; an edit may keep an order without one', () => {
    expect(create({ category: undefined })).toEqual({ category: 'Select a category' });
    expect(create({ category: null })).toEqual({ category: 'Select a category' });
    expect(save({ category: null })).toEqual({});
    expect(save({ category: undefined })).toEqual({ category: 'Select a category' });
  });

  it('accepts only its own fields; No is an answer, null is not', () => {
    expect(create({ category: 'MULTIMODAL', atdRtaOperation: 'A', eslOperation: 'E' })).toEqual({});
    expect(create({ category: 'EXPORT', partialShipment: false })).toEqual({});
    expect(create({ category: 'IMPORT', atdRtaOperation: '', partialShipment: null })).toEqual({});
    expect(create({ category: 'IMPORT', partialShipment: false })).toEqual({
      partialShipment: 'Only for Export orders',
    });
    expect(save({ category: null, eslOperation: 'E' })).toEqual({
      eslOperation: 'Only for Multimodal orders',
    });
    expect(create({ category: 'EXPORT', partialShipment: 'yes' })).toEqual({
      partialShipment: 'Choose Yes or No',
    });
  });

  it('filters by several categories and by "Not set"', () => {
    expect(OrderListQuerySchema.parse({}).category).toEqual([]);
    expect(
      OrderListQuerySchema.parse({ category: 'IMPORT,NOT_SET', status: 'PENDING' }).category,
    ).toEqual(['IMPORT', 'NOT_SET']);
    expect(OrderListQuerySchema.safeParse({ category: 'TRANSIT' }).success).toBe(false);
  });
});

describe('order queries', () => {
  it('parses list filters and checks the date range', () => {
    const query = OrderListQuerySchema.parse({ status: 'PENDING,COMPLETED', shipmentType: 'BULK' });
    expect(query).toMatchObject({
      status: ['PENDING', 'COMPLETED'],
      sort: 'orderDate',
      order: 'desc',
      page: 1,
    });
    expect(OrderListQuerySchema.safeParse({ from: '2026-12-08', to: '2026-12-01' }).success).toBe(
      false,
    );
    expect(OrderListQuerySchema.safeParse({ sort: 'customerId' }).success).toBe(false);
  });

  it('coerces the charge preview counts from the query string', () => {
    expect(
      OrderChargePreviewQuerySchema.parse({
        orderDate: '2026-12-08',
        shipmentType: 'CONTAINER',
        planned20ft: '2',
      }),
    ).toMatchObject({ planned20ft: 2 });
    expect(
      OrderChargePreviewQuerySchema.safeParse({
        orderDate: '2026-12-08',
        shipmentType: 'CONTAINER',
        planned20ft: '-1',
      }).success,
    ).toBe(false);
  });
});

describe('order permissions', () => {
  it('belong to the orders module, so the module flag hides them', () => {
    expect(PERMISSION_CATALOGUE['orders.view'].module).toBe('orders');
    expect(PERMISSION_CATALOGUE['orders.manage'].module).toBe('orders');
  });
});
