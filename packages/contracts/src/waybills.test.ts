import { describe, expect, it } from 'vitest';

import { ORDER_STATUSES } from './orders.js';
import { PERMISSION_CATALOGUE } from './permissions.js';
import {
  acceptsWaybills,
  CorrectWaybillRequestSchema,
  CreateWaybillRequestSchema,
  formatQuantityUnits,
  formatWaybillNumber,
  quantityUnits,
  ReverseWaybillRequestSchema,
  shipmentStatus,
  WAYBILL_NUMBER_PATTERN,
  WaybillListQuerySchema,
  WaybillOutputRequestSchema,
} from './waybills.js';

const ORDER_ID = '0b9f2c3e-6a39-4d55-9a54-1d0f0e5f2a11';
const CONTAINER_A = '6c1b6f4e-3d2b-4c87-8c11-2a7c9a1d5b22';
const CONTAINER_B = '9d7f5a2b-1c3e-4f60-8a9b-0c1d2e3f4a5b';

const details = {
  driverName: '  Abdi   Hassan ',
  vehiclePlate: ' dj-4587 ',
  waybillDate: '2026-12-11',
  checkpoint: 'PK12 Gate',
  finalDestination: 'Addis Ababa',
  inspectionLocation: 'GALAFI',
  weightKg: '19,600',
  tariffDestinationUsd: '420.00',
  goodsDescription: 'Fertilizer',
};

const containerWaybill = {
  orderId: ORDER_ID,
  shipmentType: 'CONTAINER',
  containerIds: [CONTAINER_A],
  ...details,
  tariffReturnUsd: '90',
};

const bulkWaybill = {
  orderId: ORDER_ID,
  shipmentType: 'BULK',
  quantity: '400',
  ...details,
};

const issues = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((issue) => issue.path.join('.')) ?? [];

describe('waybill numbers', () => {
  it('are WB- and a six-digit sequence', () => {
    expect(formatWaybillNumber(1)).toBe('WB-000001');
    expect(formatWaybillNumber(184)).toBe('WB-000184');
    expect(WAYBILL_NUMBER_PATTERN.test('WB-000184')).toBe(true);
    expect(WAYBILL_NUMBER_PATTERN.test('WB-184')).toBe(false);
  });
});

describe('shipment arithmetic (spec 5.2)', () => {
  it('compares quantities exactly as ten-thousandths', () => {
    expect(quantityUnits('1000')).toBe(10_000_000n);
    expect(quantityUnits('0.0001')).toBe(1n);
    expect(quantityUnits('1,250.5')).toBe(12_505_000n);
    expect(formatQuantityUnits(12_505_000n)).toBe('1250.5000');
    expect(formatQuantityUnits(-5n)).toBe('-0.0005');
    expect(() => quantityUnits('1.23456')).toThrow();
  });

  it('derives Partially Shipped and Completed from the shipped amount', () => {
    expect(shipmentStatus('2', '0', 'GOODS_IN_FREEZONE')).toBe('GOODS_IN_FREEZONE');
    expect(shipmentStatus('2', '0', 'PROCESSING')).toBe('PROCESSING');
    expect(shipmentStatus('2', '1', 'PROCESSING')).toBe('PARTIALLY_SHIPPED');
    expect(shipmentStatus('2', '2', 'GOODS_IN_FREEZONE')).toBe('COMPLETED');
    expect(shipmentStatus('1000.0000', '999.9999', 'PROCESSING')).toBe('PARTIALLY_SHIPPED');
    expect(shipmentStatus('1000', '1000.0000', 'PROCESSING')).toBe('COMPLETED');
  });

  it('takes waybills from Processing to Partially Shipped (ADR 0008)', () => {
    expect(ORDER_STATUSES.filter(acceptsWaybills)).toEqual([
      'PROCESSING',
      'GOODS_IN_FREEZONE',
      'PARTIALLY_SHIPPED',
    ]);
  });
});

