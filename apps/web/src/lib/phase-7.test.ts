import { describe, expect, it } from 'vitest';

import {
  formatCents,
  formatMoney,
  formatSignedUsd,
  formatUsd,
  isNegative,
  isNegativeBalance,
  paidPercent,
  rateShort,
  rateText,
} from '../app/(app)/finance/finance-display';
import { FINANCE_TABS } from '../components/records/section-tab-model';
import {
  createItemsFor,
  NAVIGATION_ITEMS,
  navigationState,
} from '../components/shell/navigation-items';

describe('finance money display (spec 6.3: rounded for display)', () => {
  it('rounds half up to cents without floating point', () => {
    expect(formatCents('108913.5085')).toBe('108,913.51');
    expect(formatCents('83.3325')).toBe('83.33');
    expect(formatCents('-0.0040')).toBe('0.00');
    expect(formatCents('-328.0300')).toBe('-328.03');
  });

  it('formats USD, signed USD and original amounts as the templates do', () => {
    expect(formatUsd('13480')).toBe('USD 13,480.00');
    expect(formatUsd('-328.03')).toBe('-USD 328.03');
    expect(formatUsd(null)).toBe('—');
    expect(formatSignedUsd('1000.0000')).toBe('+USD 1,000.00');
    expect(formatSignedUsd('-500.0000')).toBe('-USD 500.00');
    expect(formatMoney('ETB', '154250.0000')).toBe('ETB 154,250.00');
    expect(isNegative('-0.0000')).toBe(false);
    // Balances are whole cents (ADR 0013): any amount below zero is negative.
    expect(isNegativeBalance('0.0000')).toBe(false);
    expect(isNegativeBalance('-0.0100')).toBe(true);
    expect(isNegativeBalance('-12.50')).toBe(true);
  });

  it('states rates as units per 1 USD', () => {
    expect(rateText('ETB', '154.25000000')).toBe('154.25 ETB = USD 1.00');
    expect(rateText('USD', '1.00000000')).toBe('USD 1.00 = USD 1.00');
    expect(rateShort('DJF', '177.00000000')).toBe('177.00 DJF = USD 1');
    expect(rateShort('USD', '1')).toBe('1.00');
  });

  it('caps the paid share at 100 %', () => {
    expect(paidPercent('8370', '3000')).toBe('35.8');
    expect(paidPercent('100', '150')).toBe('100.0');
    expect(paidPercent('0', '0')).toBe('0.0');
  });
});

describe('finance navigation', () => {
  const finance = NAVIGATION_ITEMS.find((item) => item.label === 'Finance');

  it('opens Finance for users with a finance permission while the module is on', () => {
    expect(finance?.tabs).toBe(FINANCE_TABS);
    if (!finance) return;
    expect(navigationState(finance, { permissions: ['finance.view'], modules: ['finance'] })).toBe(
      'link',
    );
    expect(navigationState(finance, { permissions: ['finance.view'], modules: [] })).toBe(
      'unavailable',
    );
    expect(navigationState(finance, { permissions: ['orders.view'], modules: ['finance'] })).toBe(
      'hidden',
    );
  });

  it('offers Deposit, Expense and Invoice in the Create menu by permission', () => {
    const labels = createItemsFor({
      permissions: ['finance.view', 'finance.post', 'invoices.view'],
      modules: ['finance'],
    }).map((item) => item.label);
    expect(labels).toEqual(expect.arrayContaining(['Deposit', 'Expense']));
    expect(labels).not.toContain('Invoice');
  });
});
