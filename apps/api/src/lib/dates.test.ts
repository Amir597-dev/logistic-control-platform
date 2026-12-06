import { describe, expect, it } from 'vitest';

import { businessDayStart, businessToday, dateOnlyFromDb, dateOnlyToDb } from './dates.js';

const at = (iso: string) => ({ now: () => new Date(iso) });

describe('businessToday', () => {
  it('uses the Africa/Addis_Ababa calendar day (UTC+3)', () => {
    expect(businessToday(at('2026-12-03T20:59:59Z'))).toBe('2026-12-03');
    expect(businessToday(at('2026-12-03T21:00:00Z'))).toBe('2026-12-04');
  });
});

describe('DATE column conversion', () => {
  it('round-trips a calendar date without a time-zone shift', () => {
    const stored = dateOnlyToDb('2026-02-28');
    expect(stored.toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(dateOnlyFromDb(stored)).toBe('2026-02-28');
  });
});

describe('businessDayStart', () => {
  it('is midnight in Addis Ababa, 21:00 UTC the previous day', () => {
    expect(businessDayStart('2026-12-01').toISOString()).toBe('2026-11-30T21:00:00.000Z');
  });
});
