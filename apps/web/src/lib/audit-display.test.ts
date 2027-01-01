import { describe, expect, it } from 'vitest';

import {
  actionLabel,
  fieldLabel,
  recordTypeLabel,
  valueText,
} from '../app/(app)/admin/audit/audit-display';

describe('audit log wording', () => {
  it('names actions and record types, and keeps codes it does not know', () => {
    expect(actionLabel('order.created')).toBe('Order created');
    expect(actionLabel('old.action')).toBe('old.action');
    expect(actionLabel('constructor')).toBe('constructor');
    expect(recordTypeLabel('ledger-transaction')).toBe('Ledger transaction');
  });

  it('turns field names into words', () => {
    expect(fieldLabel('companyName')).toBe('Company name');
    expect(fieldLabel('chargesTotalUsd')).toBe('Charges total USD');
    expect(fieldLabel('sessionId')).toBe('Session ID');
    expect(fieldLabel('atdRtaOperation')).toBe('ATD/RTA Operation');
    expect(fieldLabel('unitsPerUsd')).toBe('Units per USD');
  });

  it('shows coded values by name, only in the fields that hold codes', () => {
    expect(valueText('status', 'PARTIALLY_SHIPPED')).toBe('Partially Shipped');
    expect(valueText('category', 'MULTIMODAL')).toBe('Multimodal');
    expect(valueText('chargeKind', 'FILE_COST')).toMatch(/^File cost$/i);
    expect(valueText('reason', 'wrong_password')).toBe('Wrong password');
    expect(valueText('added', ['orders.view', 'users.view'])).toBe('View orders, View users');
    expect(valueText('companyName', 'DISABLED')).toBe('DISABLED');
  });

  it('shows empty, hidden, yes/no, date and nested values in plain words', () => {
    expect(valueText('tin', null)).toBe('—');
    expect(valueText('added', [])).toBe('—');
    expect(valueText('salary', '[REDACTED]')).toBe('Hidden');
    expect(valueText('isPrimary', true)).toBe('Yes');
    expect(valueText('hiredDate', '2026-12-29')).toBe('29 Dec 2026');
    expect(valueText('archivedAt', '2026-12-29T00:38:00.000Z')).toBe('29 Dec 2026, 03:38');
    expect(valueText('superseded', [{ kind: 'FILE_COST', amountUsd: '30.0000' }])).toMatch(
      /^Kind: File cost, Amount USD: 30\.00$/i,
    );
  });
});
