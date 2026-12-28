import { describe, expect, it } from 'vitest';

import { AuditEventListQuerySchema } from './administration.js';
import { AUDIT_ACTION_LABELS, AUDIT_ACTIONS } from './audit-actions.js';

describe('audit actions', () => {
  it('have distinct names, and none is the beginning of another', () => {
    expect(new Set(Object.values(AUDIT_ACTION_LABELS)).size).toBe(AUDIT_ACTIONS.length);
    const overlapping = AUDIT_ACTIONS.filter((action) =>
      AUDIT_ACTIONS.some((other) => other !== action && other.startsWith(action)),
    );
    expect(overlapping).toEqual([]);
  });

  it('are filtered by several values, prefixes and usernames', () => {
    const query = AuditEventListQuerySchema.parse({
      action: 'customer.,user.created',
      actor: 'Admin',
    });
    expect(query).toMatchObject({ action: ['customer.', 'user.created'], actor: ['admin'] });
    expect(AuditEventListQuerySchema.parse({})).toMatchObject({ action: [], actor: [] });
    const every = AuditEventListQuerySchema.parse({ action: AUDIT_ACTIONS.join(',') });
    expect(every.action).toHaveLength(AUDIT_ACTIONS.length);
    expect(AuditEventListQuerySchema.safeParse({ action: 'Not Valid' }).success).toBe(false);
  });
});
