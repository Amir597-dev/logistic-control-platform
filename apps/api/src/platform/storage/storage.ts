import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';

/**
 * Private document storage (spec sections 2.2 and 11.1). Domain modules depend
 * on this interface only, so local development storage and S3-compatible
 * production storage are interchangeable. Objects are never publicly
 * readable; downloads always pass through an authorised API endpoint.
 */
export interface StorageProvider {
  readonly kind: 'local' | 's3';
  /** Stores bytes under `key`, replacing nothing: keys are random and single-use. */
  put(key: string, body: Buffer, options: { contentType: string }): Promise<void>;
  /** Opens the object for streaming; rejects with StorageObjectNotFoundError if absent. */
  get(key: string): Promise<Readable>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  /** Readiness probe: verifies the store is reachable and writable/readable. */
  checkHealth(): Promise<void>;
  /** Releases network resources on shutdown, when the provider holds any. */
  close?(): void;
}

export class StorageObjectNotFoundError extends Error {
  constructor(key: string) {
    super(`Storage object not found: ${key}`);
    this.name = 'StorageObjectNotFoundError';
  }
}

/** Keys are lowercase path segments of letters, digits, dashes and underscores. */
export const STORAGE_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*$/;

export function assertValidKey(key: string): void {
  if (key.length > 512 || !STORAGE_KEY_PATTERN.test(key)) {
    throw new Error('Invalid storage key');
  }
}

/**
 * Builds a random, non-guessable object key such as
 * `operation-documents/2026/12/0d4f...`. User-supplied file names are never
 * part of a key; they are stored separately as metadata.
 */
export function generateObjectKey(prefix: string, now: Date = new Date()): string {
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const key = `${prefix}/${year}/${month}/${randomUUID()}`;
  assertValidKey(key);
  return key;
}
