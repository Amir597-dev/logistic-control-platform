import { describe, expect, it } from 'vitest';

import { Prisma } from '../../lib/prisma.js';
import { detectAttachmentType } from './attachments.js';
import { signedUsd, toUsd } from './conversion.js';
import { displayFileName } from './file-names.js';
import { invoiceStatusFor } from './invoice-totals.js';
import {
  formatAmount,
  formatQuantity,
  type InvoicePdfContent,
  type InvoicePdfLine,
  renderInvoicePdf,
} from './invoice-pdf.js';
import { pdfPages, pdfText } from '../../../test/pdf-text.js';
import { reversalRefusal } from './ledger.service.js';
import { entryTypeLabel } from './ledger-mapping.js';

const D = (value: string) => new Prisma.Decimal(value);

describe('conversion (FIN 03, FIN 04)', () => {
  it('divides by the units per USD and rounds half up to cents (ADR 0013)', () => {
    expect(toUsd('154250', '154.25').toFixed(4)).toBe('1000.0000');
    expect(toUsd('88500', '177').toFixed(4)).toBe('500.0000');
    expect(toUsd('1', '3').toFixed(4)).toBe('0.3300');
    expect(toUsd('2', '3').toFixed(4)).toBe('0.6700');
    expect(toUsd('1', '200').toFixed(4)).toBe('0.0100'); // exactly half a cent
    expect(toUsd('600', '1').toFixed(4)).toBe('600.0000');
  });

  it('refuses a non-positive rate and signs debits negative', () => {
    expect(() => toUsd('1', '0')).toThrow();
    expect(signedUsd('DEBIT', D('500')).toFixed(4)).toBe('-500.0000');
    expect(signedUsd('CREDIT', D('500')).toFixed(4)).toBe('500.0000');
  });
});

describe('transaction type labels (templates)', () => {
  it('names entries as the templates do', () => {
    expect(entryTypeLabel({ kind: 'DEPOSIT', accountType: 'CUSTOMER' })).toBe('Customer Deposit');
    expect(entryTypeLabel({ kind: 'EXPENSE', accountType: 'EMPLOYEE' })).toBe('Employee Expense');
    expect(
      entryTypeLabel({ kind: 'ORDER_CHARGE', accountType: 'CUSTOMER', chargeKind: 'FILE_COST' }),
    ).toBe('File Cost');
    expect(
      entryTypeLabel({
        kind: 'ORDER_CHARGE',
        accountType: 'CUSTOMER',
        chargeKind: 'SERVICE_CHARGE_20FT',
      }),
    ).toBe('Service Charge');
    expect(
      entryTypeLabel({
        kind: 'REVERSAL',
        accountType: 'CUSTOMER',
        reverses: { kind: 'EXPENSE', accountType: 'CUSTOMER' },
      }),
    ).toBe('Customer Expense Reversal');
  });
});

describe('reversibility (ADR 0009)', () => {
  const base = {
    reversedBy: null,
    order: { orderNumber: 'BL-1' },
    operation: { fileNumber: 'AB-000001' },
    invoiceLines: [],
  };

  it('lets manual entries be reversed once', () => {
    expect(reversalRefusal({ ...base, kind: 'DEPOSIT' })).toBeNull();
    expect(reversalRefusal({ ...base, kind: 'INVOICE_PAYMENT' })).toBeNull();
    expect(
      reversalRefusal({
        ...base,
        kind: 'EXPENSE',
        invoiceLines: [{ invoice: { number: 'INV-000007' } }],
      }),
    ).toMatch(/invoice INV-000007/);
    expect(
      reversalRefusal({ ...base, kind: 'DEPOSIT', reversedBy: { number: 'FTX-000002' } }),
    ).toMatch(/already reversed by FTX-000002/);
  });

  it('sends automatic entries back to their source and keeps reversals final', () => {
    expect(reversalRefusal({ ...base, kind: 'ORDER_CHARGE' })).toMatch(/Edit order BL-1/);
    expect(reversalRefusal({ ...base, kind: 'OPERATION_ADJUSTMENT' })).toMatch(
      /Correct operation AB-000001/,
    );
    expect(reversalRefusal({ ...base, kind: 'REVERSAL' })).toMatch(/final/);
  });
});

describe('invoice status', () => {
  it('follows the paid amount; overpayment stays Paid', () => {
    expect(invoiceStatusFor(D('100'), D('0'))).toBe('ISSUED');
    expect(invoiceStatusFor(D('100'), D('99.99'))).toBe('PARTIALLY_PAID');
    // Whole cents (ADR 0013): paying the total shown settles it exactly.
    expect(invoiceStatusFor(D('535.61'), D('535.61'))).toBe('PAID');
    expect(invoiceStatusFor(D('100'), D('100'))).toBe('PAID');
    expect(invoiceStatusFor(D('100'), D('150'))).toBe('PAID');
  });
});

