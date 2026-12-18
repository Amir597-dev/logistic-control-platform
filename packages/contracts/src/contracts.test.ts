import { describe, expect, it } from 'vitest';

import {
  AuthSessionSchema,
  LoginRequestSchema,
  MODULES,
  normalizeUsername,
  PERMISSION_CATALOGUE,
  PERMISSION_CODE_PATTERN,
  PERMISSION_CODES,
} from './index.js';

describe('permission catalogue', () => {
  it('uses the database-enforced code format for every permission', () => {
    for (const code of PERMISSION_CODES) {
      expect(code).toMatch(PERMISSION_CODE_PATTERN);
    }
  });

  it('assigns every permission to a known module', () => {
    for (const definition of Object.values(PERMISSION_CATALOGUE)) {
      expect(MODULES).toContain(definition.module);
    }
  });

  it('gives every permission a short, unique label', () => {
    const labels = Object.values(PERMISSION_CATALOGUE).map((definition) => definition.label);
    for (const label of labels) {
      expect(label.trim()).toBe(label);
      expect(label.length).toBeGreaterThan(0);
      expect(label.length).toBeLessThanOrEqual(40);
    }
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('LoginRequestSchema', () => {
  it('trims the username and rejects unknown fields', () => {
    expect(LoginRequestSchema.parse({ username: '  admin ', password: 'x' }).username).toBe(
      'admin',
    );
    expect(
      LoginRequestSchema.safeParse({ username: 'a', password: 'b', role: 'admin' }).success,
    ).toBe(false);
  });

  it('rejects passwords above the hashing limit', () => {
    expect(LoginRequestSchema.safeParse({ username: 'a', password: 'x'.repeat(129) }).success).toBe(
      false,
    );
  });
});

describe('normalizeUsername', () => {
  it('lowercases and trims', () => {
    expect(normalizeUsername('  Abebe.K ')).toBe('abebe.k');
  });
});

describe('AuthSessionSchema', () => {
  it('rejects permission codes that are not in the catalogue', () => {
    const result = AuthSessionSchema.safeParse({
      user: {
        id: '3f1b3a52-6f0e-4b8c-9f43-2f1d7c1c6a10',
        username: 'admin',
        displayName: 'Administrator',
        department: { id: '9b0c2c8e-2d6f-4f43-8a52-77e4c4a3d1aa', code: 'ADMIN', name: 'Admin' },
        mustChangePassword: false,
      },
      permissions: ['orders.delete-everything'],
      modules: ['identity'],
      csrfToken: 'token',
      session: {
        idleExpiresAt: '2026-12-02T10:00:00.000Z',
        absoluteExpiresAt: '2026-12-03T02:00:00.000Z',
      },
    });
    expect(result.success).toBe(false);
  });
});
