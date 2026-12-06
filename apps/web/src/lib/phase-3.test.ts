import { PASSWORD_POLICY, type PermissionCode } from '@lcs/contracts';
import { describe, expect, it, vi } from 'vitest';

import {
  ADMIN_TABS,
  canOpenTab,
  firstPermittedTab,
  MASTER_DATA_TABS,
  type SectionAccess,
} from '../components/records/section-tab-model';
import {
  createItemsFor,
  NAVIGATION_ITEMS,
  navigationState,
} from '../components/shell/navigation-items';
import { queryString } from './api/client';
import { ApiError } from './api/errors';
import { applyFieldErrors, describeApiError } from './api/form-errors';
import { businessToday, formatDate, formatDateTime, formatDecimal, toInputDecimal } from './format';
import { generateTemporaryPassword } from './password';

function access(
  permissions: PermissionCode[],
  modules: SectionAccess['modules'] = ['identity', 'master-data'],
) {
  return { permissions, modules };
}

describe('format', () => {
  it('formats decimal strings without floating point', () => {
    expect(formatDecimal('1250.5000')).toBe('1,250.50');
    expect(formatDecimal('1234567890123.1234')).toBe('1,234,567,890,123.1234');
    expect(formatDecimal('-1000')).toBe('-1,000.00');
    expect(formatDecimal('155.25', 0)).toBe('155.25');
    expect(formatDecimal('7', 0)).toBe('7');
    expect(formatDecimal(null)).toBe('');
  });

  it('prepares decimals for inputs without touching integer zeros', () => {
    expect(toInputDecimal('1500.5000')).toBe('1500.5');
    expect(toInputDecimal('1500.0000')).toBe('1500');
    expect(toInputDecimal('1000')).toBe('1000');
    expect(toInputDecimal('0.0000')).toBe('0');
    expect(toInputDecimal(undefined)).toBe('');
  });

  it('shows dates as calendar days and times in Addis Ababa', () => {
    expect(formatDate('2026-12-03')).toBe('3 Dec 2026');
    // 21:30 UTC is 00:30 the next day in Addis Ababa (UTC+3).
    expect(formatDateTime('2026-12-03T21:30:00.000Z')).toBe('4 Dec 2026, 00:30');
    expect(businessToday(new Date('2026-12-03T21:30:00.000Z'))).toBe('2026-12-04');
  });
});

describe('queryString', () => {
  it('drops undefined and empty values and encodes the rest', () => {
    expect(queryString({ search: 'a&b', status: undefined, page: 2, departmentId: '' })).toBe(
      '?search=a%26b&page=2',
    );
    expect(queryString({ search: undefined })).toBe('');
  });
});

describe('form errors', () => {
  it('marks only the fields the form has, renaming mapped API fields', () => {
    const setError = vi.fn();
    const error = new ApiError(422, 'VALIDATION_ERROR', 'Invalid', {
      'salary.amount': 'Too many decimals',
      fullName: 'Required',
      unknownField: 'Ignored',
    });
    const applied = applyFieldErrors(error, setError, ['fullName', 'salaryAmount'], {
      'salary.amount': 'salaryAmount',
    });
    expect(applied).toBe(true);
    expect(setError).toHaveBeenCalledTimes(2);
    expect(setError).toHaveBeenCalledWith('salaryAmount', {
      type: 'server',
      message: 'Too many decimals',
    });
    expect(setError).toHaveBeenCalledWith('fullName', { type: 'server', message: 'Required' });
  });

  it('ignores errors that are not API errors', () => {
    const setError = vi.fn();
    expect(applyFieldErrors(new Error('x'), setError, ['name'])).toBe(false);
    expect(setError).not.toHaveBeenCalled();
  });

  it('describes each error code for the notice', () => {
    expect(describeApiError(new ApiError(409, 'VERSION_CONFLICT', 'x'))).toMatch(/reloaded/);
    expect(describeApiError(new ApiError(409, 'CONFLICT', 'Name already exists'))).toBe(
      'Name already exists',
    );
    expect(
      describeApiError(new ApiError(422, 'VALIDATION_ERROR', 'Invalid', { name: 'Required' })),
    ).toBe('Check the highlighted fields.');
    expect(describeApiError(new ApiError(500, 'INTERNAL_ERROR', 'x', {}, 'req-9'))).toContain(
      'req-9',
    );
    expect(describeApiError(new Error('boom'), 'The list could not be loaded')).toBe(
      'The list could not be loaded. An unexpected error occurred.',
    );
  });
});

describe('section tabs', () => {
  it('opens tabs by permission and hides tabs of switched-off modules', () => {
    const customers = MASTER_DATA_TABS[0];
    if (!customers) throw new Error('missing tab');
    expect(canOpenTab(customers, access(['customers.view']))).toBe(true);
    expect(canOpenTab(customers, access(['agents.view']))).toBe(false);
    expect(canOpenTab(customers, access(['customers.view'], ['identity']))).toBe(false);
  });

  it('picks the first tab the user may open', () => {
    expect(firstPermittedTab(ADMIN_TABS, access(['users.view', 'audit.view']))?.href).toBe(
      '/admin/users',
    );
    // Company needs master-data: with the module off, the next permitted tab wins.
    expect(
      firstPermittedTab(ADMIN_TABS, access(['company.view', 'audit.view'], ['identity']))?.href,
    ).toBe('/admin/audit');
    expect(firstPermittedTab(MASTER_DATA_TABS, access(['users.view']))).toBeUndefined();
  });
});

describe('navigation', () => {
  const item = (label: string) => {
    const found = NAVIGATION_ITEMS.find((candidate) => candidate.label === label);
    if (!found) throw new Error(`missing ${label}`);
    return found;
  };

  it('links delivered sections only for users who can open them', () => {
    expect(navigationState(item('Dashboard'), access([]))).toBe('link');
    expect(navigationState(item('Orders'), access([]))).toBe('unavailable');
    expect(navigationState(item('Master data'), access(['agents.view']))).toBe('link');
    expect(navigationState(item('Master data'), access(['agents.view'], ['identity']))).toBe(
      'hidden',
    );
    expect(navigationState(item('Admin'), access(['customers.view']))).toBe('hidden');
    expect(navigationState(item('Admin'), access(['audit.view']))).toBe('link');
  });

  it('offers Create entries by manage permission and module', () => {
    const labels = (permissions: PermissionCode[], modules?: SectionAccess['modules']) =>
      createItemsFor(access(permissions, modules)).map((entry) => entry.label);
    expect(labels(['customers.view'])).toEqual([]);
    expect(labels(['customers.manage', 'users.manage'])).toEqual(['Customer', 'User']);
    expect(labels(['customers.manage', 'users.manage'], ['identity'])).toEqual(['User']);
  });
});

describe('generateTemporaryPassword', () => {
  it('meets the length policy and avoids look-alike characters', () => {
    const password = generateTemporaryPassword();
    expect(password.length).toBeGreaterThanOrEqual(PASSWORD_POLICY.minLength);
    expect(password).toMatch(/^[A-HJ-NP-Za-km-z2-9]+$/);
    expect(generateTemporaryPassword()).not.toBe(password);
  });

  it('rejects biased bytes instead of folding them', () => {
    // 57 characters: bytes from 228 upward would bias the result and are skipped.
    const bytes = [255, 228, 0, 1];
    const password = generateTemporaryPassword(2, (buffer) => {
      buffer.set(bytes.slice(0, buffer.length));
      return buffer;
    });
    expect(password).toBe('AB');
  });
});