describe('attachments (spec 7.6)', () => {
  it('detects PDF, JPEG and PNG from their signature bytes only', () => {
    expect(detectAttachmentType(Buffer.from('%PDF-1.7\n'))).toBe('application/pdf');
    expect(detectAttachmentType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(
      detectAttachmentType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])),
    ).toBe('image/png');
    expect(detectAttachmentType(Buffer.from('<html>'))).toBeUndefined();
  });

  it('keeps only a safe display name', () => {
    expect(displayFileName('C:\\fakepath\\receipt.png', 'image/png')).toBe('receipt.png');
    expect(displayFileName('../..', 'application/pdf')).toBe('document.pdf');
  });
});

describe('invoice PDF', () => {
  it('rounds amounts to cents for display and trims quantities', () => {
    expect(formatAmount('83.3325')).toBe('83.33');
    expect(formatAmount('1150.0050')).toBe('1,150.01');
    expect(formatQuantity('2.0000')).toBe('2');
    expect(formatQuantity('1250.5000')).toBe('1,250.5');
  });

  const content = (lines: InvoicePdfLine[]): InvoicePdfContent => ({
    number: 'INV-000001',
    issueDate: '2026-12-11',
    status: 'CANCELLED',
    company: {
      name: 'Sora General',
      address: null,
      telephone: null,
      email: null,
      tin: null,
      bank: null,
    },
    customer: {
      code: 'CUS-00001',
      companyName: 'Test PLC',
      customerName: 'Hana',
      tin: null,
      address: null,
    },
    orderNumber: null,
    notes: 'Thank you',
    lines,
    totalUsd: '30.0000',
    paidUsd: '0.0000',
    outstandingUsd: '0.0000',
    creditUsd: '0.0000',
    payments: [],
    createdAt: new Date('2026-12-11T08:00:00Z'),
  });
  const line = (lineNumber: number, partial: Partial<InvoicePdfLine> = {}): InvoicePdfLine => ({
    lineNumber,
    description: 'File Cost',
    quantity: '1.0000',
    unitPriceUsd: '30.0000',
    amountUsd: '30.0000',
    supplierReference: null,
    costQuantity: null,
    unitCostDjf: null,
    ...partial,
  });

  it('renders a PDF with a cancelled marking', async () => {
    const pdf = await renderInvoicePdf(content([line(1)]));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const text = pdfText(pdf);
    expect(text).toContain('CANCELLED');
    // A line without cost details prints as before.
    expect(text).not.toMatch(/Supplier ref|DJF/);
  });

  it('prints how a cost was paid under its line', async () => {
    const pdf = await renderInvoicePdf(
      content([
        line(1, {
          description: 'Port Handling',
          supplierReference: 'SUP-77',
          costQuantity: '3.0000',
          unitCostDjf: '3000.0000',
        }),
      ]),
    );
    expect(pdfText(pdf)).toContain('Supplier ref: SUP-77 · 3 × 3,000 DJF');
  });

  it('breaks 200 lines across pages: header on each, no overlap, totals at the end', async () => {
    const lines = Array.from({ length: 200 }, (_, index) =>
      line(index + 1, {
        description: `Cost ${String(index + 1)}${index % 3 === 0 ? ' with a long name that needs a second line in the description column' : ''}`,
        supplierReference: `SUP-${String(index + 1)}`,
        costQuantity: '3.0000',
        unitCostDjf: '3000.0000',
      }),
    );
    const pdf = await renderInvoicePdf({
      ...content(lines),
      status: 'ISSUED',
      totalUsd: '6000.0000',
      outstandingUsd: '6000.0000',
    });
    const pages = pdfPages(pdf);
    expect(pages.length).toBeGreaterThan(3);
    const references: string[] = [];
    pages.forEach((runs, index) => {
      const text = runs
        .map((run) => run.text)
        .join(' ')
        .replace(/\s+/g, ' ');
      expect(text).toContain('Unit price (USD)');
      expect(text).toContain(`Page ${String(index + 1)} of ${String(pages.length)}`);
      expect(text.includes('Outstanding (USD)')).toBe(index === pages.length - 1);
      references.push(...[...text.matchAll(/SUP-(\d+)/g)].map((match) => match[1] ?? ''));
      // The amounts are one to a line; every line ends above the footer.
      const amounts = runs.filter((run) => run.text === '30.00' && run.x > 480).map((run) => run.y);
      const footer = runs.find((run) => run.text.startsWith('Page'))?.y ?? 0;
      for (const [at, y] of amounts.entries()) {
        expect(y).toBeGreaterThan(footer + 10);
        const above = amounts[at - 1];
        if (above !== undefined) expect(above - y).toBeGreaterThan(15);
      }
    });
    expect(references).toEqual(lines.map((item) => String(item.lineNumber)));
  });
});
