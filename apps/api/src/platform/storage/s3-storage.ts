import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  NotFound,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

import { assertValidKey, type StorageProvider, StorageObjectNotFoundError } from './storage.js';

export interface S3StorageOptions {
  readonly bucket: string;
  readonly region: string;
  readonly endpoint: string | undefined;
  readonly forcePathStyle: boolean;
  /**
   * Request AES-256 server-side encryption on upload. Some S3-compatible
   * stores (e.g. Neon Object Storage) do not implement SSE headers; they
   * encrypt at rest themselves, so this is switched off for them.
   */
  readonly serverSideEncryption?: boolean;
  readonly credentials:
    { readonly accessKeyId: string; readonly secretAccessKey: string } | undefined;
}

/**
 * S3-compatible private object storage (AWS S3, MinIO, Cloudflare R2 and
 * similar). The bucket must block public access; objects are written with
 * server-side encryption and an integrity checksum.
 */
export class S3StorageProvider implements StorageProvider {
  readonly kind = 's3' as const;
  private readonly client: S3Client;

  constructor(private readonly options: S3StorageOptions) {
    this.client = new S3Client({
      region: options.region,
      forcePathStyle: options.forcePathStyle,
      // Many S3-compatible stores reject the SDK's default CRC checksum headers;
      // integrity is provided by Content-MD5 on upload instead.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      ...(options.endpoint ? { endpoint: options.endpoint } : {}),
      ...(options.credentials ? { credentials: { ...options.credentials } } : {}),
    });
  }

  async put(key: string, body: Buffer, options: { contentType: string }): Promise<void> {
    assertValidKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.options.bucket,
        Key: key,
        Body: body,
        ContentType: options.contentType,
        ContentMD5: createHash('md5').update(body).digest('base64'),
        ...(this.options.serverSideEncryption === false
          ? {}
          : { ServerSideEncryption: 'AES256' as const }),
      }),
    );
  }

  async get(key: string): Promise<Readable> {
    assertValidKey(key);
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.options.bucket, Key: key }),
      );
      if (!(result.Body instanceof Readable)) throw new StorageObjectNotFoundError(key);
      return result.Body;
    } catch (error) {
      if (error instanceof NoSuchKey) throw new StorageObjectNotFoundError(key);
      throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    assertValidKey(key);
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.options.bucket, Key: key }));
      return true;
    } catch (error) {
      if (error instanceof NotFound || error instanceof NoSuchKey) return false;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key }));
  }

  async checkHealth(): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.options.bucket }));
  }

  close(): void {
    this.client.destroy();
  }
}
