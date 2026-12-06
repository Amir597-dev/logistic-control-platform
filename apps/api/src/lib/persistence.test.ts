import { describe, expect, it } from 'vitest';

import { AppError } from './errors.js';
import {
  archiveStatusWhere,
  assertVersion,
  containsText,
  mapUniqueViolation,
  updateVersioned,
} from './persistence.js';
import { Prisma } from './prisma.js';

function knownError(code: string) {
  return new Prisma.PrismaClientKnownRequestError('failure', { code, clientVersion: 'test' });
}

describe('containsText', () => {
  it('escapes LIKE wildcards so user text matches literally', () => {
    expect(containsText('50% off_now\\')).toEqual({
      contains: '50\\% off\\_now\\\\',
      mode: 'insensitive',
    });
    expect(containsText('Selam').contains).toBe('Selam');
  });
});

describe('archiveStatusWhere', () => {
  it('maps the list filter to an archivedAt condition', () => {
    expect(archiveStatusWhere('active')).toEqual({ archivedAt: null });
    expect(archiveStatusWhere('archived')).toEqual({ archivedAt: { not: null } });
    expect(archiveStatusWhere('all')).toEqual({});
  });
});

describe('optimistic concurrency', () => {
  it('reports a stale version as VERSION_CONFLICT', async () => {
    expect(() => {
      assertVersion(3, 2);
    }).toThrow(AppError);
    await expect(updateVersioned(() => Promise.reject(knownError('P2025')))).rejects.toMatchObject({
      code: 'VERSION_CONFLICT',
      status: 409,
    });
  });

  it('passes other database errors through unchanged', async () => {
    const other = knownError('P2003');
    await expect(updateVersioned(() => Promise.reject(other))).rejects.toBe(other);
  });
});

describe('mapUniqueViolation', () => {
  it('turns a unique-constraint race into a field-level CONFLICT', async () => {
    await expect(
      mapUniqueViolation(() => Promise.reject(knownError('P2002')), 'Taken', { name: 'Taken' }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409, fields: { name: 'Taken' } });
  });
});
