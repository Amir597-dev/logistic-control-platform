import {
  costDetailText,
  INVOICE_STATUS_LABELS,
  type InvoiceStatus,
  PAYMENT_METHOD_LABELS,
  type PaymentMethod,
} from '@lcs/contracts';
import PDFDocument from 'pdfkit';

import { BUSINESS_TIME_ZONE } from '../../lib/dates.js';
import { Prisma } from '../../lib/prisma.js';

/** Brand used when the company profile has no name yet (never the templates' sample name). */
export const INVOICE_FALLBACK_BRAND = 'Sora General';
const SYSTEM_NAME = 'Sora General Logistics Control System';

export interface InvoicePdfCompany {
  readonly name: string;
  readonly address: string | null;
  readonly telephone: string | null;
  readonly email: string | null;
  readonly tin: string | null;
  readonly bank: {
    readonly bankName: string;
    readonly accountName: string;
    readonly accountNumber: string;
    readonly currency: string;
    readonly swiftCode: string | null;
  } | null;
}

export interface InvoicePdfLine {
  readonly lineNumber: number;
  readonly description: string;
  readonly quantity: string;
  readonly unitPriceUsd: string;
  readonly amountUsd: string;
  /** How a cost was paid, printed under the description (ADR 0015); null on other lines. */
  readonly supplierReference: string | null;
  readonly costQuantity: string | null;
  readonly unitCostDjf: string | null;
}

export interface InvoicePdfPayment {
  readonly number: string;
  readonly paymentDate: string;
  readonly paymentMethod: PaymentMethod;
  readonly amountUsd: string;
}

/** Everything an invoice prints (spec REP 03: controlled template, repeatable output). */
export interface InvoicePdfContent {
  readonly number: string;
  readonly issueDate: string;
  readonly status: InvoiceStatus;
  readonly company: InvoicePdfCompany;
  readonly customer: {
    readonly code: string;
    readonly companyName: string;
    readonly customerName: string;
    readonly tin: string | null;
    readonly address: string | null;
  };
  readonly orderNumber: string | null;
  readonly notes: string | null;
  readonly lines: readonly InvoicePdfLine[];
  readonly totalUsd: string;
  readonly paidUsd: string;
  readonly outstandingUsd: string;
  readonly creditUsd: string;
  readonly payments: readonly InvoicePdfPayment[];
  readonly createdAt: Date;
}

const NAVY = '#16307a';
const BAND = '#dde6f7';
const BORDER = '#8ea2cc';
const TEXT = '#111111';
const MUTED = '#555555';
const WATERMARK = '#d33b3b';

const PAGE_MARGIN = 40;
const FOOTER_HEIGHT = 46;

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

function formatDate(value: string): string {
  return dateFormat.format(new Date(`${value}T00:00:00.000Z`));
}

/** "18900.5000" as "18,900.50": rounded half up to cents for display (spec 6.3). */
export function formatAmount(value: string): string {
  const rounded = new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const [whole = '0', fraction = '00'] = rounded.abs().toFixed(2).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${rounded.isNegative() && !rounded.isZero() ? '-' : ''}${grouped}.${fraction}`;
}

/** A quantity without trailing zeros: "2.0000" as "2", "1250.5000" as "1,250.5". */
export function formatQuantity(value: string): string {
  const [whole = '0', fraction = ''] = value.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return trimmed === '' ? grouped : `${grouped}.${trimmed}`;
}

/** A unit price: at least 2 decimals, up to the 4 stored. */
function formatPrice(value: string): string {
  const [whole = '0', fraction = ''] = value.split('.');
  const trimmed = fraction.replace(/0+$/, '').padEnd(2, '0');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${trimmed}`;
}

type Doc = PDFKit.PDFDocument;

/** Font size of the cost details under a line's description. */
const DETAIL_SIZE = 8;

const COLUMNS = [
  { title: '#', share: 0.06, align: 'left' },
  { title: 'Description', share: 0.5, align: 'left' },
  { title: 'Quantity', share: 0.12, align: 'right' },
  { title: 'Unit price (USD)', share: 0.16, align: 'right' },
  { title: 'Amount (USD)', share: 0.16, align: 'right' },
] as const;

/**
 * Renders an internal invoice as an A4 PDF: the company, the bill-to
 * customer, invoice number, date and order, the lines, totals with paid and
 * outstanding amounts, the payments received, notes and the company's
 * primary bank account. A cancelled invoice carries a diagonal marking. The
 * output depends only on the content.
 */
