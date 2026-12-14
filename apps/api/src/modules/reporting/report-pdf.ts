import { REPORT_TEMPLATE_VERSION } from '@lcs/contracts';
import PDFDocument from 'pdfkit';

import { formatInstant } from './report-format.js';

/**
 * The controlled report template (spec REP 03): every report PDF, printed or
 * exported, is drawn by this renderer from a ReportPdfDocument, so the same
 * data always gives the same pages. A4, the company profile in the header
 * (never a template's sample name), filters and data snapshot, summary
 * figures, boxes, tables with group and subtotal rows, and a footer with the
 * report reference, template version and page numbers.
 */

export const REPORT_FALLBACK_BRAND = 'Sora General';
const SYSTEM_NAME = 'Sora General Logistics Control System';

export interface ReportPdfCompany {
  readonly name: string;
  readonly address: string | null;
  readonly telephone: string | null;
  readonly email: string | null;
  readonly tin: string | null;
}

export interface ReportTableColumn {
  readonly title: string;
  /** Share of the content width; the shares of a table add up to 1. */
  readonly share: number;
  readonly align?: 'left' | 'right';
}

export interface ReportTableRow {
  readonly cells: readonly string[];
  /** group: band with bold text; subtotal / total: totals rows. */
  readonly style?: 'group' | 'subtotal' | 'total';
}

export type ReportBlock =
  | { readonly kind: 'cards'; readonly items: readonly (readonly [string, string])[] }
  | {
      readonly kind: 'boxes';
      readonly boxes: readonly {
        readonly title: string;
        readonly rows: readonly (readonly [string, string])[];
      }[];
    }
  | { readonly kind: 'heading'; readonly text: string }
  | { readonly kind: 'note'; readonly text: string; readonly tone?: 'info' | 'success' | 'warning' }
  | {
      readonly kind: 'table';
      readonly columns: readonly ReportTableColumn[];
      readonly rows: readonly ReportTableRow[];
      /** Shown instead of an empty table. */
      readonly empty?: string;
    };

export interface ReportPdfDocument {
  /** "Customer transaction report". */
  readonly title: string;
  /** The account or order the report is about. */
  readonly subtitle: string | null;
  readonly company: ReportPdfCompany;
  /** "RPT-000184", or "Print copy" for a print. */
  readonly reference: string;
  readonly generatedAt: Date;
  /** When the data was read. */
  readonly snapshotAt: Date;
  readonly filters: readonly (readonly [string, string])[];
  readonly blocks: readonly ReportBlock[];
  readonly landscape: boolean;
}

/** Called while rows are drawn, so a job can report its progress. */
export type RowProgress = (rowsDrawn: number) => Promise<void>;

const NAVY = '#16307a';
const BAND = '#dde6f7';
const LIGHT_BAND = '#eef3fc';
const BORDER = '#8ea2cc';
const RULE = '#d5dbe8';
const TEXT = '#111111';
const MUTED = '#555555';
const TONES = {
  info: { fill: '#eef4ff', text: '#0b3fa8' },
  success: { fill: '#e3f5e8', text: '#18763a' },
  warning: { fill: '#fff3d6', text: '#8a4b00' },
} as const;

const MARGIN = 36;
const FOOTER_HEIGHT = 40;
const PROGRESS_EVERY = 250;

type Doc = PDFKit.PDFDocument;

export async function renderReportPdf(
  content: ReportPdfDocument,
  onProgress?: RowProgress,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    layout: content.landscape ? 'landscape' : 'portrait',
    margin: MARGIN,
    bufferPages: true,
    info: {
      Title: `${content.title} ${content.reference}`,
      Author: content.company.name,
      Subject: content.subtitle ?? content.title,
      CreationDate: content.generatedAt,
      ModDate: content.generatedAt,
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
  let rowsDrawn = 0;
  for (const block of content.blocks) {
    switch (block.kind) {
      case 'cards':
        drawCards(doc, block.items);
        break;
      case 'boxes':
        drawBoxes(doc, block.boxes);
        break;
      case 'heading':
        drawHeading(doc, block.text);
        break;
      case 'note':
        drawNote(doc, block.text, block.tone ?? 'info');
        break;
      case 'table':
        rowsDrawn = await drawTable(doc, block, rowsDrawn, onProgress);
        break;
    }
  }

  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    drawFooter(doc, content, index - range.start + 1, range.count);
  }
  doc.end();
  return finished;
}

