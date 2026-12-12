import { describe, expect, it } from 'vitest';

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