export function renderInvoicePdf(content: InvoicePdfContent): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: PAGE_MARGIN,
    bufferPages: true,
    info: {
      Title: `Invoice ${content.number}`,
      Author: content.company.name,
      Subject: `Internal invoice for ${content.customer.companyName}`,
      CreationDate: content.createdAt,
      ModDate: content.createdAt,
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
  drawParties(doc, content);
  drawLines(doc, content);
  drawTotals(doc, content);
  drawPayments(doc, content);
  drawNotesAndBank(doc, content);

  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    if (content.status === 'CANCELLED') drawWatermark(doc, 'CANCELLED');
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

function ensureSpace(doc: Doc, height: number): void {
  if (doc.y + height > pageBottom(doc)) {
    doc.addPage();
    doc.y = PAGE_MARGIN;
  }
}

function drawHeader(doc: Doc, content: InvoicePdfContent): void {
  const width = contentWidth(doc);
  const { company } = content;
  doc
    .fillColor(NAVY)
    .font('Helvetica-Bold')
    .fontSize(16)
    .text(company.name, PAGE_MARGIN, PAGE_MARGIN, { width: width * 0.6 });
  doc.font('Helvetica').fontSize(9).fillColor(MUTED);
  for (const line of [
    company.address,
    company.telephone ? `Tel: ${company.telephone}` : null,
    company.email,
    company.tin ? `TIN: ${company.tin}` : null,
  ]) {
    if (line) doc.text(line, { width: width * 0.6 });
  }
  const leftBottom = doc.y;

  doc
    .fillColor(TEXT)
    .font('Helvetica-Bold')
    .fontSize(22)
    .text('INVOICE', PAGE_MARGIN, PAGE_MARGIN, { width, align: 'right' });
  const metaX = PAGE_MARGIN + width * 0.62;
  let y = doc.y + 4;
  const rows: [string, string][] = [
    ['Invoice No.:', content.number],
    ['Date:', formatDate(content.issueDate)],
    ['Order:', content.orderNumber ?? '—'],
    ['Status:', INVOICE_STATUS_LABELS[content.status]],
  ];
  for (const [label, value] of rows) {
    doc.font('Helvetica-Bold').fontSize(10).fillColor(TEXT).text(label, metaX, y, {
      width: 70,
      lineBreak: false,
    });
    doc.font('Helvetica').text(value, metaX + 72, y, {
      width: width * 0.38 - 72,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
    });
    y += 15;
  }
  const ruleY = Math.max(leftBottom, y) + 8;
  doc
    .moveTo(PAGE_MARGIN, ruleY)
    .lineTo(PAGE_MARGIN + width, ruleY)
    .lineWidth(1)
    .strokeColor(NAVY)
    .stroke();
  doc.y = ruleY + 12;
}

function drawParties(doc: Doc, content: InvoicePdfContent): void {
  const top = doc.y;
  const { customer } = content;
  doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text('BILL TO', PAGE_MARGIN, top);
  doc.font('Helvetica-Bold').fontSize(11).fillColor(TEXT).text(customer.companyName);
  doc.font('Helvetica').fontSize(9.5).fillColor(TEXT);
  doc.text(`${customer.customerName} · Customer No: ${customer.code}`);
  if (customer.tin) doc.text(`TIN: ${customer.tin}`);
  if (customer.address) doc.text(customer.address);
  doc.y += 12;
}

function drawLines(doc: Doc, content: InvoicePdfContent): void {
  const x = PAGE_MARGIN;
  const width = contentWidth(doc);
  const header = (rowY: number) => {
    doc.rect(x, rowY, width, 18).fill(BAND);
    let columnX = x + 6;
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(9);
    for (const column of COLUMNS) {
      doc.text(column.title, columnX, rowY + 5, {
        width: width * column.share - 12,
        align: column.align,
        lineBreak: false,
      });
      columnX += width * column.share;
    }
    return rowY + 20;
  };
  ensureSpace(doc, 60);
  let y = header(doc.y);
  doc.font('Helvetica').fontSize(9.5);
  for (const line of content.lines) {
    const descriptionWidth = width * COLUMNS[1].share - 12;
    const descriptionHeight = Math.max(
      doc.heightOfString(line.description, { width: descriptionWidth }),
      11,
    );
    const detail = costDetailText(line);
    doc.fontSize(DETAIL_SIZE);
    const detailHeight = detail ? doc.heightOfString(detail, { width: descriptionWidth }) + 1 : 0;
    doc.fontSize(9.5);
    const height = descriptionHeight + detailHeight + 7;
    if (y + height > pageBottom(doc)) {
      doc.addPage();
      y = header(PAGE_MARGIN);
      doc.font('Helvetica').fontSize(9.5);
    }
    const cells = [
      String(line.lineNumber),
      line.description,
      formatQuantity(line.quantity),
      formatPrice(line.unitPriceUsd),
      formatAmount(line.amountUsd),
    ];
    let columnX = x + 6;
    cells.forEach((cell, index) => {
      const column = COLUMNS[index];
      if (!column) return;
      doc.fillColor(TEXT).text(cell, columnX, y + 3, {
        width: width * column.share - 12,
        align: column.align,
        lineBreak: index === 1,
      });
      columnX += width * column.share;
    });
    if (detail) {
      doc
        .fontSize(DETAIL_SIZE)
        .fillColor(MUTED)
        .text(detail, x + 6 + width * COLUMNS[0].share, y + 4 + descriptionHeight, {
          width: descriptionWidth,
        })
        .fontSize(9.5);
    }
    y += height;
    doc
      .moveTo(x, y)
      .lineTo(x + width, y)
      .lineWidth(0.4)
      .strokeColor('#d5dbe8')
      .stroke();
  }
  doc.y = y + 8;
}

function drawTotals(doc: Doc, content: InvoicePdfContent): void {
  const width = contentWidth(doc);
  const boxWidth = width * 0.46;
  const x = PAGE_MARGIN + width - boxWidth;
  const rows: [string, string, boolean][] = [
    ['Total (USD)', formatAmount(content.totalUsd), true],
    ['Paid (USD)', formatAmount(content.paidUsd), false],
    ['Outstanding (USD)', formatAmount(content.outstandingUsd), true],
  ];
  if (!new Prisma.Decimal(content.creditUsd).isZero()) {
    rows.push(['Credit to customer (USD)', formatAmount(content.creditUsd), false]);
  }
  ensureSpace(doc, rows.length * 18 + 10);
  let y = doc.y;
  for (const [label, value, strong] of rows) {
    if (strong) doc.rect(x, y - 2, boxWidth, 18).fill(BAND);
    doc
      .font(strong ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(10)
      .fillColor(TEXT)
      .text(label, x + 8, y + 2, { width: boxWidth * 0.62, lineBreak: false });
    doc.text(value, x + boxWidth * 0.62, y + 2, { width: boxWidth * 0.38 - 8, align: 'right' });
    y += 18;
  }
  doc.y = y + 10;
}

function drawPayments(doc: Doc, content: InvoicePdfContent): void {
  if (content.payments.length === 0) return;
  ensureSpace(doc, 40);
  doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text('PAYMENTS RECEIVED', PAGE_MARGIN);
  doc.font('Helvetica').fontSize(9.5).fillColor(TEXT);
  for (const payment of content.payments) {
    ensureSpace(doc, 14);
    doc.text(
      `${payment.number} · ${formatDate(payment.paymentDate)} · ${PAYMENT_METHOD_LABELS[payment.paymentMethod]} · USD ${formatAmount(payment.amountUsd)}`,
      PAGE_MARGIN,
    );
  }
  doc.y += 10;
}

function drawNotesAndBank(doc: Doc, content: InvoicePdfContent): void {
  const width = contentWidth(doc);
  if (content.notes) {
    ensureSpace(doc, 40);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text('NOTES', PAGE_MARGIN);
    doc.font('Helvetica').fontSize(9.5).fillColor(TEXT).text(content.notes, PAGE_MARGIN, doc.y, {
      width,
    });
    doc.y += 10;
  }
  const { bank } = content.company;
  if (bank) {
    ensureSpace(doc, 60);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text('BANK DETAILS', PAGE_MARGIN);
    doc.font('Helvetica').fontSize(9.5).fillColor(TEXT);
    doc.text(`${bank.bankName} · ${bank.accountName}`, PAGE_MARGIN);
    doc.text(
      `Account No: ${bank.accountNumber} (${bank.currency})${bank.swiftCode ? ` · SWIFT: ${bank.swiftCode}` : ''}`,
      PAGE_MARGIN,
    );
  }
}

function drawWatermark(doc: Doc, text: string): void {
  doc.save();
  doc.rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] });
  doc
    .fillColor(WATERMARK)
    .opacity(0.16)
    .font('Helvetica-Bold')
    .fontSize(64)
    .text(text, 0, doc.page.height / 2 - 40, { width: doc.page.width, align: 'center' });
  doc.restore();
  doc.opacity(1);
}

function drawFooter(doc: Doc, content: InvoicePdfContent, page: number, pages: number): void {
  const width = contentWidth(doc);
  const top = doc.page.height - PAGE_MARGIN - FOOTER_HEIGHT + 14;
  doc
    .moveTo(PAGE_MARGIN, top)
    .lineTo(PAGE_MARGIN + width, top)
    .lineWidth(0.8)
    .strokeColor(BORDER)
    .stroke();
  // Writing near the bottom margin must not start a new page.
  doc.page.margins.bottom = 0;
  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor(MUTED)
    .text(
      `Internal invoice ${content.number} · issued ${dateTimeFormat.format(content.createdAt)} · ${SYSTEM_NAME}`,
      PAGE_MARGIN,
      top + 8,
      { width: width * 0.8, lineBreak: false },
    )
    .text(`Page ${String(page)} of ${String(pages)}`, PAGE_MARGIN, top + 8, {
      width,
      align: 'right',
      lineBreak: false,
    });
  doc.page.margins.bottom = PAGE_MARGIN;
}