function width(doc: Doc): number {
  return doc.page.width - MARGIN * 2;
}

function bottom(doc: Doc): number {
  return doc.page.height - MARGIN - FOOTER_HEIGHT;
}

function ensureSpace(doc: Doc, height: number): void {
  if (doc.y + height > bottom(doc)) {
    doc.addPage();
    doc.y = MARGIN;
  }
}

function drawHeader(doc: Doc, content: ReportPdfDocument): void {
  const full = width(doc);
  const { company } = content;
  doc
    .fillColor(NAVY)
    .font('Helvetica-Bold')
    .fontSize(15)
    .text(company.name, MARGIN, MARGIN, { width: full * 0.58 });
  doc.font('Helvetica').fontSize(8.5).fillColor(MUTED);
  for (const line of [
    company.address,
    [company.telephone ? `Tel: ${company.telephone}` : null, company.email]
      .filter(Boolean)
      .join(' · ') || null,
    company.tin ? `TIN: ${company.tin}` : null,
  ]) {
    if (line) doc.text(line, { width: full * 0.54 });
  }
  const leftBottom = doc.y;

  const metaX = MARGIN + full * 0.56;
  const metaWidth = full * 0.44;
  let y = MARGIN;
  for (const [label, value] of [
    ['Report ID:', content.reference],
    ['Generated:', formatInstant(content.generatedAt)],
    ['Data snapshot:', formatInstant(content.snapshotAt)],
    ['Time zone:', 'Africa/Addis_Ababa'],
  ] as const) {
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(TEXT).text(label, metaX, y, {
      width: 74,
      lineBreak: false,
    });
    doc.font('Helvetica').text(value, metaX + 76, y, {
      width: metaWidth - 76,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
    });
    y += 12;
  }

  let top = Math.max(leftBottom, y) + 8;
  doc.rect(MARGIN, top, full, 28).fill(BAND);
  doc
    .fillColor(NAVY)
    .font('Helvetica-Bold')
    .fontSize(14)
    .text(content.title.toUpperCase(), MARGIN, top + 8, { width: full, align: 'center' });
  top += 36;
  if (content.subtitle) {
    doc
      .fillColor(TEXT)
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .text(content.subtitle, MARGIN, top, { width: full, align: 'center' });
    top = doc.y + 4;
  }
  if (content.filters.length > 0) {
    const text = content.filters.map(([label, value]) => `${label}: ${value}`).join('   |   ');
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(text, MARGIN, top, {
      width: full,
      align: 'center',
    });
    top = doc.y;
  }
  doc.y = top + 10;
}

function drawCards(doc: Doc, items: readonly (readonly [string, string])[]): void {
  if (items.length === 0) return;
  const full = width(doc);
  const perRow = Math.min(items.length, 5);
  const gap = 8;
  const cardWidth = (full - gap * (perRow - 1)) / perRow;
  for (let start = 0; start < items.length; start += perRow) {
    ensureSpace(doc, 46);
    const y = doc.y;
    items.slice(start, start + perRow).forEach(([label, value], index) => {
      const x = MARGIN + index * (cardWidth + gap);
      doc.roundedRect(x, y, cardWidth, 40, 4).lineWidth(0.8).strokeColor(BORDER).stroke();
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(MUTED)
        .text(label, x + 8, y + 6, {
          width: cardWidth - 16,
          lineBreak: false,
          ellipsis: true,
        });
      doc
        .font('Helvetica-Bold')
        .fontSize(11.5)
        .fillColor(TEXT)
        .text(value, x + 8, y + 20, {
          width: cardWidth - 16,
          lineBreak: false,
          ellipsis: true,
        });
    });
    doc.y = y + 48;
  }
  doc.y += 2;
}

