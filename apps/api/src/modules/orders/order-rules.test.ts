import { ORDER_STATUSES, type OrderChargeKind } from '@lcs/contracts';
import { describe, expect, it } from 'vitest';

import { AppError } from '../../lib/errors.js';
import { Prisma } from '../../lib/prisma.js';
import {
  type AppliedRate,
  calculateCharges,
  chargeAmount,
  chargeQuantities,
  compareChargeKinds,
} from './order-charges.js';
import type { ContainerRow } from './order-mapping.js';
import { canTransition, ORDER_STATUS_TRANSITIONS, orderEditRules } from './order-status.js';
import { reconcileContainers } from './orders.service.js';

const rate = (id: string, amountUsd: string): AppliedRate => ({
  id,
  amountUsd,
  effectiveDate: '2000-01-01',
});

const CLIENT_RATES = new Map<OrderChargeKind, AppliedRate>([
  ['FILE_COST', rate('file', '30')],
  ['SERVICE_CHARGE_20FT', rate('20', '250')],
  ['SERVICE_CHARGE_40FT', rate('40', '400')],
  ['SERVICE_CHARGE_BULK_TON', rate('ton', '6')],
]);

const fixed = (lines: ReturnType<typeof calculateCharges>['lines']) =>
  lines.map((line) => [line.kind, line.quantity.toFixed(), line.amountUsd.toFixed(4)]);

describe('automatic order charges (OPS 06)', () => {
  it('charges USD 30 File Cost and USD 250 / 400 per planned 20 / 40-foot container', () => {
    const result = calculateCharges(
      { shipmentType: 'CONTAINER', planned20ft: 2, planned40ft: 3, weightTons: null },
      CLIENT_RATES,
    );
    expect(fixed(result.lines)).toEqual([
      ['FILE_COST', '1', '30.0000'],
      ['SERVICE_CHARGE_20FT', '2', '500.0000'],
      ['SERVICE_CHARGE_40FT', '3', '1200.0000'],
    ]);
    expect(result.totalUsd.toFixed(4)).toBe('1730.0000');
    expect(result.lines[1]?.rate.id).toBe('20');
  });

  it('charges USD 6 per bulk ton on the weight to three decimals, never rounding it', () => {
    const result = calculateCharges(
      { shipmentType: 'BULK', planned20ft: 0, planned40ft: 0, weightTons: '1000.125' },
      CLIENT_RATES,
    );
    expect(fixed(result.lines)).toEqual([
      ['FILE_COST', '1', '30.0000'],
      ['SERVICE_CHARGE_BULK_TON', '1000.125', '6000.7500'],
    ]);
    expect(result.totalUsd.toFixed(4)).toBe('6030.7500');
  });

  it('adds no line for a size without planned containers, or for a missing bulk weight', () => {
    expect(
      chargeQuantities({
        shipmentType: 'CONTAINER',
        planned20ft: 0,
        planned40ft: 1,
        weightTons: null,
      }).map((line) => line.kind),
    ).toEqual(['FILE_COST', 'SERVICE_CHARGE_40FT']);
    expect(
      chargeQuantities({
        shipmentType: 'BULK',
        planned20ft: 0,
        planned40ft: 0,
        weightTons: null,
      }).map((line) => line.kind),
    ).toEqual(['FILE_COST']);
  });

  it('uses decimal arithmetic and rounds half up to cents, like the database (FIN 04; ADR 0013)', () => {
    // 0.1 + 0.2 style binary errors would show here with floating point.
    expect(chargeAmount(new Prisma.Decimal('0.3'), new Prisma.Decimal('0.1')).toFixed(4)).toBe(
      '0.0300',
    );
    // 12.345 t × 6.25 = 77.15625 -> 77.16
    expect(chargeAmount(new Prisma.Decimal('12.345'), new Prisma.Decimal('6.25')).toFixed(4)).toBe(
      '77.1600',
    );
    // 0.002 × 2.5 = 0.005 exactly -> 0.01
    expect(chargeAmount(new Prisma.Decimal('0.002'), new Prisma.Decimal('2.5')).toFixed(4)).toBe(
      '0.0100',
    );
    expect(
      chargeAmount(new Prisma.Decimal('999999999.999'), new Prisma.Decimal('99999.99')).toFixed(4),
    ).toBe('99999989999900.0000');
  });

  it('fails loudly when a needed rate is missing', () => {
    expect(() =>
      calculateCharges(
        { shipmentType: 'CONTAINER', planned20ft: 1, planned40ft: 0, weightTons: null },
        new Map([['FILE_COST', rate('file', '30')]]),
      ),
    ).toThrow(/SERVICE_CHARGE_20FT/);
  });

  it('lists File Cost first, then the Service Charge lines', () => {
    const kinds: OrderChargeKind[] = [
      'SERVICE_CHARGE_BULK_TON',
      'FILE_COST',
      'SERVICE_CHARGE_40FT',
    ];
    expect([...kinds].sort(compareChargeKinds)).toEqual([
      'FILE_COST',
      'SERVICE_CHARGE_40FT',
      'SERVICE_CHARGE_BULK_TON',
    ]);
  });
});

