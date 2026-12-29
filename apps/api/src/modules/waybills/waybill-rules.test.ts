import PDFDocument from 'pdfkit';
import { describe, expect, it } from 'vitest';

import { pdfText, pdfTextRuns } from '../../../test/pdf-text.js';
import { CODE128_PATTERNS, code128Values, code128Widths } from './code128.js';
import {
  allocationLabel,
  formatPdfDate,
  formatPdfDateTime,
  formatPdfNumber,
  renderWaybillPdf,
  type WaybillPdfContent,
} from './waybill-pdf.js';

const content: WaybillPdfContent = {
  waybillNumber: 'WB-000184',
  orderNumber: 'BL-DJ-2611268',
  customerName: 'EthioAgri Imports PLC',
  customerTelephone: '+251 911 000000',
  revision: 1,
  revisionCreatedAt: new Date('2026-12-06T11:41:00.000Z'),
  details: {
    driverName: 'Tesfaye Alemu',
    vehiclePlate: 'DJ-3291',
    waybillDate: '2026-12-06',
    checkpoint: 'PK12 Gate',
    finalDestination: 'Addis Ababa',
    inspectionLocation: 'DEWELE',
    weightKg: '18900.0000',
    tariffDestinationUsd: '420.0000',
    tariffReturnUsd: '90.0000',
    goodsDescription: 'Fertilizer',
  },
  containers: [
    {
      containerNumber: 'MSCU-663201-4',
      sealNumber: 'SEAL-44719',
      size: 'FT20',
      weightKg: '18900.0000',
    },
  ],
  bulk: null,
  watermark: null,
};

describe('Code 128 (set B)', () => {
  it('has the 106 symbols of 11 modules and the 13-module stop symbol', () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    CODE128_PATTERNS.forEach((pattern, value) => {
      const modules = Array.from({ length: pattern.length }, (_, index) =>
        Number(pattern.charAt(index)),
      ).reduce((sum, digit) => sum + digit, 0);
      expect(modules, `symbol ${String(value)}`).toBe(value === 106 ? 13 : 11);
    });
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
  });

  it('adds the start, check and stop symbols', () => {
    // Start B (104) + "A" (33 x 1) = 137, 137 mod 103 = 34.
    expect(code128Values('A')).toEqual([104, 33, 34, 106]);
    const values = code128Values('WB-000184');
    expect(values[0]).toBe(104);
    expect(values.at(-1)).toBe(106);
    const data = values.slice(1, -2);
    const check = (104 + data.reduce((sum, value, index) => sum + value * (index + 1), 0)) % 103;
    expect(values.at(-2)).toBe(check);
  });

  it('alternates bars and spaces, starting and ending with a bar', () => {
    const widths = code128Widths('WB-000184');
    expect(widths.length % 2).toBe(1);
    expect(widths.reduce((sum, value) => sum + value, 0)).toBe(11 * 11 + 13);
  });

  it('refuses characters outside set B', () => {
    expect(() => code128Values('WB\n1')).toThrow(/cannot encode/);
  });
});

describe('waybill PDF', () => {
  it('formats dates, times and numbers like the screens', () => {
    expect(formatPdfDate('2026-12-06')).toBe('6 Dec 2026');
    expect(formatPdfDateTime(new Date('2026-12-06T11:41:00.000Z'))).toBe('6 Dec 2026, 14:41');
    expect(formatPdfNumber('18900.0000')).toBe('18,900');
    expect(formatPdfNumber('1250.5000')).toBe('1,250.5');
    expect(formatPdfNumber('420.0000', 2)).toBe('420.00');
    expect(allocationLabel(content)).toBe('1 container');
    expect(allocationLabel({ containers: [], bulk: { quantity: '400.0000', unit: 'MT' } })).toBe(
      '400 MT',
    );
  });

  it('renders an A4 PDF that is the same for every copy of a revision', async () => {
    const first = await renderWaybillPdf(content);
    const second = await renderWaybillPdf(content);
    expect(first.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(first.length).toBeGreaterThan(1000);
    // Same content, same date stamps: identical apart from the random document ID.
    expect(Math.abs(first.length - second.length)).toBeLessThan(80);
  });

  it('prints the customer telephone beside the name', async () => {
    const runs = pdfTextRuns(await renderWaybillPdf(content));
    const at = (text: string) => runs.find((run) => run.text.startsWith(text));
    expect(at('+251 911 000000')).toBeDefined();
    expect(at('+251 911 000000')?.y).toBe(at('EthioAgri Imports PLC')?.y);
    expect(at('+251 911 000000')?.x).toBeGreaterThan(at('Telephone:')?.x ?? Infinity);
  });

  it('prints a dash for a customer without a telephone', async () => {
    const pdf = await renderWaybillPdf({ ...content, customerTelephone: null });
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdfText(pdf)).toMatch(/Telephone: — Revision:/);
  });

  it('keeps the longest name and telephone apart from everything around them', async () => {
    // The longest values the customer form accepts: 200 and 26 characters.
    const customerName = 'Example Trading And Transit '.repeat(8).slice(0, 200).trim();
    const customerTelephone = '+251 (911) 000-000 000-000';
    const pdf = await renderWaybillPdf({ ...content, customerName, customerTelephone });
    const runs = pdfTextRuns(pdf);
    const index = (text: string) => runs.findIndex((run) => run.text.startsWith(text));
    const name = runs.slice(index('Customer:') + 1, index('Telephone:'));
    const telephone = runs.slice(index('Telephone:') + 1, index('Revision:'));
    const words = (part: typeof runs) =>
      part
        .map((run) => run.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    expect(words(name)).toBe(customerName);
    expect(words(telephone)).toBe(customerTelephone);

    // The name stays in its column, left of the telephone ...
    const doc = new PDFDocument();
    doc.font('Helvetica').fontSize(10);
    const nameRight = Math.max(...name.map((run) => run.x + doc.widthOfString(run.text.trimEnd())));
    expect(nameRight).toBeLessThan(runs[index('Telephone:')]?.x ?? 0);
    // ... and the next row and section start below both (y counts upwards).
    const lowest = Math.min(...[...name, ...telephone].map((run) => run.y));
    const revisionY = runs[index('Revision:')]?.y ?? Infinity;
    expect(new Set(name.map((run) => run.y)).size).toBeGreaterThan(1);
    expect(lowest - revisionY).toBeGreaterThan(10);
    expect(revisionY - (runs[index('CARRIER & JOURNEY')]?.y ?? Infinity)).toBeGreaterThan(10);
  });

  it('continues long container lists on further pages and marks invalid copies', async () => {
    const many = Array.from({ length: 60 }, (_, index) => ({
      containerNumber: `MSCU-${String(100000 + index)}-1`,
      sealNumber: `SEAL-${String(index)}`,
      size: 'FT40' as const,
      weightKg: '21000.0000',
    }));
    const pdf = await renderWaybillPdf({
      ...content,
      containers: many,
      watermark: 'REVERSED - NOT VALID',
    });
    const pages = pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? [];
    expect(pages.length).toBeGreaterThanOrEqual(2);
  });
});