function drawBoxes(
  doc: Doc,
  boxes: readonly {
    readonly title: string;
    readonly rows: readonly (readonly [string, string])[];
  }[],
): void {
  if (boxes.length === 0) return;
  const full = width(doc);
  const gap = 12;
  const boxWidth = (full - gap * (boxes.length - 1)) / boxes.length;
  const labelWidth = Math.min(96, boxWidth * 0.38);
  const heights = boxes.map(
    (box) =>
      26 +
      box.rows.reduce((sum, [, value]) => {
        doc.font('Helvetica').fontSize(9);
        return (
          sum + Math.max(doc.heightOfString(value, { width: boxWidth - labelWidth - 20 }), 11) + 3
        );
      }, 0) +
      6,
  );
  const height = Math.max(...heights);
  ensureSpace(doc, height + 8);
  const top = doc.y;
  boxes.forEach((box, index) => {
    const x = MARGIN + index * (boxWidth + gap);
    doc.roundedRect(x, top, boxWidth, height, 4).lineWidth(0.8).strokeColor(BORDER).stroke();
    doc.rect(x + 0.5, top + 0.5, boxWidth - 1, 18).fill(LIGHT_BAND);
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(NAVY)
      .text(box.title, x + 8, top + 5, {
        width: boxWidth - 16,
        lineBreak: false,
      });
    let y = top + 26;
    for (const [label, value] of box.rows) {
      doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(TEXT)
        .text(label, x + 8, y, {
          width: labelWidth,
          lineBreak: false,
        });
      doc.font('Helvetica').text(value, x + 8 + labelWidth + 4, y, {
        width: boxWidth - labelWidth - 20,
      });
      y = Math.max(doc.y, y + 11) + 3;
    }
  });
  doc.y = top + height + 10;
}

function drawHeading(doc: Doc, text: string): void {
  ensureSpace(doc, 40);
  doc.font('Helvetica-Bold').fontSize(11).fillColor(NAVY).text(text, MARGIN, doc.y);
  doc.y += 4;
}

function drawNote(doc: Doc, text: string, tone: keyof typeof TONES): void {
  const full = width(doc);
  doc.font('Helvetica').fontSize(8.5);
  const height = doc.heightOfString(text, { width: full - 20 }) + 10;
  ensureSpace(doc, height + 6);
  const top = doc.y;
  doc.roundedRect(MARGIN, top, full, height, 3).fill(TONES[tone].fill);
  doc.fillColor(TONES[tone].text).text(text, MARGIN + 10, top + 5, { width: full - 20 });
  doc.y = top + height + 8;
}

