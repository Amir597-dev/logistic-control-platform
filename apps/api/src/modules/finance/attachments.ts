import { createHash } from 'node:crypto';

import {
  EXPENSE_ATTACHMENT_TYPES,
  LEDGER_ATTACHMENT_FIELD,
  RECEIPT_ATTACHMENT_TYPES,
} from '@lcs/contracts';

import { formatMegabytes, type UploadedFile } from '../../http/multipart.js';
import type { Clock } from '../../lib/clock.js';
import { errors } from '../../lib/errors.js';
import type { Logger } from '../../lib/logger.js';
import {
  generateObjectKey,
  hasPdfSignature,
  type StorageProvider,
} from '../../platform/storage/index.js';
import { displayFileName } from './file-names.js';

export type AttachmentType = (typeof RECEIPT_ATTACHMENT_TYPES)[number];

/** A validated attachment ready to be stored. */
export interface ValidatedAttachment {
  readonly fileName: string;
  readonly contentType: AttachmentType;
  readonly content: Buffer;
  readonly sizeBytes: number;
  readonly sha256: string;
}

/** An attachment written to the private store, not yet recorded. */
export interface StoredAttachment {
  readonly fileName: string;
  readonly contentType: AttachmentType;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly storageKey: string;
}

const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The type the content really is, from its signature bytes; undefined when unknown. */
export function detectAttachmentType(content: Buffer): AttachmentType | undefined {
  if (hasPdfSignature(content)) return 'application/pdf';
  if (content.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC)) return 'image/jpeg';
  if (content.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) return 'image/png';
  return undefined;
}

const DECLARED_ALIASES: Readonly<Record<string, AttachmentType>> = {
  'application/pdf': 'application/pdf',
  'application/x-pdf': 'application/pdf',
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/png': 'image/png',
};

/**
 * Checks the one attachment of a finance request (spec section 7.6): not
 * empty, within the size limit, and both declared and detected (signature
 * bytes) as an accepted type. An expense's invoice must be a PDF; receipts
 * may also be JPEG or PNG (ADR 0009). The original name is display metadata
 * only. Returns undefined when no file was sent.
 */
export function validateAttachment(
  uploads: readonly UploadedFile[],
  options: {
    readonly maxFileBytes: number;
    readonly pdfOnly: boolean;
    readonly required: boolean;
    readonly requiredMessage: string;
  },
): ValidatedAttachment | undefined {
  const field = LEDGER_ATTACHMENT_FIELD;
  const upload = uploads.find((file) => file.field === field);
  if (!upload) {
    if (options.required) throw errors.validation({ [field]: options.requiredMessage });
    return undefined;
  }
  const accepted: readonly string[] = options.pdfOnly
    ? EXPENSE_ATTACHMENT_TYPES
    : RECEIPT_ATTACHMENT_TYPES;
  const wrongType = options.pdfOnly ? 'Upload a PDF file' : 'Upload a PDF, JPG or PNG file';
  if (upload.content.length === 0) throw errors.validation({ [field]: 'The file is empty' });
  if (upload.content.length > options.maxFileBytes) {
    throw errors.validation({
      [field]: `The file is larger than ${formatMegabytes(options.maxFileBytes)}`,
    });
  }
  const declared = DECLARED_ALIASES[upload.declaredType.toLowerCase()];
  const detected = detectAttachmentType(upload.content);
  if (!declared || !detected || declared !== detected || !accepted.includes(detected)) {
    throw errors.validation({ [field]: wrongType });
  }
  return {
    fileName: displayFileName(upload.fileName, detected),
    contentType: detected,
    content: upload.content,
    sizeBytes: upload.content.length,
    sha256: createHash('sha256').update(upload.content).digest('hex'),
  };
}

export const ATTACHMENT_KEY_PREFIX = 'finance-documents';

/**
 * Writes an attachment to the private store before the database transaction
 * that records it (spec section 9.4); `discard` removes it again when the
 * transaction fails. Keys are random and single-use.
 */
export class LedgerAttachmentStore {
  constructor(
    private readonly storage: StorageProvider,
    private readonly clock: Clock,
    private readonly logger: Logger,
  ) {}

  async put(attachment: ValidatedAttachment | undefined): Promise<StoredAttachment | undefined> {
    if (!attachment) return undefined;
    const storageKey = generateObjectKey(ATTACHMENT_KEY_PREFIX, this.clock.now());
    await this.storage.put(storageKey, attachment.content, {
      contentType: attachment.contentType,
    });
    return {
      fileName: attachment.fileName,
      contentType: attachment.contentType,
      sizeBytes: attachment.sizeBytes,
      sha256: attachment.sha256,
      storageKey,
    };
  }

  /** Best effort: a file that cannot be removed is logged and stays unreferenced. */
  async discard(attachment: StoredAttachment | undefined): Promise<void> {
    if (!attachment) return;
    try {
      await this.storage.delete(attachment.storageKey);
    } catch (error) {
      this.logger.error(
        { err: error, storageKey: attachment.storageKey },
        'Could not remove an unrecorded finance document',
      );
    }
  }

  open(storageKey: string) {
    return this.storage.get(storageKey);
  }
}

/** Columns of a ledger_documents row for a stored attachment. */
export function documentColumns(attachment: StoredAttachment, userId: string) {
  return {
    fileName: attachment.fileName,
    contentType: attachment.contentType,
    sizeBytes: attachment.sizeBytes,
    sha256: attachment.sha256,
    storageKey: attachment.storageKey,
    uploadedByUserId: userId,
  };
}
