import { describe, expect, it } from 'vitest';

import {
  addDays,
  dateToDay,
  dayToDate,
  formatDayRange,
  isDay,
  parseDayRange,
} from '../components/records/filters/date-range';
import {
  clearedFilters,
  type FilterField,
  filterChips,
  filterParamChanges,
  filterSummary,
  hasSelection,
  isLongList,
  readFilters,
  RECORD_STATUS_FIELD,
  visibleOptions,
  withoutChip,
} from '../components/records/filters/filter-model';

const ADMIN = '11111111-1111-4111-8111-111111111111';
const FINANCE = '22222222-2222-4222-8222-222222222222';

const USER_FIELDS: readonly FilterField[] = [
  {
    kind: 'multi',
    name: 'account',
    label: 'Account status',
    chipLabel: 'Account',
    icon: 'user',
    options: [
      { value: 'ACTIVE', label: 'Active' },
      { value: 'DISABLED', label: 'Disabled' },
    ],
  },
  {
    kind: 'multi',
    name: 'department',
    label: 'Department',
    icon: 'department',
    options: [
      { value: ADMIN, label: 'Admin' },
      { value: FINANCE, label: 'Finance' },
    ],
  },
];

const AUDIT_FIELDS: readonly FilterField[] = [
  { kind: 'text', name: 'actor', label: 'Username', icon: 'user', maxLength: 64 },
  {
    kind: 'text',
    name: 'action',
    label: 'Action',
    icon: 'action',
    maxLength: 100,
  },
  {
    kind: 'select',
    name: 'entityType',
    label: 'Record type',
    icon: 'record',
    options: [{ value: 'customer', label: 'Customer' }],
  },
];

const query = (text: string) => new URLSearchParams(text);

describe('filters read from the URL', () => {
  it('falls back to the default status and ignores unknown choices', () => {
    expect(readFilters([RECORD_STATUS_FIELD], query(''))).toEqual({ status: 'active' });
    expect(readFilters([RECORD_STATUS_FIELD], query('status=archived'))).toEqual({
      status: 'archived',
    });
    expect(readFilters([RECORD_STATUS_FIELD], query('status=deleted'))).toEqual({
      status: 'active',
    });
  });

  it('keeps known multi-choice values once, in a comma-separated list', () => {
    expect(
      readFilters(USER_FIELDS, query(`account=DISABLED,LOCKED,DISABLED&department=${ADMIN}`)),
    ).toEqual({ account: 'DISABLED', department: ADMIN });
  });

  it('keeps unknown values of an open-ended filter', () => {
    const openEnded: FilterField = { ...USER_FIELDS[0]!, openEnded: true } as FilterField;
    expect(readFilters([openEnded], query('account=ACTIVE,user.'))).toEqual({
      account: 'ACTIVE,user.',
    });
  });

  it('keeps multi-choice values whose options have not loaded yet', () => {
    const loading: FilterField = { ...USER_FIELDS[1]!, options: [] } as FilterField;
    expect(readFilters([loading], query(`department=${ADMIN},${FINANCE}`))).toEqual({
      department: `${ADMIN},${FINANCE}`,
    });
  });
});

