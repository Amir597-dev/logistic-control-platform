import type { OrderDetail, PermissionCode } from '@lcs/contracts';
import { describe, expect, it } from 'vitest';

import {
  categoryLabel,
  categoryRows,
  chargeLineText,
  containerMatchText,
  customerLabel,
  formatUsd,
  planText,
  progressAmount,
  progressPercent,
  progressSummary,
  shipmentText,
  statusSteps,
} from '../app/(app)/orders/order-display';
import {
  buildOrderRequest,
  droppedCategoryFields,
  emptyContainerRow,
  emptyOrderValues,
  formFieldForPath,
  type OrderFormValues,
  orderToValues,
  syncContainerRows,
  validateOrderForm,
} from '../app/(app)/orders/order-form-model';
import type { SectionAccess } from '../components/records/section-tab-model';
import {
  createItemsFor,
  moreSections,
  NAVIGATION_ITEMS,
  navigationState,
} from '../components/shell/navigation-items';

const CUSTOMER_ID = '0b9f2c3e-6a39-4d55-9a54-1d0f0e5f2a11';
const AGENT_ID = '6c1b6f4e-3d2b-4c87-8c11-2a7c9a1d5b22';
const CONTAINER_ID = '9d7f5a2b-1c3e-4f60-8a9b-0c1d2e3f4a5b';

function access(
  permissions: PermissionCode[],
  modules: SectionAccess['modules'] = ['identity', 'master-data', 'orders'],
) {
  return { permissions, modules };
}

const orders = () => {
  const item = NAVIGATION_ITEMS.find((candidate) => candidate.label === 'Orders');
  if (!item) throw new Error('Orders navigation item missing');
  return item;
};

describe('orders navigation', () => {
  it('links to Orders for readers, hides it from others, and disables it while the module is off', () => {
    expect(navigationState(orders(), access(['orders.view']))).toBe('link');
    expect(navigationState(orders(), access(['customers.view']))).toBe('hidden');
    expect(navigationState(orders(), access(['orders.view'], ['identity', 'master-data']))).toBe(
      'unavailable',
    );
  });

  it('offers "Order" in the Create menu only with orders.manage and orders.view', () => {
    const labels = (permissions: PermissionCode[]) =>
      createItemsFor(access(permissions)).map((item) => item.label);
    expect(labels(['orders.manage', 'orders.view'])).toContain('Order');
    expect(labels(['orders.manage'])).not.toContain('Order');
    expect(labels(['orders.view'])).not.toContain('Order');
  });

  it('leaves Orders out of the mobile "More" tab, which has its own entry', () => {
    const sections = moreSections(access(['orders.view', 'customers.view']));
    expect(sections.map((section) => section.label)).toEqual(['Master data']);
  });
});

describe('order display', () => {
  const progress = {
    unit: 'MT' as const,
    planned: '1000.0000',
    shipped: '250.0000',
    remaining: '750.0000',
  };

  it('describes plans, shipments and progress in the template wording', () => {
    expect(planText({ containerPlan: { planned20ft: 2, planned40ft: 1 }, bulk: null })).toBe(
      '2 × 20 ft, 1 × 40 ft',
    );
    expect(planText({ containerPlan: { planned20ft: 0, planned40ft: 1 }, bulk: null })).toBe(
      '1 × 40 ft',
    );
    expect(
      shipmentText({
        containerPlan: { planned20ft: 2, planned40ft: 0 },
        bulk: null,
        goodsDescription: 'Fertilizer',
      }),
    ).toBe('2 × 20 ft Fertilizer');
    expect(
      shipmentText({
        containerPlan: null,
        bulk: { quantity: '1000.0000', quantityUnit: 'MT', weightTons: '1000.000' },
        goodsDescription: 'Bulk Cement',
      }),
    ).toBe('Bulk Cement');
    expect(progressAmount(progress, progress.planned)).toBe('1,000 MT');
    expect(progressSummary(progress)).toBe('250 of 1,000 MT shipped');
    expect(progressSummary({ unit: 'CONTAINER', planned: '2', shipped: '1', remaining: '1' })).toBe(
      '1 of 2 waybilled',
    );
    expect(progressPercent(progress)).toBe(25);
    expect(progressPercent({ unit: 'CONTAINER', planned: '0', shipped: '0', remaining: '0' })).toBe(
      0,
    );
  });

  it('labels charges and amounts like the templates', () => {
    expect(formatUsd('6030.0000')).toBe('USD 6,030');
    expect(formatUsd('6003.7500')).toBe('USD 6,003.75');
    const line = {
      quantity: '2.0000',
      rateUsd: '250.0000',
      amountUsd: '500.0000',
      rateEffectiveDate: '2000-01-01',
    };
    expect(chargeLineText({ ...line, kind: 'FILE_COST' })).toEqual({
      label: 'File Cost',
      detail: null,
    });
    expect(chargeLineText({ ...line, kind: 'SERVICE_CHARGE_20FT' }).detail).toBe(
      '2 × 20 ft at USD 250',
    );
    expect(
      chargeLineText({
        ...line,
        kind: 'SERVICE_CHARGE_BULK_TON',
        quantity: '1000.5000',
        rateUsd: '6.0000',
      }).detail,
    ).toBe('1,000.5 tons at USD 6');
    expect(
      customerLabel({
        code: 'CUS-00014',
        customerName: 'Almaz Bekele',
        companyName: 'EthioAgri Imports PLC',
      }),
    ).toBe('CUS-00014 · Almaz Bekele · EthioAgri Imports PLC');
  });
});