describe('order state machine (spec 5.1, ORD 08; ADR 0008)', () => {
  it('allows exactly the transitions of the specification and the waybill rules', () => {
    const allowed = ORDER_STATUSES.flatMap((from) =>
      ORDER_STATUSES.filter((to) => canTransition(from, to)).map((to) => `${from}>${to}`),
    );
    expect(allowed.sort()).toEqual(
      [
        'PENDING>PROCESSING',
        'PROCESSING>GOODS_IN_FREEZONE',
        // Waybills ship orders from Processing on (ADR 0008).
        'PROCESSING>PARTIALLY_SHIPPED',
        'PROCESSING>COMPLETED',
        'GOODS_IN_FREEZONE>PARTIALLY_SHIPPED',
        'GOODS_IN_FREEZONE>COMPLETED',
        'PARTIALLY_SHIPPED>COMPLETED',
        // A reversal returns the order to what its remaining waybills call for.
        'PARTIALLY_SHIPPED>PROCESSING',
        'PARTIALLY_SHIPPED>GOODS_IN_FREEZONE',
        'COMPLETED>PARTIALLY_SHIPPED',
        'COMPLETED>PROCESSING',
        'COMPLETED>GOODS_IN_FREEZONE',
      ].sort(),
    );
    expect(Object.keys(ORDER_STATUS_TRANSITIONS).sort()).toEqual([...ORDER_STATUSES].sort());
  });

  it('never skips the first operation or returns to Pending', () => {
    expect(canTransition('PENDING', 'COMPLETED')).toBe(false);
    expect(canTransition('PENDING', 'GOODS_IN_FREEZONE')).toBe(false);
    expect(canTransition('PENDING', 'PARTIALLY_SHIPPED')).toBe(false);
    expect(canTransition('GOODS_IN_FREEZONE', 'PROCESSING')).toBe(false);
    for (const status of ORDER_STATUSES) expect(canTransition(status, 'PENDING')).toBe(false);
  });
});

describe('what an update may change (ADR 0006, ADR 0008)', () => {
  it('lets a Pending order change everything', () => {
    expect(orderEditRules('PENDING', false)).toEqual({
      order: true,
      orderNumber: true,
      customer: true,
      shipmentType: true,
      shipmentTotals: true,
    });
  });

  it('keeps the order number, customer and shipment type once operations exist', () => {
    for (const status of ['PROCESSING', 'GOODS_IN_FREEZONE'] as const) {
      expect(orderEditRules(status, false)).toEqual({
        order: true,
        orderNumber: false,
        customer: false,
        shipmentType: false,
        shipmentTotals: true,
      });
    }
  });

  it('locks the shipment totals once a committed waybill ships part of the order', () => {
    expect(orderEditRules('PARTIALLY_SHIPPED', true)).toEqual({
      order: true,
      orderNumber: false,
      customer: false,
      shipmentType: false,
      shipmentTotals: false,
    });
  });

  it('locks a Completed order (ORD 10)', () => {
    expect(orderEditRules('COMPLETED', true)).toMatchObject({
      order: false,
      shipmentTotals: false,
    });
  });
});

describe('reconciling edited containers', () => {
  const row = (
    id: string,
    containerNumber: string,
    size: 'FT20' | 'FT40' = 'FT20',
  ): ContainerRow => ({
    id,
    orderId: 'order',
    containerNumber,
    numberKey: containerNumber.replace(/[^A-Z0-9]/g, ''),
    sealNumber: `SEAL-${id}`,
    size,
    weightKg: new Prisma.Decimal('1000'),
    orderOpen: true,
    removedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const input = (
    existing: ContainerRow,
    changes: Partial<{ containerNumber: string; weightKg: string }> = {},
  ) => ({
    id: existing.id,
    containerNumber: existing.containerNumber,
    sealNumber: existing.sealNumber,
    size: existing.size,
    weightKg: '1000.0000',
    ...changes,
  });

  const a = row('a', 'AAAU-000001-1');
  const b = row('b', 'BBBU-000002-2', 'FT40');

  it('leaves unchanged rows alone, updates changed ones, adds new ones and removes left-out ones', () => {
    const result = reconcileContainers(
      [a, b],
      [
        input(a),
        { containerNumber: 'CCCU-000003-3', sealNumber: 'S', size: 'FT20', weightKg: '5' },
      ],
    );
    expect(result.remove).toEqual(['b']);
    expect(result.update).toEqual([]);
    expect(result.create.map((container) => container.containerNumber)).toEqual(['CCCU-000003-3']);

    const changed = reconcileContainers([a], [input(a, { weightKg: '1200' })]);
    expect(changed.update.map((update) => update.id)).toEqual(['a']);
  });

  it('re-records rows that take each other’s numbers instead of updating them in place', () => {
    const result = reconcileContainers(
      [a, b],
      [
        input(a, { containerNumber: b.containerNumber }),
        input(b, { containerNumber: a.containerNumber }),
      ],
    );
    expect(result.update).toEqual([]);
    expect([...result.remove].sort()).toEqual(['a', 'b']);
    expect(result.create.map((container) => [container.id, container.containerNumber])).toEqual([
      [undefined, b.containerNumber],
      [undefined, a.containerNumber],
    ]);
  });

  it('refuses a container id that is not an active container of the order', () => {
    const unknown = { ...input(a), id: '00000000-0000-4000-8000-000000000000' };
    let thrown: unknown;
    try {
      reconcileContainers([a], [unknown]);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AppError);
    expect((thrown as AppError).code).toBe('VALIDATION_ERROR');
    expect((thrown as AppError).fields).toEqual({
      'containers.0.id': 'This container is no longer on the order. Reload the order',
    });
  });
});
