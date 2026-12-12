import type { PermissionCode, ShipmentProgress, WaybillDetail } from '@lcs/contracts';
import { describe, expect, it } from 'vitest';

import { statusSteps } from '../app/(app)/orders/order-display';
import {
  allocationOutcome,
  allocationText,
  barShares,
  bulkWeightKg,
  copyTitle,
  quantityText,
  revisionLabel,
  sumWeights,
  typedQuantity,
} from '../app/(app)/waybills/waybill-display';
import { buildWaybillRequest } from '../app/(app)/waybills/waybill-form-screen';
import { remainingNote, waybillTimeline } from '../app/(app)/waybills/waybill-parts';
import type { SectionAccess } from '../components/records/section-tab-model';
import {
  createItemsFor,
  moreSections,
  NAVIGATION_ITEMS,
  navigationState,
} from '../components/shell/navigation-items';
import { fileNameFrom } from './api/client';

const ALL_MODULES: SectionAccess['modules'] = [
  'identity',
  'master-data',
  'orders',
  'operations',
  'waybills',
];

function access(permissions: PermissionCode[], modules = ALL_MODULES) {
  return { permissions, modules };
}

const waybillsItem = () => {
  const item = NAVIGATION_ITEMS.find((candidate) => candidate.label === 'Waybills');
  if (!item) throw new Error('Waybills navigation item missing');
  return item;
};

const containers = (planned: string, shipped: string): ShipmentProgress => ({
  unit: 'CONTAINER',
  planned,
  shipped,
  remaining: String(Number(planned) - Number(shipped)),
});

const bulk = (planned: string, shipped: string): ShipmentProgress => ({
  unit: 'MT',
  planned,
  shipped,
  remaining: '0',
});

describe('waybills navigation', () => {
  it('links to Waybills for readers, hides it from others, disables it while the module is off', () => {
    expect(navigationState(waybillsItem(), access(['waybills.view']))).toBe('link');
    expect(navigationState(waybillsItem(), access(['orders.view']))).toBe('hidden');
    expect(
      navigationState(
        waybillsItem(),
        access(['waybills.view'], ['identity', 'master-data', 'orders', 'operations']),
      ),
    ).toBe('unavailable');
  });

  it('offers "Waybill" in the Create menu only with waybills.manage and waybills.view', () => {
    const labels = (permissions: PermissionCode[]) =>
      createItemsFor(access(permissions)).map((item) => item.label);
    expect(labels(['waybills.manage', 'waybills.view'])).toContain('Waybill');
    expect(labels(['waybills.manage'])).not.toContain('Waybill');
  });

  it('keeps Waybills out of "More" (it has its own bottom-bar entry)', () => {
    expect(moreSections(access(['waybills.view'])).map((item) => item.label)).not.toContain(
      'Waybills',
    );
  });
});

describe('allocation arithmetic (spec 5.2)', () => {
  it('previews the status a container waybill leads to', () => {
    expect(allocationOutcome(containers('2', '0'), '1', 'PROCESSING')).toEqual({
      valid: true,
      shippedAfter: '1',
      remainingAfter: '1',
      statusAfter: 'PARTIALLY_SHIPPED',
    });
    expect(allocationOutcome(containers('2', '1'), '1', 'GOODS_IN_FREEZONE').statusAfter).toBe(
      'COMPLETED',
    );
    expect(allocationOutcome(containers('2', '0'), '0', 'PROCESSING').valid).toBe(false);
  });

  it('refuses more than remains of a bulk order, exactly', () => {
    expect(allocationOutcome(bulk('1000.0000', '250.0000'), '750', 'PROCESSING')).toMatchObject({
      valid: true,
      remainingAfter: '0.0000',
      statusAfter: 'COMPLETED',
    });
    expect(allocationOutcome(bulk('1000.0000', '250.0000'), '750.0001', 'PROCESSING').valid).toBe(
      false,
    );
    expect(allocationOutcome(bulk('1000.0000', '250.0000'), 'abc', 'PROCESSING').valid).toBe(false);
  });

  it('reads typed quantities and derives default weights', () => {
    expect(typedQuantity(' 1,250.5 ')).toBe('1250.5');
    expect(typedQuantity('1.23456')).toBeNull();
    expect(bulkWeightKg('400', 'MT')).toBe('400000');
    expect(bulkWeightKg('12.5', 'MT')).toBe('12500');
    expect(bulkWeightKg('400', 'BAG')).toBeNull();
    expect(sumWeights(['19600.0000', '18900.5'])).toBe('38500.5');
  });

  it('splits the bulk progress bar', () => {
    expect(barShares(bulk('1000', '250'), '400')).toEqual({
      shipped: 25,
      current: 40,
      remaining: 35,
    });
    expect(barShares(bulk('1000', '250'), '9000').current).toBe(75);
  });
});