describe('order form model', () => {
  const filled = (overrides: Partial<OrderFormValues> = {}): OrderFormValues => ({
    ...emptyOrderValues('2026-12-08'),
    orderNumber: 'BL-DJ-2611268',
    customerId: CUSTOMER_ID,
    agentId: AGENT_ID,
    goodsDescription: 'Fertilizer',
    category: 'IMPORT',
    planned20ft: 2,
    planned40ft: 0,
    containers: [
      {
        containerId: '',
        containerNumber: 'DJKU-204815-7',
        sealNumber: 'SEAL-1',
        size: 'FT20',
        weightKg: '18,500',
      },
      emptyContainerRow('FT20'),
    ],
    ...overrides,
  });

  it('keeps one row per planned container, never dropping a filled row', () => {
    const rows = syncContainerRows(filled().containers, 1, 2);
    expect(rows.map((row) => [row.size, row.containerNumber])).toEqual([
      ['FT20', 'DJKU-204815-7'],
      ['FT40', ''],
      ['FT40', ''],
    ]);
    expect(syncContainerRows(rows, 0, 0).map((row) => row.containerNumber)).toEqual([
      'DJKU-204815-7',
    ]);
  });

  it('sends blank rows as nothing and maps errors back to the form rows', () => {
    const values = filled({
      planned20ft: 2,
      containers: [
        emptyContainerRow('FT20'),
        {
          containerId: '',
          containerNumber: 'DJKU-204815-7',
          sealNumber: '',
          size: 'FT20',
          weightKg: '1',
        },
      ],
    });
    const { body, rowIndexes } = buildOrderRequest(values, null);
    expect((body.containers as unknown[]).length).toBe(1);
    expect(rowIndexes).toEqual([1]);
    expect(formFieldForPath('containers.0.sealNumber', rowIndexes)).toBe('containers.1.sealNumber');
    expect(formFieldForPath('containers.0.id', rowIndexes)).toBe('containers.1.containerNumber');
    expect(formFieldForPath('bulk.weightTons', rowIndexes)).toBe('bulkWeightTons');
    expect(formFieldForPath('containerPlan.planned40ft', rowIndexes)).toBe('planned40ft');
    expect(formFieldForPath('version', rowIndexes)).toBeUndefined();

    expect(validateOrderForm(values, null)).toEqual({
      valid: false,
      fields: { 'containers.1.sealNumber': 'Required' },
    });
  });

  it('validates with the API contract: a valid container order passes', () => {
    expect(validateOrderForm(filled(), null)).toEqual({ valid: true, fields: {} });
  });

  it('requires a category on a new order only', () => {
    expect(validateOrderForm(filled({ category: '' }), null).fields).toEqual({
      category: 'Select a category',
    });
    expect(validateOrderForm(filled({ category: '' }), 3).valid).toBe(true);
    expect(buildOrderRequest(filled({ category: '' }), 3).body.category).toBeNull();
  });

  it('sends only the fields of the chosen category and names the ones saving clears', () => {
    const values = filled({
      category: 'EXPORT',
      atdRtaOperation: 'ATD-7',
      eslOperation: ' ',
      partialShipment: 'NO',
    });
    const { body } = buildOrderRequest(values, null);
    expect(body).toMatchObject({ category: 'EXPORT', partialShipment: false });
    expect(body).not.toHaveProperty('atdRtaOperation');
    expect(droppedCategoryFields(values)).toEqual(['atdRtaOperation']);
    expect(droppedCategoryFields({ ...values, category: 'MULTIMODAL' })).toEqual([
      'partialShipment',
    ]);
    // Not answered is sent as nothing, never as No.
    expect(buildOrderRequest({ ...values, partialShipment: '' }, null).body.partialShipment).toBe(
      null,
    );
  });

  it('shows the category with only its own fields', () => {
    const none = { atdRtaOperation: null, eslOperation: null, partialShipment: null };
    const rows = (order: Parameters<typeof categoryRows>[0]) =>
      categoryRows(order).map((row) => `${row.label}: ${row.value}`);
    expect(categoryLabel(null)).toBe('Not set');
    expect(rows({ ...none, category: null })).toEqual(['Category: Not set']);
    expect(rows({ ...none, category: 'LOCAL' })).toEqual(['Category: Local (LOC)']);
    expect(rows({ ...none, category: 'EXPORT' })).toEqual([
      'Category: Export (EXP)',
      'Partial Shipment: Not set',
    ]);
    expect(rows({ ...none, category: 'EXPORT', partialShipment: false })[1]).toBe(
      'Partial Shipment: No',
    );
    expect(rows({ ...none, category: 'MULTIMODAL', atdRtaOperation: 'ATD-7' })).toEqual([
      'Category: Multimodal (ATD)',
      'ATD/RTA Operation: ATD-7',
      'ESL Operation: Not set',
    ]);
  });

  it('validates bulk details and the plan', () => {
    const bulk = validateOrderForm(
      filled({ shipmentType: 'BULK', bulkQuantity: '0', bulkWeightTons: '1.2345' }),
      null,
    );
    expect(Object.keys(bulk.fields).sort()).toEqual(['bulkQuantity', 'bulkWeightTons']);
    const nothingPlanned = validateOrderForm(filled({ planned20ft: 0, containers: [] }), null);
    expect(nothingPlanned.fields).toEqual({ planned20ft: 'Plan at least one container' });
  });

  it('loads a saved order with empty rows for containers still to be recorded', () => {
    const order = {
      orderNumber: 'BL-DJ-1',
      orderDate: '2026-12-05',
      customer: { id: CUSTOMER_ID, code: 'CUS-00001', customerName: 'A', companyName: 'B' },
      agent: { id: AGENT_ID, code: 'AGT-00001', name: 'Blue Nile Agency' },
      goodsDescription: 'Industrial equipment',
      remarks: null,
      category: null,
      atdRtaOperation: null,
      eslOperation: null,
      partialShipment: null,
      shipmentType: 'CONTAINER',
      bulk: null,
      containerPlan: { planned20ft: 0, planned40ft: 2 },
      containers: [
        {
          id: CONTAINER_ID,
          containerNumber: 'MSCU-663201-4',
          sealNumber: 'SEAL-44719',
          size: 'FT40',
          weightKg: '21800.0000',
          waybillNumber: null,
        },
      ],
    } as unknown as OrderDetail;
    const values = orderToValues(order);
    expect(values.remarks).toBe('');
    // No answer is preselected, and an order without a category can be saved as it is.
    expect([values.category, values.partialShipment]).toEqual(['', '']);
    expect(values.containers).toEqual([
      {
        containerId: CONTAINER_ID,
        containerNumber: 'MSCU-663201-4',
        sealNumber: 'SEAL-44719',
        size: 'FT40',
        weightKg: '21800',
      },
      emptyContainerRow('FT40'),
    ]);
    const { body } = buildOrderRequest(values, 4);
    expect(body).toMatchObject({ version: 4, containers: [{ id: CONTAINER_ID }] });
    expect(validateOrderForm(values, 4).valid).toBe(true);
  });
});

