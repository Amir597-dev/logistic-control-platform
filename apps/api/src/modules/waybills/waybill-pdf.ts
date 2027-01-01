import {
  BULK_QUANTITY_UNIT_LABELS,
  type BulkQuantityUnit,
  CONTAINER_SIZE_LABELS,
  type ContainerSize,
  INSPECTION_LOCATION_LABELS,
  type WaybillDetails,
} from '@lcs/contracts';
import PDFDocument from 'pdfkit';

import { BUSINESS_TIME_ZONE } from '../../lib/dates.js';
import { code128Widths } from './code128.js';

/** Name printed on every waybill (the system owner's brand). */
export const WAYBILL_BRAND = 'Sora General Logistics Control System';
const BRAND_SHORT = 'Sora General LCS';

export interface WaybillPdfContainer {
  readonly containerNumber: string;
  readonly sealNumber: string;
  readonly size: ContainerSize;
  /** Kilograms at database precision. */
  readonly weightKg: string;
}

/** Everything one revision of a waybill prints (spec WB 05: the approved data and a stable number). */
export interface WaybillPdfContent {
  readonly waybillNumber: string;
  readonly orderNumber: string;
  readonly customerName: string;
  /** Printed for the driver to call the customer; null prints "—". */
  readonly customerTelephone: string | null;
  readonly revision: number;
  /** When the revision was created (committed or corrected). */
  readonly revisionCreatedAt: Date;
  readonly details: WaybillDetails;
  readonly containers: readonly WaybillPdfContainer[];
  /** Bulk waybills: the quantity in the order's unit. */
  readonly bulk: { readonly quantity: string; readonly unit: BulkQuantityUnit } | null;
  /**
   * Printed across every page when the copy is not the valid waybill: a
   * superseded revision or a reversed waybill.
   */
  readonly watermark: string | null;
}

const NAVY = '#16307a';
const BAND = '#dde6f7';
const BORDER = '#8ea2cc';
const TEXT = '#111111';
const MUTED = '#555555';
const WATERMARK = '#d33b3b';

const PAGE_MARGIN = 40;
const FOOTER_HEIGHT = 92;

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const dateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: BUSINESS_TIME_ZONE,
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** `2026-12-06` as "6 Dec 2026", the date style of the screens. */
export function formatPdfDate(value: string): string {
  return dateFormat.format(new Date(`${value}T00:00:00.000Z`));
}

/** An instant in Africa/Addis_Ababa: "6 Dec 2026, 14:41". */
export function formatPdfDateTime(value: Date): string {
  return dateTimeFormat.format(value);
}

/** A decimal string with thousands separators and without trailing zeros: "18900.5000" as "18,900.5". */
export function formatPdfNumber(value: string, minimumFractionDigits = 0): string {
  const [whole = '0', fraction = ''] = value.split('.');
  const trimmed = fraction.replace(/0+$/, '').padEnd(minimumFractionDigits, '0');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return trimmed === '' ? grouped : `${grouped}.${trimmed}`;
}

function formatUsd(value: string): string {
  return `USD ${formatPdfNumber(value, 2)}`;
}

export function allocationLabel(content: Pick<WaybillPdfContent, 'containers' | 'bulk'>): string {
  if (content.bulk) {
    return `${formatPdfNumber(content.bulk.quantity)} ${BULK_QUANTITY_UNIT_LABELS[content.bulk.unit]}`;
  }
  const count = content.containers.length;
  return `${String(count)} container${count === 1 ? '' : 's'}`;
}

type Doc = PDFKit.PDFDocument;

/**
 * Renders one revision of a waybill as an A4 PDF: brand, number, order and
 * date; carrier and journey; cargo allocation (every container with its seal,
 * size and weight, or the bulk quantity); tariffs; and a footer with the
 * revision, issue time and a Code 128 barcode of the waybill number on every
 * page. The output depends only on the content, so a reprint of a revision
 * is the same document.
 */
export function renderWaybillPdf(content: WaybillPdfContent): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: PAGE_MARGIN,
    bufferPages: true,
    info: {
      Title: `Waybill ${content.waybillNumber} (revision ${String(content.revision)})`,
      Author: BRAND_SHORT,
      Subject: `Order ${content.orderNumber}`,
      CreationDate: content.revisionCreatedAt,
      ModDate: content.revisionCreatedAt,
    },
  });
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', reject);
  });

  drawHeader(doc, content);
  drawJourney(doc, content);
  drawAllocation(doc, content);
  drawTariffs(doc, content);

  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    if (content.watermark) drawWatermark(doc, content.watermark);
    drawFooter(doc, content, index - range.start + 1, range.count);
  }
  doc.end();
  return finished;
}

function contentWidth(doc: Doc): number {
  return doc.page.width - PAGE_MARGIN * 2;
}

function pageBottom(doc: Doc): number {
  return doc.page.height - PAGE_MARGIN - FOOTER_HEIGHT;
}