describe('waybill text', () => {
  it('names allocations and revisions as the templates do', () => {
    expect(quantityText('1', 'CONTAINER')).toBe('1 container');
    expect(quantityText('2', 'CONTAINER')).toBe('2 containers');
    expect(quantityText('400.0000', 'MT')).toBe('400 MT');
    expect(allocationText({ allocation: { quantity: '250.0000', unit: 'MT' } })).toBe(
      '250 MT bulk',
    );
    expect(revisionLabel(1)).toBe('Revision 1 · Original');
    expect(revisionLabel(2)).toBe('Revision 2 · Corrected');
  });

  it('reads the PDF file name from Content-Disposition', () => {
    expect(
      fileNameFrom(
        `attachment; filename="WB-000184-rev1.pdf"; filename*=UTF-8''WB-000184-rev1.pdf`,
      ),
    ).toBe('WB-000184-rev1.pdf');
    expect(fileNameFrom('inline; filename="a.pdf"')).toBe('a.pdf');
    expect(fileNameFrom(null)).toBeNull();
  });

  it('builds the request of the chosen shipment type', () => {
    const values = {
      driverName: 'Abdi Hassan',
      vehiclePlate: 'dj-4587',
      waybillDate: '2026-12-11',
      checkpoint: 'PK12 Gate',
      finalDestination: 'Addis Ababa',
      inspectionLocation: 'GALAFI' as const,
      weightKg: '19600',
      tariffDestinationUsd: '420',
      tariffReturnUsd: '90',
      goodsDescription: 'Fertilizer',
    };
    const order = { id: '0b9f2c3e-6a39-4d55-9a54-1d0f0e5f2a11' };
    expect(
      buildWaybillRequest({ ...order, shipmentType: 'CONTAINER' }, values, {
        containerIds: ['c1'],
        quantity: '',
      }),
    ).toMatchObject({ shipmentType: 'CONTAINER', containerIds: ['c1'], tariffReturnUsd: '90' });
    const bulkRequest = buildWaybillRequest({ ...order, shipmentType: 'BULK' }, values, {
      containerIds: [],
      quantity: '400',
    });
    expect(bulkRequest).toMatchObject({ shipmentType: 'BULK', quantity: '400' });
    expect('tariffReturnUsd' in bulkRequest).toBe(false);
  });
});

describe('waybill history', () => {
  const user = { id: '9d7f5a2b-1c3e-4f60-8a9b-0c1d2e3f4a5b', displayName: 'Mekdes Tadesse' };
  const waybill = {
    waybillNumber: 'WB-000184',
    createdAt: '2026-12-06T11:40:00.000Z',
    createdBy: user,
    allocation: { quantity: '1', unit: 'CONTAINER' },
    statusEffect: { from: 'GOODS_IN_FREEZONE', to: 'PARTIALLY_SHIPPED' },
    revisions: [
      { revision: 1, reason: null, createdAt: '2026-12-06T11:40:00.000Z', createdBy: user },
      {
        revision: 2,
        reason: 'Vehicle plate recorded incorrectly',
        createdAt: '2026-12-11T11:40:00.000Z',
        createdBy: user,
      },
    ],
    outputs: [
      {
        id: 'o1',
        revision: 1,
        purpose: 'PRINT',
        sequence: 1,
        reason: null,
        createdAt: '2026-12-06T11:41:00.000Z',
        createdBy: user,
      },
    ],
    reversal: null,
    order: { progress: containers('2', '1') },
  } as unknown as WaybillDetail;

  it('lists the commit, copies and corrections in time order', () => {
    expect(waybillTimeline(waybill).map((entry) => entry.title)).toEqual([
      'Committed',
      'Printed (issue) · revision 1',
      'Corrected (revision 2)',
    ]);
    expect(copyTitle({ ...waybill.outputs[0]!, sequence: 3, purpose: 'DOWNLOAD' })).toBe(
      'Downloaded (reprint 2)',
    );
  });

  it('says what remains of the order', () => {
    expect(remainingNote(waybill.order)).toBe('1 container remains');
    expect(
      remainingNote({
        ...waybill.order,
        progress: { ...bulk('1000', '650'), remaining: '350.0000' },
      }),
    ).toBe('350 MT remain');
    expect(remainingNote({ ...waybill.order, progress: containers('2', '2') })).toBe(
      'Nothing remains to ship',
    );
  });
});

describe('order status steps (ADR 0008)', () => {
  it('leaves out Goods in Freezone when the order shipped from Processing', () => {
    const shippedFromProcessing = statusSteps('PARTIALLY_SHIPPED', [
      'PENDING',
      'PROCESSING',
      'PARTIALLY_SHIPPED',
    ]).map((step) => step.status);
    expect(shippedFromProcessing).toEqual([
      'PENDING',
      'PROCESSING',
      'PARTIALLY_SHIPPED',
      'COMPLETED',
    ]);
    expect(statusSteps('PROCESSING', ['PENDING', 'PROCESSING']).map((step) => step.status)).toEqual(
      ['PENDING', 'PROCESSING', 'GOODS_IN_FREEZONE', 'COMPLETED'],
    );
  });
});
