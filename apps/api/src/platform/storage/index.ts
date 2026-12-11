import type { Config } from '../../config/env.js';
import { LocalStorageProvider } from './local-storage.js';
import { S3StorageProvider } from './s3-storage.js';
import type { StorageProvider } from './storage.js';

export function createStorageProvider(config: Config['storage']): StorageProvider {
  return config.provider === 'local'
    ? new LocalStorageProvider(config.root)
    : new S3StorageProvider({
        bucket: config.bucket,
        region: config.region,
        endpoint: config.endpoint,
        forcePathStyle: config.forcePathStyle,
        serverSideEncryption: config.serverSideEncryption,
        credentials: config.credentials,
      });
}

export { hasPdfSignature } from './pdf.js';
export {
  assertValidKey,
  generateObjectKey,
  StorageObjectNotFoundError,
  type StorageProvider,
} from './storage.js';