function drawHeader(doc: Doc, content: WaybillPdfContent): void {
  const width = contentWidth(doc);
  doc
    .fillColor(NAVY)
    .font('Helvetica-Bold')
    .fontSize(14)
    .text(WAYBILL_BRAND.toUpperCase(), PAGE_MARGIN, PAGE_MARGIN, { width, align: 'center' });
  const ruleY = doc.y + 4;
  doc
    .moveTo(PAGE_MARGIN + 40, ruleY)
    .lineTo(PAGE_MARGIN + width - 40, ruleY)
    .lineWidth(1)
    .strokeColor(NAVY)
    .stroke();
  doc
    .fillColor(TEXT)
    .font('Helvetica-Bold')
    .fontSize(26)
    .text('WAYBILL', PAGE_MARGIN, ruleY + 8, { width, align: 'center', characterSpacing: 1 });

  const rowY = doc.y + 6;
  const third = width / 3;
  const right = PAGE_MARGIN + third * 2;
  // A long value wraps in its own column; the next row starts below the tallest one.
  const secondY = Math.max(
    labelValue(doc, 'Waybill No.:', content.waybillNumber, PAGE_MARGIN, rowY, third),
    labelValue(doc, 'Order No.:', content.orderNumber, PAGE_MARGIN + third, rowY, third),
    labelValue(doc, 'Date:', formatPdfDate(content.details.waybillDate), right, rowY, third),
  );
  const thirdY = Math.max(
    labelValue(doc, 'Customer:', content.customerName, PAGE_MARGIN, secondY, third * 2),
    labelValue(doc, 'Telephone:', content.customerTelephone ?? '—', right, secondY, third),
  );
  const revision =
    content.revision === 1 ? '1 · Original' : `${String(content.revision)} · Corrected`;
  doc.y = labelValue(doc, 'Revision:', revision, PAGE_MARGIN, thirdY, third) + 6;
}

/** Draws "Label: value" and returns where the next row starts. */
function labelValue(
  doc: Doc,
  label: string,
  value: string,
  x: number,
  y: number,
  width: number,
): number {
  doc.font('Helvetica-Bold').fontSize(10).fillColor(TEXT);
  const labelWidth = doc.widthOfString(label) + 4;
  doc.text(label, x, y, { lineBreak: false });
  doc.font('Helvetica').text(value, x + labelWidth, y, {
    width: Math.max(width - labelWidth - 6, 20),
    ellipsis: true,
  });
  return Math.max(y + 16, doc.y + 4);
}

/** A section box with a tinted title band; `body` draws inside and returns its height. */
function section(doc: Doc, title: string, body: (top: number) => number): void {
  const width = contentWidth(doc);
  if (doc.y + 60 > pageBottom(doc)) doc.addPage();
  const top = doc.y;
  const startPage = doc.page;
  doc.rect(PAGE_MARGIN, top, width, 20).fill(BAND);
  doc
    .fillColor(NAVY)
    .font('Helvetica-Bold')
    .fontSize(11)
    .text(title, PAGE_MARGIN + 10, top + 5, { lineBreak: false });
  const bodyTop = top + 28;
  const height = body(bodyTop);
  const continued = doc.page !== startPage;
  const boxBottom = (continued ? doc.y : Math.max(doc.y, bodyTop + height)) + 6;
  // A section that continued on a new page is framed on that page only.
  const frameTop = continued ? PAGE_MARGIN - 4 : top;
  doc
    .rect(PAGE_MARGIN, frameTop, width, boxBottom - frameTop)
    .lineWidth(0.8)
    .strokeColor(BORDER)
    .stroke();
  doc.y = boxBottom + 12;
}

function pairs(
  doc: Doc,
  rows: readonly (readonly [string, string])[],
  x: number,
  top: number,
  width: number,
): number {
  let y = top;
  const labelWidth = 96;
  for (const [label, value] of rows) {
    doc.font('Helvetica-Bold').fontSize(10).fillColor(TEXT).text(label, x, y, {
      width: labelWidth,
      lineBreak: false,
    });
    doc.font('Helvetica').text(value, x + labelWidth, y, { width: width - labelWidth });
    y = Math.max(doc.y, y + 14) + 2;
  }
  return y - top;
}

function drawJourney(doc: Doc, content: WaybillPdfContent): void {
  const { details } = content;
  section(doc, 'CARRIER & JOURNEY', (top) => {
    const half = (contentWidth(doc) - 20) / 2;
    const left = pairs(
      doc,
      [
        ['Driver:', details.driverName],
        ['Vehicle:', details.vehiclePlate],
        ['Checkpoint:', details.checkpoint],
      ],
      PAGE_MARGIN + 10,
      top,
      half,
    );
    const right = pairs(
      doc,
      [
        ['Inspection:', INSPECTION_LOCATION_LABELS[details.inspectionLocation]],
        ['Final destination:', details.finalDestination],
      ],
      PAGE_MARGIN + 10 + half + 10,
      top,
      half - 10,
    );
    return Math.max(left, right);
  });
}

const CONTAINER_COLUMNS = [
  { title: 'Container No.', share: 0.34 },
  { title: 'Seal No.', share: 0.28 },
  { title: 'Size', share: 0.14 },
  { title: 'Weight', share: 0.24 },
] as const;