async function drawTable(
  doc: Doc,
  table: Extract<ReportBlock, { kind: 'table' }>,
  rowsBefore: number,
  onProgress: RowProgress | undefined,
): Promise<number> {
  const full = width(doc);
  const x = MARGIN;
  const columnWidths = table.columns.map((column) => full * column.share);
  const header = (rowY: number): number => {
    doc.font('Helvetica-Bold').fontSize(8);
    const height =
      Math.max(
        ...table.columns.map((column, index) =>
          doc.heightOfString(column.title, { width: (columnWidths[index] ?? 0) - 8 }),
        ),
      ) + 8;
    doc.rect(x, rowY, full, height).fill(BAND);
    let columnX = x;
    table.columns.forEach((column, index) => {
      const columnWidth = columnWidths[index] ?? 0;
      doc.fillColor(NAVY).text(column.title, columnX + 4, rowY + 4, {
        width: columnWidth - 8,
        align: column.align ?? 'left',
      });
      columnX += columnWidth;
    });
    return rowY + height + 1;
  };

  if (table.rows.length === 0) {
    ensureSpace(doc, 40);
    let y = header(doc.y);
    doc.font('Helvetica-Oblique').fontSize(9).fillColor(MUTED);
    doc.text(table.empty ?? 'No records match these filters.', x + 4, y + 4, { width: full - 8 });
    y = doc.y + 6;
    doc.y = y + 6;
    return rowsBefore;
  }

  ensureSpace(doc, 50);
  let y = header(doc.y);
  let drawn = rowsBefore;
  for (const row of table.rows) {
    const bold = row.style !== undefined;
    const cells = cellLayout(row, columnWidths);
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
    const height =
      Math.max(
        ...cells.map((cell) => doc.heightOfString(cell.text, { width: cell.width - 8 })),
        10,
      ) + 6;
    if (y + height > bottom(doc)) {
      doc.addPage();
      y = header(MARGIN);
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
    }
    if (row.style === 'group') doc.rect(x, y, full, height).fill(LIGHT_BAND);
    if (row.style === 'subtotal') doc.rect(x, y, full, height).fill('#f4f6fb');
    if (row.style === 'total') doc.rect(x, y, full, height).fill(BAND);
    for (const cell of cells) {
      if (cell.text === '') continue;
      const column = table.columns[cell.index];
      doc
        .fillColor(row.style === 'total' || row.style === 'group' ? NAVY : TEXT)
        .text(cell.text, x + cell.offset + 4, y + 3, {
          width: cell.width - 8,
          align: cell.span > 1 ? 'left' : (column?.align ?? 'left'),
        });
    }
    y += height;
    doc
      .moveTo(x, y)
      .lineTo(x + full, y)
      .lineWidth(0.4)
      .strokeColor(RULE)
      .stroke();
    drawn += 1;
    if (onProgress && drawn % PROGRESS_EVERY === 0) await onProgress(drawn);
  }
  doc.y = y + 10;
  return drawn;
}

/**
 * Where each cell of a row is drawn. In group, subtotal and total rows a
 * label spans the empty cells after it, so "Subtotal - Deposits" is not
 * squeezed into the first column.
 */
function cellLayout(
  row: ReportTableRow,
  widths: readonly number[],
): { index: number; text: string; offset: number; width: number; span: number }[] {
  const result: { index: number; text: string; offset: number; width: number; span: number }[] = [];
  let offset = 0;
  for (let index = 0; index < widths.length; index += 1) {
    const text = row.cells[index] ?? '';
    let span = 1;
    // Only the row's label (first cell) spans; amounts keep their own column.
    if (row.style !== undefined && index === 0 && text !== '') {
      while (index + span < widths.length && (row.cells[index + span] ?? '') === '') span += 1;
    }
    const width = widths.slice(index, index + span).reduce((sum, value) => sum + value, 0);
    result.push({ index, text, offset, width, span });
    offset += width;
    index += span - 1;
  }
  return result;
}

function drawFooter(doc: Doc, content: ReportPdfDocument, page: number, pages: number): void {
  const full = width(doc);
  const top = doc.page.height - MARGIN - FOOTER_HEIGHT + 12;
  doc
    .moveTo(MARGIN, top)
    .lineTo(MARGIN + full, top)
    .lineWidth(0.8)
    .strokeColor(BORDER)
    .stroke();
  // Writing near the bottom margin must not start a new page.
  doc.page.margins.bottom = 0;
  doc
    .font('Helvetica-Oblique')
    .fontSize(7.5)
    .fillColor(MUTED)
    .text(
      `${content.reference} · Generated from committed records · Template ${REPORT_TEMPLATE_VERSION} · ${SYSTEM_NAME}`,
      MARGIN,
      top + 7,
      { width: full * 0.8, lineBreak: false },
    )
    .font('Helvetica')
    .text(`Page ${String(page)} of ${String(pages)}`, MARGIN, top + 7, {
      width: full,
      align: 'right',
      lineBreak: false,
    });
  doc.page.margins.bottom = MARGIN;
}