describe('chips, count and URL changes', () => {
  it('shows one chip per selected value; defaults are not shown', () => {
    const values = { account: 'ACTIVE,DISABLED', department: FINANCE };
    expect(filterChips(USER_FIELDS, values)).toEqual([
      { name: 'account', value: 'ACTIVE', text: 'Account: Active' },
      { name: 'account', value: 'DISABLED', text: 'Account: Disabled' },
      { name: 'department', value: FINANCE, text: 'Department: Finance' },
    ]);
    expect(filterChips([RECORD_STATUS_FIELD], { status: 'active' })).toEqual([]);
    expect(filterChips([RECORD_STATUS_FIELD], { status: 'all' })).toEqual([
      { name: 'status', value: 'all', text: 'Status: All' },
    ]);
  });

  it('removes only the value of the chosen chip', () => {
    const fields = [RECORD_STATUS_FIELD, ...USER_FIELDS];
    const values = { status: 'all', account: 'ACTIVE,DISABLED', department: FINANCE };
    const [status, active, disabled] = filterChips(fields, values);
    const withoutActive = withoutChip(fields, values, active!);
    expect(withoutActive).toEqual({ ...values, account: 'DISABLED' });
    expect(withoutChip(fields, withoutActive, disabled!)).toEqual({ ...values, account: '' });
    expect(withoutChip(fields, values, status!)).toEqual({ ...values, status: 'active' });
  });

  it('removes defaults and empty values from the URL', () => {
    expect(
      filterParamChanges([RECORD_STATUS_FIELD, ...AUDIT_FIELDS], {
        status: 'active',
        actor: '  admin ',
        action: '',
        entityType: 'customer',
      }),
    ).toEqual({ status: null, actor: 'admin', action: null, entityType: 'customer' });
    expect(clearedFilters([RECORD_STATUS_FIELD, ...USER_FIELDS])).toEqual({
      status: 'active',
      account: '',
      department: '',
    });
  });

  it('has something to clear only when a value differs from the default', () => {
    const fields = [RECORD_STATUS_FIELD, ...USER_FIELDS, ...AUDIT_FIELDS];
    const cleared = clearedFilters(fields);
    expect(hasSelection(fields, cleared)).toBe(false);
    expect(hasSelection(fields, { ...cleared, actor: '  ' })).toBe(false);
    expect(hasSelection(fields, { ...cleared, status: 'archived' })).toBe(true);
    expect(hasSelection(fields, { ...cleared, status: 'all' })).toBe(true);
    expect(hasSelection(fields, { ...cleared, account: 'ACTIVE' })).toBe(true);
    expect(hasSelection(fields, { ...cleared, actor: 'admin' })).toBe(true);
  });
});

describe('the filter panel', () => {
  it('sums up the chosen values of a filter, and nothing for its default', () => {
    const [account] = USER_FIELDS;
    const [actor, , recordType] = AUDIT_FIELDS;
    expect(filterSummary(account!, '')).toBeUndefined();
    expect(filterSummary(account!, 'ACTIVE,DISABLED')).toBe('Active, Disabled');
    expect(filterSummary(actor!, '  ')).toBeUndefined();
    expect(filterSummary(actor!, ' admin ')).toBe('admin');
    expect(filterSummary(recordType!, 'customer')).toBe('Customer');
    expect(filterSummary(RECORD_STATUS_FIELD, 'active')).toBeUndefined();
    expect(filterSummary(RECORD_STATUS_FIELD, 'all')).toBe('All');
  });

  it('shortens long option lists, but searches all of them', () => {
    const options = Array.from({ length: 11 }, (_, index) => ({
      value: String(index + 1),
      label: `Agent ${String(index + 1)}`,
    }));
    expect(isLongList(options)).toBe(true);
    expect(isLongList(options.slice(0, 8))).toBe(false);
    expect(visibleOptions(options, '', false)).toHaveLength(8);
    expect(visibleOptions(options, '  ', true)).toHaveLength(11);
    expect(visibleOptions(options, ' AGENT 11 ', false)).toEqual([options[10]]);
    expect(visibleOptions(options, 'nobody', true)).toEqual([]);
    const coded = [{ value: 'x', label: 'Customer created', keywords: 'customer.created' }];
    expect(visibleOptions(coded, 'customer.c', false)).toEqual(coded);
  });
});

describe('date ranges', () => {
  it('accepts real days only, in order', () => {
    expect(isDay('2026-12-05')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('5/12/2026')).toBe(false);
    expect(parseDayRange('2026-12-01', '2026-12-05')).toEqual({
      from: '2026-12-01',
      to: '2026-12-05',
    });
    expect(parseDayRange('2026-12-05', null)).toEqual({ from: '2026-12-05', to: '2026-12-05' });
    expect(parseDayRange('2026-12-05', '2026-12-01')).toBeNull();
    expect(parseDayRange(null, '2026-12-01')).toBeNull();
  });

  it('labels a range in the app date style', () => {
    expect(formatDayRange({ from: '2026-12-05', to: '2026-12-05' })).toBe('5 Dec 2026');
    expect(formatDayRange({ from: '2026-12-01', to: '2026-12-05' })).toBe('1–5 Dec 2026');
    expect(formatDayRange({ from: '2026-11-28', to: '2026-12-05' })).toBe('28 Nov – 5 Dec 2026');
    expect(formatDayRange({ from: '2025-12-28', to: '2026-01-03' })).toBe(
      '28 Dec 2025 – 3 Jan 2026',
    );
  });

  it('moves days and converts to and from calendar dates without time-zone drift', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(dateToDay(dayToDate('2026-12-05'))).toBe('2026-12-05');
    expect(dateToDay(dayToDate('2027-01-01'))).toBe('2027-01-01');
  });
});
