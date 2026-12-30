import { operationStatusPath } from '@lcs/contracts';
import { describe, expect, it } from 'vitest';

import { Prisma } from '../../lib/prisma.js';
import { djfToUsd, operationAmount } from './conversion.js';
import { displayFileName, validateDocuments } from './document-files.js';
import { contentDisposition } from '../../http/content-disposition.js';

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');

describe('djfToUsd', () => {
  it('divides by the DJF rate and rounds half up to cents (ADR 0013)', () => {
    expect(djfToUsd('88500', '177').toFixed(4)).toBe('500.0000');
    expect(djfToUsd('21240', '177').toFixed(4)).toBe('120.0000');
    // 0.56267... -> 0.56
    expect(djfToUsd('100', '177.72100000').toFixed(4)).toBe('0.5600');
    // 1 / 3 = 0.33333... -> 0.33; 2 / 3 = 0.66666... -> 0.67
    expect(djfToUsd('1', '3').toFixed(4)).toBe('0.3300');
    expect(djfToUsd('2', '3').toFixed(4)).toBe('0.6700');
  });

  it('rounds an exact half cent away from zero', () => {
    // 0.005 exactly: 1 / 200
    expect(djfToUsd('1', '200').toFixed(4)).toBe('0.0100');
    expect(djfToUsd('1', '20000').toFixed(4)).toBe('0.0000');
  });

  it('agrees with the exact database check for large amounts', () => {
    const amount = new Prisma.Decimal('999999999999999.99');
    const rate = new Prisma.Decimal('177.12345678');
    const usd = djfToUsd(amount, rate);
    const half = new Prisma.Decimal('0.005'); // operations_amount_usd_chk (ADR 0013)
    expect(usd.minus(half).times(rate).lte(amount)).toBe(true);
    expect(amount.lt(usd.plus(half).times(rate))).toBe(true);
  });

  it('refuses a zero rate', () => {
    expect(() => djfToUsd('1', '0')).toThrow(/positive/);
  });
});

describe('operationAmount (ADR 0014)', () => {
  it('multiplies and rounds half up to cents', () => {
    expect(operationAmount('3', '3000').toFixed(2)).toBe('9000.00');
    expect(operationAmount('0.5', '100.01').toFixed(2)).toBe('50.01');
    expect(operationAmount('0.3333', '0.1').toFixed(2)).toBe('0.03');
    expect(operationAmount('1', '999999999999999.99').toFixed(2)).toBe('999999999999999.99');
  });

  it('refuses an amount of zero and one too large to store', () => {
    expect(() => operationAmount('0.0001', '1')).toThrow();
    expect(() => operationAmount('2', '999999999999999.99')).toThrow();
  });
});

describe('operationStatusPath (spec OPS 07, ADR 0007)', () => {
  it('moves a Pending order to Processing on its first operation', () => {
    expect(operationStatusPath('PENDING', false)).toEqual(['PROCESSING']);
  });

  it('moves the order to Goods in Freezone on a No9 Approved operation', () => {
    expect(operationStatusPath('PROCESSING', true)).toEqual(['GOODS_IN_FREEZONE']);
    expect(operationStatusPath('PENDING', true)).toEqual(['PROCESSING', 'GOODS_IN_FREEZONE']);
  });

  it('changes nothing otherwise', () => {
    expect(operationStatusPath('PROCESSING', false)).toEqual([]);
    expect(operationStatusPath('GOODS_IN_FREEZONE', true)).toEqual([]);
    expect(operationStatusPath('PARTIALLY_SHIPPED', true)).toEqual([]);
  });

  it('refuses a Completed order', () => {
    expect(() => operationStatusPath('COMPLETED', false)).toThrow(/Completed/);
  });
});

describe('validateDocuments', () => {
  const upload = (field: string, content: Buffer, declaredType = 'application/pdf') => ({
    field,
    fileName: 'invoice.pdf',
    declaredType,
    content,
  });

  it('accepts PDFs and records size and SHA-256', () => {
    const { documents, fieldErrors } = validateDocuments([upload('invoiceAttachment', PDF)], 1024);
    expect(fieldErrors).toEqual({});
    expect(documents).toEqual([
      expect.objectContaining({
        category: 'INVOICE_ATTACHMENT',
        fileName: 'invoice.pdf',
        sizeBytes: PDF.length,
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
      }),
    ]);
  });

  it('rejects other content even when declared as PDF, and other declared types', () => {
    const { documents, fieldErrors } = validateDocuments(
      [
        upload('invoiceAttachment', Buffer.from('<html>%PDF-1.7')),
        upload('packingList', PDF, 'text/html'),
        upload('commercialInvoice', Buffer.alloc(0)),
        upload('certificateOfOrigin', Buffer.alloc(2048, 0x25)),
        upload('somethingElse', PDF),
      ],
      1024,
    );
    expect(documents).toEqual([]);
    expect(fieldErrors).toEqual({
      invoiceAttachment: 'Upload a PDF file',
      packingList: 'Upload a PDF file',
      commercialInvoice: 'The file is empty',
      certificateOfOrigin: 'The file is larger than 0.0 MB',
      somethingElse: 'This file field is not accepted',
    });
  });
});

describe('displayFileName', () => {
  it('keeps only the last path segment without control characters', () => {
    expect(displayFileName('C:\\Users\\me\\invoice 12.pdf')).toBe('invoice 12.pdf');
    expect(displayFileName('../../etc/passwd')).toBe('passwd');
    expect(displayFileName('in\u0000voice\n.pdf')).toBe('invoice.pdf');
    expect(displayFileName('')).toBe('document.pdf');
    expect(displayFileName('..')).toBe('document.pdf');
  });

  it('shortens long names and keeps the extension', () => {
    const name = displayFileName(`${'a'.repeat(400)}.pdf`);
    expect(name).toHaveLength(255);
    expect(name.endsWith('.pdf')).toBe(true);
  });
});

describe('contentDisposition', () => {
  it('quotes a safe ASCII fallback and encodes the exact name', () => {
    expect(contentDisposition('attachment', 'invoice.pdf')).toBe(
      `attachment; filename="invoice.pdf"; filename*=UTF-8''invoice.pdf`,
    );
    expect(contentDisposition('inline', 'fa"ct\\ure ብር.pdf')).toBe(
      `inline; filename="fa_ct_ure __.pdf"; filename*=UTF-8''fa%22ct%5Cure%20%E1%89%A5%E1%88%AD.pdf`,
    );
  });
});
