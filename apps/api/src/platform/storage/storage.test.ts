import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';

import { describe, expect, it } from 'vitest';

import { LocalStorageProvider } from './local-storage.js';
import { hasPdfSignature } from './pdf.js';
import { assertValidKey, generateObjectKey, StorageObjectNotFoundError } from './storage.js';

describe('storage keys', () => {
  it('generates random keys partitioned by UTC year and month', () => {
    const key = generateObjectKey('operation-documents', new Date('2026-12-02T23:30:00Z'));
    expect(key).toMatch(/^operation-documents\/2026\/12\/[0-9a-f-]{36}$/);
    expect(generateObjectKey('x')).not.toBe(generateObjectKey('x'));
  });

  it('rejects traversal and unexpected characters', () => {
    for (const bad of ['../etc/passwd', 'a/../../b', '/abs', 'A/B', 'a//b', 'a/b.pdf', '']) {
      expect(() => {
        assertValidKey(bad);
      }).toThrow(/Invalid storage key/);
    }
  });
});

describe('LocalStorageProvider', () => {
  it('writes, reads, checks and deletes objects inside its root', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'lcs-storage-'));
    const storage = new LocalStorageProvider(root);
    await storage.checkHealth();

    const key = 'tests/2026/12/object-1';
    await storage.put(key, Buffer.from('hello'), { contentType: 'text/plain' });
    expect(await storage.exists(key)).toBe(true);
    expect(await text(await storage.get(key))).toBe('hello');
    expect(await readdir(path.join(root, 'tests', '2026', '12'))).toEqual(['object-1']);

    await storage.delete(key);
    expect(await storage.exists(key)).toBe(false);
    await expect(storage.get(key)).rejects.toThrow(StorageObjectNotFoundError);
    await storage.delete(key);
  });
});

describe('hasPdfSignature', () => {
  it('accepts real PDF headers', () => {
    expect(hasPdfSignature(Buffer.from('%PDF-1.7\n%âãÏÓ'))).toBe(true);
    expect(hasPdfSignature(Buffer.from('\r\n%PDF-1.4'))).toBe(true);
    expect(
      hasPdfSignature(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('%PDF-2.0')])),
    ).toBe(true);
  });

  it('rejects other content even when it mentions %PDF-', () => {
    expect(hasPdfSignature(Buffer.from('<html>%PDF-1.7'))).toBe(false);
    expect(hasPdfSignature(Buffer.from('MZ\x90\x00'))).toBe(false);
    expect(hasPdfSignature(Buffer.alloc(0))).toBe(false);
  });
});
