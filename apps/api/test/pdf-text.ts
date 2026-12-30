import { inflateSync } from 'node:zlib';

/** One run of text drawn on a PDF page; `y` counts from the bottom of the page. */
export interface PdfTextRun {
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

/**
 * The text runs of a PDF written by pdfkit with the standard fonts, in drawing
 * order. Enough for tests to check what is printed and where; not a general
 * PDF reader. A wrapped value gives one run per word or line.
 */
export function pdfTextRuns(pdf: Buffer): PdfTextRun[] {
  return pdfPages(pdf).flat();
}

/** The text runs of each page (each page has one content stream). */
export function pdfPages(pdf: Buffer): PdfTextRun[][] {
  const source = pdf.toString('latin1');
  const pages: PdfTextRun[][] = [];
  for (const match of source.matchAll(/\/Filter \/FlateDecode\s*>>\s*stream\r?\n/g)) {
    const start = match.index + match[0].length;
    const end = source.indexOf('endstream', start);
    const runs: PdfTextRun[] = [];
    const page = inflateSync(pdf.subarray(start, end)).toString('latin1');
    for (const text of page.matchAll(/1 0 0 1 ([-\d.]+) ([-\d.]+) Tm[^[]*\[([^\]]*)\] TJ/g)) {
      const hex = [...(text[3] ?? '').matchAll(/<([0-9a-f]*)>/gi)].map((part) => part[1]).join('');
      runs.push({
        text: new TextDecoder('windows-1252').decode(Buffer.from(hex, 'hex')),
        x: Number(text[1]),
        y: Number(text[2]),
      });
    }
    pages.push(runs);
  }
  return pages;
}

/** All printed text with single spaces. */
export function pdfText(pdf: Buffer): string {
  return pdfTextRuns(pdf)
    .map((run) => run.text)
    .join(' ')
    .replace(/\s+/g, ' ');
}
