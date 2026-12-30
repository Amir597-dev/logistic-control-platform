import type { OperationDetail, PermissionCode } from '@lcs/contracts';
import { describe, expect, it } from 'vitest';

import {
  documentContentUrl,
  documentCountText,
  formatDjf,
  formatFileSize,
  formatUsdCents,
  operationStateLabel,
  orderCargoText,
  postingPath,
  signedAmount,
} from '../app/(app)/operations/operation-display';
import { checkPdfFile, operationTimeline } from '../app/(app)/operations/operation-parts';
import { valuesForNextCost } from '../app/(app)/operations/new-operation-form';
import type { SectionAccess } from '../components/records/section-tab-model';
import {
  createItemsFor,
  moreSections,
  NAVIGATION_ITEMS,
  navigationState,
} from '../components/shell/navigation-items';

const ALL_MODULES: SectionAccess['modules'] = ['identity', 'master-data', 'orders', 'operations'];

function access(permissions: PermissionCode[], modules = ALL_MODULES) {
  return { permissions, modules };
}

const operations = () => {
  const item = NAVIGATION_ITEMS.find((candidate) => candidate.label === 'Operations');
  if (!item) throw new Error('Operations navigation item missing');
  return item;
};

describe('operations navigation', () => {
  it('links to Operations for readers, hides it from others, disables it while the module is off', () => {
    expect(navigationState(operations(), access(['operations.view']))).toBe('link');
    expect(navigationState(operations(), access(['orders.view']))).toBe('hidden');
    expect(
      navigationState(
        operations(),
        access(['operations.view'], ['identity', 'master-data', 'orders']),
      ),
    ).toBe('unavailable');
  });

  it('offers "Quick payment" and "Operation" in the Create menu only with operations.manage and operations.view', () => {
    const labels = (permissions: PermissionCode[]) =>
      createItemsFor(access(permissions)).map((item) => item.label);
    expect(labels(['operations.manage', 'operations.view'])).toEqual([
      'Quick payment',
      'Operation',
    ]);
    expect(labels(['operations.manage'])).toEqual([]);
    expect(labels(['operations.view'])).toEqual([]);
  });

  it('keeps Operations out of "More" (it has its own bottom-bar entry)', () => {
    expect(moreSections(access(['operations.view'])).map((item) => item.label)).not.toContain(
      'Operations',
    );
  });
});

describe('operation display', () => {
  it('formats amounts, rates and sizes from decimal strings', () => {
    expect(formatDjf('88500.0000')).toBe('DJF 88,500');
    expect(formatDjf('88500.5000')).toBe('DJF 88,500.5');
    expect(formatUsdCents('500.0000')).toBe('USD 500.00');
    expect(formatUsdCents('0.5627')).toBe('USD 0.5627');
    expect(formatFileSize(10 * 1024 * 1024)).toBe('10 MB');
    expect(formatFileSize(1.5 * 1024 * 1024)).toBe('1.5 MB');
    expect(formatFileSize(300)).toBe('1 KB');
  });

  it('signs correction differences', () => {
    expect(signedAmount('1770.0000', 'DJF')).toBe('+DJF 1,770');
    expect(signedAmount('-10.0000', 'USD')).toBe('−USD 10.00');
    expect(signedAmount('0.0000', 'USD')).toBe('USD 0.00');
  });

  it('describes the order, state and document package', () => {
    expect(
      orderCargoText({
        containerPlan: { planned20ft: 0, planned40ft: 2 },
        bulk: null,
        goodsDescription: 'Packaging materials',
      }),
    ).toBe('2 × 40 ft — Packaging materials');
    expect(
      orderCargoText({
        containerPlan: null,
        bulk: { quantity: '1000.0000', quantityUnit: 'MT', weightTons: '1000.500' },
        goodsDescription: 'Bulk Cement',
      }),
    ).toBe('1,000 MT — Bulk Cement');
    expect(operationStateLabel(1)).toBe('Posted');
    expect(operationStateLabel(2)).toBe('Corrected (v2)');
    expect(documentCountText({ uploaded: 2, total: 4, invoiceReady: true })).toBe('2/4');
  });

  it('shows the posting effect with the shared rule', () => {
    expect(postingPath('PENDING', null)).toEqual(['PROCESSING']);
    expect(postingPath('PENDING', 'NO9_APPROVED')).toEqual(['PROCESSING', 'GOODS_IN_FREEZONE']);
    expect(postingPath('PROCESSING', 'DELIVERY_ORDER')).toEqual([]);
    expect(postingPath('COMPLETED', 'NO9_APPROVED')).toEqual([]);
  });

  it('links documents through the API', () => {
    expect(documentContentUrl('op', 'doc')).toBe('/api/v1/operations/op/documents/doc/content');
    expect(documentContentUrl('op', 'doc', 'inline')).toBe(
      '/api/v1/operations/op/documents/doc/content?disposition=inline',
    );
  });

  it('checks chosen files before upload', () => {
    const file = (name: string, type: string, size: number) =>
      new File([new Uint8Array(size)], name, { type });
    expect(checkPdfFile(file('a.pdf', 'application/pdf', 10), 100)).toBeNull();
    expect(checkPdfFile(file('a.PDF', '', 10), 100)).toBeNull();
    expect(checkPdfFile(file('a.pdf', 'application/pdf', 0), 100)).toBe('The file is empty');
    expect(checkPdfFile(file('a.pdf', 'application/pdf', 200), 100)).toMatch(/larger than/);
    expect(checkPdfFile(file('a.png', 'image/png', 10), 100)).toBe('Choose a PDF file');
  });
});

