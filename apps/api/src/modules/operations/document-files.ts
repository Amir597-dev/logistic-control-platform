import { createHash } from 'node:crypto';

import {
  ACCEPTED_DOCUMENT_TYPES,
  type DocumentCategory,
  documentCategoryForField,
} from '@lcs/contracts';

import { formatMegabytes, type UploadedFile } from '../../http/multipart.js';
import { hasPdfSignature } from '../../platform/storage/index.js';

/** A document upload that passed every check and is ready to be stored. */
export interface ValidatedDocument {
  readonly category: DocumentCategory;
  readonly field: string;
  readonly fileName: string;
  readonly content: Buffer;
  readonly sizeBytes: number;
  /** SHA-256 of the content, lowercase hexadecimal. */
  readonly sha256: string;
}

export interface DocumentValidation {
  readonly documents: readonly ValidatedDocument[];
  /** Field-level messages keyed by the multipart field name. */
  readonly fieldErrors: Readonly<Record<string, string>>;
}

const MAX_FILE_NAME_LENGTH = 255;

/**
 * Checks each uploaded document (spec section 7.6): a known category, not
 * empty, within the size limit, declared as PDF, and starting with the PDF
 * signature bytes (the declared type and extension alone are not trusted).
 * The original name is kept only as display metadata.
 */
export function validateDocuments(
  uploads: readonly UploadedFile[],
  maxFileBytes: number,
): DocumentValidation {
  const documents: ValidatedDocument[] = [];
  const fieldErrors: Record<string, string> = {};
  for (const upload of uploads) {
    const category = documentCategoryForField(upload.field);
    if (category === undefined) {
      fieldErrors[upload.field] = 'This file field is not accepted';
      continue;
    }
    if (upload.content.length === 0) {
      fieldErrors[upload.field] = 'The file is empty';
      continue;
    }
    if (upload.content.length > maxFileBytes) {
      fieldErrors[upload.field] = `The file is larger than ${formatMegabytes(maxFileBytes)}`;
      continue;
    }
    const declaredPdf = (ACCEPTED_DOCUMENT_TYPES as readonly string[]).includes(
      upload.declaredType.toLowerCase(),
    );
    if (!declaredPdf || !hasPdfSignature(upload.content)) {
      fieldErrors[upload.field] = 'Upload a PDF file';
      continue;
    }
    documents.push({
      category,
      field: upload.field,
      fileName: displayFileName(upload.fileName),
      content: upload.content,
      sizeBytes: upload.content.length,
      sha256: createHash('sha256').update(upload.content).digest('hex'),
    });
  }
  return { documents, fieldErrors };
}

/**
 * A safe display name: the last path segment, without control characters,
 * trimmed and at most 255 characters (keeping the extension), or
 * `document.pdf` when nothing is left.
 */
export function displayFileName(raw: string): string {
  const lastSegment = raw.split(/[/\\]/).pop() ?? '';
  const cleaned = lastSegment
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned === '' || cleaned === '.' || cleaned === '..') return 'document.pdf';
  if (cleaned.length <= MAX_FILE_NAME_LENGTH) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : '';
  return cleaned.slice(0, MAX_FILE_NAME_LENGTH - extension.length).trimEnd() + extension;
}