function drawAllocation(doc: Doc, content: WaybillPdfContent): void {
  const { details } = content;
  section(doc, 'CARGO ALLOCATION', (top) => {
    const x = PAGE_MARGIN + 10;
    const width = contentWidth(doc) - 20;
    let y = top;
    y += pairs(
      doc,
      [
        ['Goods:', details.goodsDescription],
        ['Quantity:', allocationLabel(content)],
        ['Total weight:', `${formatPdfNumber(details.weightKg)} kg`],
      ],
      x,
      y,
      width,
    );
    if (content.containers.length === 0) return y - top;

    y += 4;
    const header = (rowY: number) => {
      doc.rect(x, rowY, width, 16).fill('#eef2fa');
      let columnX = x + 4;
      doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(9);
      for (const column of CONTAINER_COLUMNS) {
        doc.text(column.title, columnX, rowY + 4, {
          width: width * column.share - 8,
          lineBreak: false,
        });
        columnX += width * column.share;
      }
      return rowY + 18;
    };
    y = header(y);
    doc.font('Helvetica').fontSize(9.5);
    for (const container of content.containers) {
      if (y + 16 > pageBottom(doc)) {
        doc.addPage();
        y = header(PAGE_MARGIN);
        doc.font('Helvetica').fontSize(9.5);
      }
      const cells = [
        container.containerNumber,
        container.sealNumber,
        CONTAINER_SIZE_LABELS[container.size],
        `${formatPdfNumber(container.weightKg)} kg`,
      ];
      let columnX = x + 4;
      cells.forEach((cell, index) => {
        const share = CONTAINER_COLUMNS[index]?.share ?? 0.25;
        doc.fillColor(TEXT).text(cell, columnX, y + 2, {
          width: width * share - 8,
          lineBreak: false,
          ellipsis: true,
        });
        columnX += width * share;
      });
      doc
        .moveTo(x, y + 15)
        .lineTo(x + width, y + 15)
        .lineWidth(0.4)
        .strokeColor('#d5dbe8')
        .stroke();
      y += 16;
    }
    doc.y = y;
    return y - top;
  });
}

function drawTariffs(doc: Doc, content: WaybillPdfContent): void {
  const { details } = content;
  section(doc, 'TARIFFS', (top) => {
    const x = PAGE_MARGIN + 10;
    const width = contentWidth(doc) - 20;
    const rows: [string, string][] = [['Destination:', formatUsd(details.tariffDestinationUsd)]];
    if (details.tariffReturnUsd !== null) {
      rows.push(['Return container:', formatUsd(details.tariffReturnUsd)]);
    }
    let y = top;
    for (const [label, value] of rows) {
      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor(TEXT)
        .text(label, x, y, { lineBreak: false });
      doc.font('Helvetica').text(value, x, y, { width, align: 'right' });
      y += 16;
    }
    return y - top;
  });
}

function drawWatermark(doc: Doc, text: string): void {
  doc.save();
  doc.rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] });
  doc
    .fillColor(WATERMARK)
    .opacity(0.16)
    .font('Helvetica-Bold')
    .fontSize(46)
    .text(text, 0, doc.page.height / 2 - 30, { width: doc.page.width, align: 'center' });
  doc.restore();
  doc.opacity(1);
}

function drawFooter(doc: Doc, content: WaybillPdfContent, page: number, pages: number): void {
  const width = contentWidth(doc);
  const top = doc.page.height - PAGE_MARGIN - FOOTER_HEIGHT + 14;
  doc
    .moveTo(PAGE_MARGIN, top)
    .lineTo(PAGE_MARGIN + width, top)
    .lineWidth(1)
    .strokeColor(NAVY)
    .stroke();
  const textY = top + 12;
  // Writing near the bottom margin must not start a new page.
  doc.page.margins.bottom = 0;
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(MUTED)
    .text(`Generated by ${BRAND_SHORT}`, PAGE_MARGIN, textY, { lineBreak: false })
    .text(
      `Revision ${String(content.revision)} issued ${formatPdfDateTime(content.revisionCreatedAt)}`,
      PAGE_MARGIN,
      textY + 13,
      { lineBreak: false },
    )
    .text(`Page ${String(page)} of ${String(pages)}`, PAGE_MARGIN, textY + 26, {
      lineBreak: false,
    });

  const widths = code128Widths(content.waybillNumber);
  const modules = widths.reduce((sum, value) => sum + value, 0) + 20; // quiet zones
  const moduleWidth = Math.min(1.1, 190 / modules);
  const barcodeWidth = modules * moduleWidth;
  let x = PAGE_MARGIN + width - barcodeWidth + 10 * moduleWidth;
  const barTop = textY - 2;
  doc.fillColor('#000000');
  widths.forEach((value, index) => {
    const w = value * moduleWidth;
    if (index % 2 === 0) doc.rect(x, barTop, w, 34).fill();
    x += w;
  });
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(TEXT)
    .text(content.waybillNumber, PAGE_MARGIN + width - barcodeWidth, barTop + 38, {
      width: barcodeWidth,
      align: 'center',
      lineBreak: false,
    });
  doc.page.margins.bottom = PAGE_MARGIN;
}