describe('quick payment', () => {
  it('keeps the order, type, date and Paid by for the next cost and clears the rest', () => {
    expect(
      valuesForNextCost({
        orderId: 'order',
        operationType: 'FREE_ZONE_SHIPMENT',
        operationDate: '2026-12-29',
        expenseTypeId: 'delivery-order',
        freeTimeDays: '7',
        supplierReference: 'INV-1',
        paidTo: 'Port',
        quantity: '3',
        unitCostDjf: '3000',
        paidByEmployeeId: 'employee',
        remarks: 'Note',
      }),
    ).toEqual({
      orderId: 'order',
      operationType: 'FREE_ZONE_SHIPMENT',
      operationDate: '2026-12-29',
      expenseTypeId: '',
      freeTimeDays: '',
      supplierReference: '',
      paidTo: '',
      quantity: '1',
      unitCostDjf: '',
      paidByEmployeeId: 'employee',
      remarks: '',
    });
  });
});

describe('operation history', () => {
  const user = { id: '0b9f2c3e-6a39-4d55-9a54-1d0f0e5f2a11', displayName: 'Mekdes Tadesse' };
  const at = (minute: number) => `2026-12-05T11:${String(minute).padStart(2, '0')}:00.000Z`;
  const document = (
    id: string,
    category: OperationDetail['documents'][number]['category'],
    uploadedAt: string,
    operationVersion: number,
    replacedAt: string | null = null,
  ) => ({
    id,
    category,
    fileName: `${id}.pdf`,
    sizeBytes: 2048,
    sha256: 'a'.repeat(64),
    uploadedAt,
    uploadedBy: user,
    operationVersion,
    replacedAt,
  });
  const operation = {
    fileNumber: 'BB-000001',
    createdAt: at(30),
    createdBy: user,
    statusEffect: { from: 'PROCESSING', to: 'GOODS_IN_FREEZONE', changedAt: at(30) },
    documents: [
      document('invoice-v2', 'INVOICE_ATTACHMENT', at(45), 2),
      document('packing', 'PACKING_LIST', at(40), 1),
    ],
    documentHistory: [document('invoice', 'INVOICE_ATTACHMENT', at(30), 1, at(45))],
    versions: [
      {
        version: 1,
        amountDjf: '21240.0000',
        unitsPerUsd: '177.00000000',
        amountUsd: '120.0000',
        freeTimeDays: null,
        remarks: null,
        reason: null,
        createdAt: at(30),
        createdBy: user,
      },
      {
        version: 2,
        amountDjf: '23010.0000',
        unitsPerUsd: '177.00000000',
        amountUsd: '130.0000',
        freeTimeDays: null,
        remarks: null,
        reason: 'Supplier invoice amount corrected',
        createdAt: at(45),
        createdBy: user,
      },
    ],
  } as unknown as OperationDetail;

  it('lists creation, documents, posting, status change and corrections in time order', () => {
    expect(operationTimeline(operation).map((entry) => entry.title)).toEqual([
      'Operation created',
      'Invoice Attachment validated',
      'Operation posted',
      'Order status changed',
      'Packing List validated',
      'Correction v2',
    ]);
    const correction = operationTimeline(operation).at(-1);
    expect(correction?.detail).toContain('DJF 21,240 → DJF 23,010');
    expect(correction?.detail).toContain('Replaced: Invoice Attachment');
  });
});