describe('CreateWaybillRequestSchema', () => {
  it('normalises a container waybill', () => {
    const parsed = CreateWaybillRequestSchema.parse(containerWaybill);
    expect(parsed).toMatchObject({
      driverName: 'Abdi Hassan',
      vehiclePlate: 'DJ-4587',
      weightKg: '19600',
      tariffReturnUsd: '90',
    });
  });

  it('requires the return tariff for containers and refuses it for bulk', () => {
    const { tariffReturnUsd: _omitted, ...withoutReturn } = containerWaybill;
    expect(issues(CreateWaybillRequestSchema.safeParse(withoutReturn))).toEqual([
      'tariffReturnUsd',
    ]);
    expect(CreateWaybillRequestSchema.safeParse(bulkWaybill).success).toBe(true);
    expect(
      issues(CreateWaybillRequestSchema.safeParse({ ...bulkWaybill, tariffReturnUsd: '90' })),
    ).toEqual(['tariffReturnUsd']);
  });

  it('refuses mixed allocations, duplicates and empty selections', () => {
    expect(
      CreateWaybillRequestSchema.safeParse({ ...bulkWaybill, containerIds: [CONTAINER_A] }).success,
    ).toBe(false);
    expect(
      issues(
        CreateWaybillRequestSchema.safeParse({
          ...containerWaybill,
          containerIds: [CONTAINER_A, CONTAINER_B, CONTAINER_A],
        }),
      ),
    ).toEqual(['containerIds.2']);
    expect(
      issues(CreateWaybillRequestSchema.safeParse({ ...containerWaybill, containerIds: [] })),
    ).toEqual(['containerIds']);
    expect(issues(CreateWaybillRequestSchema.safeParse({ ...bulkWaybill, quantity: '0' }))).toEqual(
      ['quantity'],
    );
  });

  it('checks the plate, the inspection location and unknown fields', () => {
    expect(
      issues(CreateWaybillRequestSchema.safeParse({ ...bulkWaybill, vehiclePlate: 'D' })),
    ).toEqual(['vehiclePlate']);
    expect(
      issues(CreateWaybillRequestSchema.safeParse({ ...bulkWaybill, inspectionLocation: 'MOJO' })),
    ).toEqual(['inspectionLocation']);
    expect(
      CreateWaybillRequestSchema.safeParse({ ...bulkWaybill, waybillNumber: 'WB-000001' }).success,
    ).toBe(false);
  });
});

describe('corrections, reversals and copies', () => {
  it('needs a version and a reason to correct', () => {
    expect(issues(CorrectWaybillRequestSchema.safeParse({ ...details }))).toEqual([
      'version',
      'reason',
    ]);
    expect(
      CorrectWaybillRequestSchema.safeParse({ ...details, version: 1, reason: 'Plate typo' })
        .success,
    ).toBe(true);
  });

  it('normalises the typed confirmation', () => {
    expect(
      ReverseWaybillRequestSchema.parse({
        version: 2,
        reason: 'Wrong truck',
        confirmation: ' wb-000184',
      }).confirmation,
    ).toBe('WB-000184');
  });

  it('records a copy for a revision with an optional reason', () => {
    expect(
      WaybillOutputRequestSchema.parse({ revision: 1, purpose: 'PRINT' }).reason,
    ).toBeUndefined();
    expect(WaybillOutputRequestSchema.safeParse({ revision: 0, purpose: 'PRINT' }).success).toBe(
      false,
    );
  });

  it('lists by status, shipment type and date range', () => {
    const query = WaybillListQuerySchema.parse({
      status: 'COMMITTED,REVERSED',
      shipmentType: 'BULK',
    });
    expect(query).toMatchObject({
      status: ['COMMITTED', 'REVERSED'],
      sort: 'waybillDate',
      order: 'desc',
    });
    expect(WaybillListQuerySchema.safeParse({ from: '2026-12-10', to: '2026-12-01' }).success).toBe(
      false,
    );
  });
});

describe('permissions', () => {
  it('belong to the waybills module', () => {
    const codes = Object.entries(PERMISSION_CATALOGUE)
      .filter(([, definition]) => definition.module === 'waybills')
      .map(([code]) => code);
    expect(codes).toEqual([
      'waybills.view',
      'waybills.manage',
      'waybills.correct',
      'waybills.reverse',
    ]);
  });
});
