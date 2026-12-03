import { describe, expect, it } from 'vitest';

import { effectivePermissions } from './permissions.js';

describe('effectivePermissions', () => {
  it('keeps catalogue permissions of enabled modules', () => {
    const result = effectivePermissions(['users.view', 'audit.view'], ['identity']);
    expect([...result].sort()).toEqual(['audit.view', 'users.view']);
  });

  it('drops unknown codes so stale grants never authorise anything', () => {
    expect([...effectivePermissions(['orders.purge-all', 'users.view'], ['identity'])]).toEqual([
      'users.view',
    ]);
  });

  it('drops permissions of disabled modules', () => {
    expect(effectivePermissions(['users.view'], []).size).toBe(0);
  });
});
