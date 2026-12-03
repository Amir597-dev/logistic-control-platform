import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, constants, mkdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';

import { assertValidKey, type StorageProvider, StorageObjectNotFoundError } from './storage.js';

/**
 * Filesystem storage for development and single-server deployments. Writes go
 * to a temporary file first and are renamed into place, so a crash never
 * leaves a partially written document under its final key.
 */
export class LocalStorageProvider implements StorageProvider {
  readonly kind = 'local' as const;

  constructor(private readonly root: string) {}

  // The content type is recorded by the owning module's metadata, not on disk.
  async put(key: string, body: Buffer, _options: { contentType: string }): Promise<void> {
    const target = this.resolve(key);
    await mkdir(path.dirname(target), { recursive: true, mode: 0o750 });
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, body, { mode: 0o640, flag: 'wx' });
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }

  async get(key: string): Promise<Readable> {
    const target = this.resolve(key);
    if (!(await this.exists(key))) throw new StorageObjectNotFoundError(key);
    return createReadStream(target);
  }

  async exists(key: string): Promise<boolean> {
    try {
      return (await stat(this.resolve(key))).isFile();
    } catch (error) {
      if (isNotFound(error)) return false;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await unlink(this.resolve(key));
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  }

  async checkHealth(): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o750 });
    await access(this.root, constants.R_OK | constants.W_OK);
  }

  /** Maps a validated key to a path that is guaranteed to stay inside the root. */
  private resolve(key: string): string {
    assertValidKey(key);
    const root = path.resolve(this.root);
    const target = path.resolve(root, ...key.split('/'));
    if (!target.startsWith(root + path.sep)) throw new Error('Invalid storage key');
    return target;
  }
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
