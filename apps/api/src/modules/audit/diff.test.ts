import { describe, expect, it } from 'vitest';

import { diffFields, REDACTED } from './diff.js';

describe('diffFields', () => {
  it('records only changed fields with JSON-safe values', () => {
    const changedAt = new Date('2026-12-02T10:00:00.000Z');
    const changes = diffFields(
      { name: 'Operation', archivedAt: null as Date | null, version: 1 },
      { name: 'Operations', archivedAt: changedAt as Date | null, version: 1 },
      ['name', 'archivedAt', 'version'],
    );
    expect(changes).toEqual({
      name: { from: 'Operation', to: 'Operations' },
      archivedAt: { from: null, to: '2026-12-02T10:00:00.000Z' },
    });
  });

  it('records redacted fields as changed without their values', () => {
    const changes = diffFields(
      { accountNumber: '1000123' },
      { accountNumber: '1000999' },
      ['accountNumber'],
      { redact: ['accountNumber'] },
    );
    expect(changes).toEqual({ accountNumber: { from: REDACTED, to: REDACTED } });
  });

  it('returns an empty summary when nothing changed', () => {
    expect(diffFields({ a: 1 }, { a: 1 }, ['a'])).toEqual({});
  });
});
