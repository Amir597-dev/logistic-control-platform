import type { Clock } from './clock.js';

/** Business time zone (spec section 6.1): dates are shown and interpreted here. */
export const BUSINESS_TIME_ZONE = 'Africa/Addis_Ababa';

const businessDateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Today's calendar date in Africa/Addis_Ababa as `YYYY-MM-DD`. */
export function businessToday(clock: Clock): string {
  return businessDateFormat.format(clock.now());
}

/**
 * PostgreSQL DATE columns travel through Prisma as a Date at UTC midnight.
 * These helpers convert between that and `YYYY-MM-DD` without any time-zone
 * shift.
 */
export function dateOnlyToDb(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function dateOnlyFromDb(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/**
 * Start of a business day as a UTC instant, for timestamp filters on whole
 * days (Africa/Addis_Ababa is UTC+3 all year, without daylight saving).
 */
export function businessDayStart(value: string): Date {
  return new Date(`${value}T00:00:00.000+03:00`);
}