describe('status stepper', () => {
  const shown = (steps: ReturnType<typeof statusSteps>) =>
    steps.map((step) => `${step.status}${step.current ? '*' : step.reached ? '+' : ''}`);

  it('shows the main path with the steps reached and the current one', () => {
    expect(shown(statusSteps('PENDING', ['PENDING']))).toEqual([
      'PENDING*',
      'PROCESSING',
      'GOODS_IN_FREEZONE',
      'COMPLETED',
    ]);
    expect(shown(statusSteps('COMPLETED', ['PENDING', 'PROCESSING', 'GOODS_IN_FREEZONE']))).toEqual(
      ['PENDING+', 'PROCESSING+', 'GOODS_IN_FREEZONE+', 'COMPLETED*'],
    );
  });

  it('adds Partially Shipped only for an order that is or was partially shipped', () => {
    expect(shown(statusSteps('PARTIALLY_SHIPPED', ['PENDING']))).toContain('PARTIALLY_SHIPPED*');
    expect(
      shown(
        statusSteps('COMPLETED', [
          'PENDING',
          'PROCESSING',
          'GOODS_IN_FREEZONE',
          'PARTIALLY_SHIPPED',
        ]),
      ),
    ).toEqual([
      'PENDING+',
      'PROCESSING+',
      'GOODS_IN_FREEZONE+',
      'PARTIALLY_SHIPPED+',
      'COMPLETED*',
    ]);
  });
});

describe('order pickers', () => {
  it('names the container that matched, and nothing for other matches', () => {
    expect(containerMatchText({ matchedContainer: 'MSCU-663201-4' })).toBe(
      'Container MSCU-663201-4',
    );
    expect(containerMatchText({ matchedContainer: null })).toBeUndefined();
  });
});
