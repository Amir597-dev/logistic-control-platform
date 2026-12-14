import { describe, expect, it } from 'vitest';

import { nextActionOf } from './dashboards.service.js';
import type { OrderFact } from './order-facts.js';
import { progressOf, shipmentSummary } from './order-facts.js';
import { canonicalJson, exportFingerprint } from './report-exports.service.js';
import { formatPeriod, formatSignedUsd, formatUsd } from './report-format.js';
import { renderReportPdf } from './report-pdf.js';
import { describeEntry } from './report-queries.js';
import { percent } from './report-sql.js';
import { exportFileName } from './report-worker.js';
import { Prisma } from '../../lib/prisma.js';

describe('figures', () => {
  it('computes the completion rate with one decimal from integers', () => {
    expect(percent(28, 124)).toBe('22.6');
    expect(percent(0, 0)).toBe('0.0');
    expect(percent(1, 2)).toBe('50.0');
  });

  it('reports planned, waybilled and remaining in containers or the bulk unit', () => {
    const container = progressOf({
      shipment_type: 'CONTAINER',
      planned_20ft: 2,
      planned_40ft: 1,
      bulk_quantity: null,
      bulk_quantity_unit: null,
      shipped: new Prisma.Decimal(1),
    });
    expect(container).toMatchObject({ planned: '3', waybilled: '1', remaining: '2' });
    expect(shipmentSummary(container)).toBe('2 x 20 ft, 1 x 40 ft');
    const bulk = progressOf({
      shipment_type: 'BULK',
      planned_20ft: null,
      planned_40ft: null,
      bulk_quantity: new Prisma.Decimal('1000.5'),
      bulk_quantity_unit: 'MT',
      shipped: null,
    });
    expect(bulk).toMatchObject({ planned: '1000.5', waybilled: '0', remaining: '1000.5' });
    expect(shipmentSummary(bulk)).toBe('Bulk 1,000.5 MT');
  });

  it('formats periods with an exclusive end and money at cents', () => {
    expect(formatPeriod({ from: '2026-12-01', to: '2026-12-13' })).toBe('1 Dec 2026 - 12 Dec 2026');
    expect(formatPeriod({ from: '2026-12-01', to: '2026-12-02' })).toBe('1 Dec 2026');
    expect(formatPeriod({})).toBe('All dates');
    expect(formatUsd('-470.0050')).toBe('-USD 470.01');
    expect(formatSignedUsd('200')).toBe('+USD 200.00');
  });
});

describe('transaction descriptions', () => {
  const base = {
    reversed_kind: null,
    reversed_number: null,
    remarks: null,
    expense_type: null,
    file_number: null,
    charge_kind: null,
    charge_quantity: null,
    payment_number: null,
    invoice_number: null,
  };

  it('names each kind of entry as the client report does', () => {
    expect(describeEntry({ ...base, kind: 'DEPOSIT', remarks: 'Advance' })).toBe(
      'Deposit: Advance',
    );
    expect(
      describeEntry({
        ...base,
        kind: 'ORDER_CHARGE',
        charge_kind: 'SERVICE_CHARGE_20FT',
        charge_quantity: new Prisma.Decimal(2),
      }),
    ).toBe('Service Charge, 20-foot container x 2');
    expect(
      describeEntry({
        ...base,
        kind: 'OPERATION_ADJUSTMENT',
        file_number: 'RQ-000002',
        expense_type: 'Port',
      }),
    ).toBe('Correction of RQ-000002 · Port');
    expect(
      describeEntry({
        ...base,
        kind: 'REVERSAL',
        reversed_kind: 'INVOICE_PAYMENT',
        reversed_number: 'FTX-000010',
        payment_number: 'PMT-000001',
        invoice_number: 'INV-000001',
      }),
    ).toBe('Reversal of FTX-000010: Payment PMT-000001 for INV-000001');
  });
});

