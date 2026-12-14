import { BUSINESS_TIME_ZONE } from '../../lib/dates.js';
import { Prisma } from '../../lib/prisma.js';

/**
 * Display formatting for report PDFs and filter summaries, in the screens'
 * style: dates as "3 Dec 2026", money rounded half up to cents (spec 6.3).
 */

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const dateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: BUSINESS_TIME_ZONE,
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** `YYYY-MM-DD` as "3 Dec 2026". */
export function formatDay(value: string): string {
  return dateFormat.format(new Date(`${value}T00:00:00.000Z`));
}

/** "14 Dec 2026, 19:23" in Africa/Addis_Ababa (the report header names the time zone). */
export function formatInstant(value: Date): string {
  return dateTimeFormat.format(value);
}

function previousDay(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

/**
 * A period with an exclusive end as the user picked it: "1–12 Dec 2026",
 * "From 1 Dec 2026", "Until 12 Dec 2026", "All dates".
 */
export function formatPeriod(range: {
  readonly from?: string | null | undefined;
  readonly to?: string | null | undefined;
}): string {
  const from = range.from ?? undefined;
  const last = range.to ? previousDay(range.to) : undefined;
  if (from && last) {
    return from === last ? formatDay(from) : `${formatDay(from)} - ${formatDay(last)}`;
  }
  if (from) return `From ${formatDay(from)}`;
  if (last) return `Until ${formatDay(last)}`;
  return 'All dates';
}

/** "1,250.50" rounded half up to cents; negative values keep their sign. */
export function formatAmount(value: Prisma.Decimal | string): string {
  const rounded = new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const [whole = '0', fraction = '00'] = rounded.abs().toFixed(2).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${rounded.isNegative() && !rounded.isZero() ? '-' : ''}${grouped}.${fraction}`;
}

/** "USD 1,250.50" / "-USD 500.00". */
export function formatUsd(value: Prisma.Decimal | string): string {
  const text = formatAmount(value);
  return text.startsWith('-') ? `-USD ${text.slice(1)}` : `USD ${text}`;
}

/** "+USD 1,000.00" for a credit, "-USD 500.00" for a debit. */
export function formatSignedUsd(value: Prisma.Decimal | string): string {
  const text = formatAmount(value);
  if (text.startsWith('-')) return `-USD ${text.slice(1)}`;
  return text === '0.00' ? 'USD 0.00' : `+USD ${text}`;
}

/** "ETB 154,250.00". */
export function formatMoney(currency: string, value: string): string {
  return `${currency} ${formatAmount(value)}`;
}

/** "154.25" for ETB/DJF rates (units per USD), "1.00" for USD. */
export function formatRate(currency: string, unitsPerUsd: string): string {
  if (currency === 'USD') return '1.00';
  const [whole = '0', fraction = ''] = new Prisma.Decimal(unitsPerUsd).toFixed().split('.');
  const trimmed = fraction.replace(/0+$/, '').padEnd(2, '0');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${trimmed}`;
}

/** "1,000" / "12.5": a quantity without trailing zeros. */
export function formatQuantity(value: string): string {
  const [whole = '0', fraction = ''] = value.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return trimmed === '' ? grouped : `${grouped}.${trimmed}`;
}
