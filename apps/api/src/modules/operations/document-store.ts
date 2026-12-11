import type { DocumentCategory } from '@lcs/contracts';

import type { Clock } from '../../lib/clock.js';
import type { Logger } from '../../lib/logger.js';
import { generateObjectKey, type StorageProvider } from '../../platform/storage/index.js';
import type { ValidatedDocument } from './document-files.js';

/** A validated document written to the private store, not yet recorded. */
export interface StoredDocument {
  readonly category: DocumentCategory;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly storageKey: string;
}

export const DOCUMENT_KEY_PREFIX = 'operation-documents';
export const PDF_CONTENT_TYPE = 'application/pdf';

/**
 * Writes documents to the private store before the database transaction that
 * records them (spec section 9.4: no storage call holds database locks).
 * When the transaction fails, `discard` removes the files again; keys are
 * random and single-use, so nothing else can refer to them.
 */
export class OperationDocumentStore {
  constructor(
    private readonly storage: StorageProvider,
    private readonly clock: Clock,
    private readonly logger: Logger,
  ) {}

  async put(documents: readonly ValidatedDocument[]): Promise<StoredDocument[]> {
    const stored: StoredDocument[] = [];
    try {
      for (const document of documents) {
        const storageKey = generateObjectKey(DOCUMENT_KEY_PREFIX, this.clock.now());
        await this.storage.put(storageKey, document.content, { contentType: PDF_CONTENT_TYPE });
        stored.push({
          category: document.category,
          fileName: document.fileName,
          sizeBytes: document.sizeBytes,
          sha256: document.sha256,
          storageKey,
        });
      }
      return stored;
    } catch (error) {
      await this.discard(stored);
      throw error;
    }
  }

  /** Best effort: a file that cannot be removed is logged and stays unreferenced. */
  async discard(documents: readonly StoredDocument[]): Promise<void> {
    for (const document of documents) {
      try {
        await this.storage.delete(document.storageKey);
      } catch (error) {
        this.logger.error(
          { err: error, storageKey: document.storageKey },
          'Could not remove an unrecorded operation document',
        );
      }
    }
  }

  open(storageKey: string) {
    return this.storage.get(storageKey);
  }
}