describe('export jobs', () => {
  it('fingerprints the same filters the same way, whatever their order', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 3, c: undefined }] })).toBe('{"a":[2,{"d":3}],"b":1}');
    const one = exportFingerprint({
      reportType: 'ORDER_DASHBOARD',
      parameters: { from: '2026-12-01', customerId: undefined, search: 'BL' },
    });
    const two = exportFingerprint({
      reportType: 'ORDER_DASHBOARD',
      parameters: { search: 'BL', from: '2026-12-01' },
    });
    expect(one).toBe(two);
    expect(one).toMatch(/^[0-9a-f]{64}$/);
    expect(exportFileName('CUSTOMER_OPERATION', 'RPT-000184')).toBe(
      'Customer_operation_report_RPT-000184.pdf',
    );
  });
});

describe('operational queue', () => {
  const fact = (overrides: Partial<OrderFact>): OrderFact => ({
    id: '00000000-0000-4000-8000-000000000001',
    orderNumber: 'BL-1',
    orderDate: new Date('2026-12-01T00:00:00Z'),
    status: 'PROCESSING',
    shipmentType: 'CONTAINER',
    goodsDescription: 'Goods',
    customer: { id: 'c', code: 'CUS-00001', name: 'Customer' },
    agent: { id: 'a', name: 'Agent' },
    createdBy: { id: 'u', displayName: 'User' },
    progress: {
      shipmentType: 'CONTAINER',
      planned20ft: 2,
      planned40ft: 0,
      bulkUnit: null,
      planned: '2',
      waybilled: '0',
      remaining: '2',
    },
    recordedContainers: 2,
    unshippedRecorded: 2,
    operations: 1,
    lastActivityAt: new Date(),
    ...overrides,
  });

  it('derives the next step from the status and the shipment progress', () => {
    expect(nextActionOf(fact({ status: 'PENDING' })).nextAction).toBe('CREATE_FIRST_OPERATION');
    expect(nextActionOf(fact({ recordedContainers: 1, unshippedRecorded: 0 })).nextAction).toBe(
      'RECORD_CONTAINERS',
    );
    expect(nextActionOf(fact({})).nextAction).toBe('CREATE_WAYBILL');
    const partial = nextActionOf(
      fact({
        status: 'PARTIALLY_SHIPPED',
        unshippedRecorded: 1,
        progress: { ...fact({}).progress, waybilled: '1', remaining: '1' },
      }),
    );
    expect(partial).toEqual({
      nextAction: 'CREATE_REMAINING_WAYBILL',
      nextActionLabel: 'Create remaining waybill (1 of 2 left)',
    });
  });
});

describe('report PDF template (REP 03)', () => {
  const content = {
    title: 'Customer transaction report',
    subtitle: 'Report Imports (CUS-00001)',
    company: {
      name: 'Sora General',
      address: 'Addis Ababa',
      telephone: null,
      email: null,
      tin: null,
    },
    reference: 'RPT-000001',
    generatedAt: new Date('2026-12-14T10:00:00Z'),
    snapshotAt: new Date('2026-12-14T10:00:00Z'),
    filters: [['Period', '1 Dec 2026 - 14 Dec 2026']] as const,
    landscape: true,
  };

  it('renders repeatable A4 pages and continues long tables with progress', async () => {
    const rows = Array.from({ length: 600 }, (_, index) => ({
      cells: [String(index), 'FTX-000001', '-', 'Deposit', 'USD 1.00', '1.00', 'Cash', '+USD 1.00'],
    }));
    const progress: number[] = [];
    const pdf = await renderReportPdf(
      {
        ...content,
        blocks: [
          { kind: 'cards', items: [['Opening balance', 'USD 0.00']] },
          { kind: 'note', text: 'Reconciled', tone: 'success' },
          {
            kind: 'table',
            columns: Array.from({ length: 8 }, (_, index) => ({
              title: `C${String(index)}`,
              share: 0.125,
            })),
            rows,
          },
        ],
      },
      (drawn) => {
        progress.push(drawn);
        return Promise.resolve();
      },
    );
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(5);
    expect(progress).toEqual([250, 500]);
    const again = await renderReportPdf({ ...content, blocks: [] });
    const twice = await renderReportPdf({ ...content, blocks: [] });
    expect(Math.abs(again.length - twice.length)).toBeLessThan(80);
  });
});
