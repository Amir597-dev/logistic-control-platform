import type { PermissionCode } from '@lcs/contracts';
import { describe, expect, it } from 'vitest';

import { pageItems, rangeText } from '../components/records/pagination';
import { columnSortOptions } from '../components/records/sort-menu';
import {
  ADMIN_TABS,
  addActionFor,
  MASTER_DATA_TABS,
  tabForPath,
} from '../components/records/section-tab-model';
import { applyParamChanges } from '../components/records/url-state';
import { parseFormTarget } from '../components/records/use-inline-form';
import { DEFAULT_PAGE_SIZE, parseListState } from '../components/records/use-list-state';

const DEFAULTS = { sort: 'code', order: 'asc' as const, sortFields: ['code', 'companyName'] };

function params(query: string) {
  return new URLSearchParams(query);
}

describe('Sort button', () => {
  it('offers both directions of every sortable column, first the usual one', () => {
    const render = () => null;
    expect(
      columnSortOptions([
        { key: 'code', header: 'Code', sortField: 'code', sortAs: 'newest', render },
        { key: 'name', header: 'Name', sortField: 'name', render },
        { key: 'tin', header: 'TIN', render },
      ]),
    ).toEqual([
      { value: 'code:desc', field: 'Code', direction: 'newest' },
      { value: 'code:asc', field: 'Code', direction: 'oldest' },
      { value: 'name:asc', field: 'Name', direction: 'A–Z' },
      { value: 'name:desc', field: 'Name', direction: 'Z–A' },
    ]);
  });
});

describe('pagination', () => {
  it('lists every page when there are few', () => {
    expect(pageItems(1, 1)).toEqual([1]);
    expect(pageItems(3, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pageItems(7, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('keeps seven slots: first, last, neighbours of the current page and gaps', () => {
    expect(pageItems(1, 20)).toEqual([1, 2, 3, 4, 5, 'gap', 20]);
    expect(pageItems(4, 20)).toEqual([1, 2, 3, 4, 5, 'gap', 20]);
    expect(pageItems(10, 20)).toEqual([1, 'gap', 9, 10, 11, 'gap', 20]);
    expect(pageItems(17, 20)).toEqual([1, 'gap', 16, 17, 18, 19, 20]);
    expect(pageItems(20, 20)).toEqual([1, 'gap', 16, 17, 18, 19, 20]);
    expect(pageItems(5, 8)).toEqual([1, 'gap', 4, 5, 6, 7, 8]);
  });

  it('clamps a page beyond the end', () => {
    expect(pageItems(99, 20)).toEqual([1, 'gap', 16, 17, 18, 19, 20]);
  });

  it('describes the visible range', () => {
    expect(rangeText(1, 10, 48, 'customers')).toBe('Showing 1–10 of 48 customers');
    expect(rangeText(5, 10, 48, 'customers')).toBe('Showing 41–48 of 48 customers');
    expect(rangeText(1, 10, 0, 'customers')).toBe('No customers');
  });
});

describe('list state in the URL', () => {
  it('defaults to active records, page 1 and ten rows', () => {
    expect(parseListState(params(''), DEFAULTS)).toEqual({
      search: '',
      status: 'active',
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
      sort: 'code',
      order: 'asc',
    });
    expect(DEFAULT_PAGE_SIZE).toBe(10);
  });

  it('reads valid values and ignores anything else', () => {
    expect(
      parseListState(
        params('search=selam&status=all&page=3&size=50&sort=companyName&order=desc'),
        DEFAULTS,
      ),
    ).toEqual({
      search: 'selam',
      status: 'all',
      page: 3,
      pageSize: 50,
      sort: 'companyName',
      order: 'desc',
    });
    expect(
      parseListState(params('status=ACTIVE&page=-2&size=1000&sort=balance&order=up'), DEFAULTS),
    ).toMatchObject({ status: 'active', page: 1, pageSize: 10, sort: 'code', order: 'asc' });
    expect(parseListState(params('page=2.5&size=25'), DEFAULTS)).toMatchObject({
      page: 1,
      pageSize: 25,
    });
  });

  it('changes parameters without dropping the others (an open form stays open)', () => {
    expect(applyParamChanges('?form=new&search=a', { page: '2' })).toBe('form=new&search=a&page=2');
    expect(applyParamChanges('form=new&page=2', { page: null, search: '' })).toBe('form=new');
    expect(applyParamChanges('', { form: null })).toBe('');
  });
});

describe('open form in the URL', () => {
  it('accepts "new" or a record id, nothing else', () => {
    expect(parseFormTarget('new')).toEqual({ kind: 'new' });
    expect(parseFormTarget('3F2504E0-4F89-11D3-9A0C-0305E82C3301')).toEqual({
      kind: 'edit',
      id: '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
    });
    expect(parseFormTarget(null)).toBeNull();
    expect(parseFormTarget('edit')).toBeNull();
    expect(parseFormTarget('CUS-00001')).toBeNull();
    expect(parseFormTarget('<script>')).toBeNull();
  });
});

describe('section header action', () => {
  const access = (permissions: PermissionCode[]) => ({
    permissions,
    modules: ['identity', 'master-data'] as ('identity' | 'master-data')[],
  });

  it('finds the tab of a path', () => {
    expect(tabForPath(MASTER_DATA_TABS, '/master-data/customers')?.label).toBe('Customers');
    expect(tabForPath(ADMIN_TABS, '/admin/users/anything')?.label).toBe('Users');
    expect(tabForPath(ADMIN_TABS, '/admin')).toBeUndefined();
  });

  it('offers "New customer" only with customers.manage', () => {
    expect(
      addActionFor(MASTER_DATA_TABS, '/master-data/customers', access(['customers.view']))?.label,
    ).toBeUndefined();
    expect(
      addActionFor(
        MASTER_DATA_TABS,
        '/master-data/customers',
        access(['customers.view', 'customers.manage']),
      )?.label,
    ).toBe('New customer');
  });

  it('has no action on pages without one, or with the module switched off', () => {
    expect(addActionFor(ADMIN_TABS, '/admin/audit', access(['audit.view']))).toBeUndefined();
    expect(
      addActionFor(ADMIN_TABS, '/admin/company', access(['company.view', 'company.manage'])),
    ).toBeUndefined();
    expect(
      addActionFor(ADMIN_TABS, '/admin/exchange-rates', {
        permissions: ['exchange-rates.view', 'exchange-rates.manage'],
        modules: ['identity'],
      }),
    ).toBeUndefined();
    expect(
      addActionFor(
        ADMIN_TABS,
        '/admin/exchange-rates',
        access(['exchange-rates.view', 'exchange-rates.manage']),
      )?.label,
    ).toBe('Record rate');
    expect(
      addActionFor(ADMIN_TABS, '/admin/charge-rates', access(['charge-rates.view']))?.label,
    ).toBeUndefined();
    expect(
      addActionFor(
        ADMIN_TABS,
        '/admin/charge-rates',
        access(['charge-rates.view', 'charge-rates.manage']),
      )?.label,
    ).toBe('Record rate');
  });
});
