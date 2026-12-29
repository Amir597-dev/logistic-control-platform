/**
 * Display formatting. Dates are shown in the business time zone
 * (Africa/Addis_Ababa); money and rates are decimal strings from the API and
 * are formatted without ever converting them to floating point.
 */
export const BUSINESS_TIME_ZONE = 'Africa/Addis_Ababa';

const dateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: BUSINESS_TIME_ZONE,
});

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `YYYY-MM-DD` calendar date, e.g. "3 Dec 2026". */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '';
  return dateFormat.format(new Date(`${value}T00:00:00Z`));
}

/** ISO timestamp in Addis Ababa time, e.g. "3 Dec 2026, 14:05". */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '';
  return dateTimeFormat.format(new Date(value));
}

/**
 * Groups the integer part with commas and trims trailing zeros beyond
 * `minDecimals`: "1250.5000" → "1,250.50".
 */
export function formatDecimal(value: string | null | undefined, minDecimals = 2): string {
  if (value === null || value === undefined || value === '') return '';
  const negative = value.startsWith('-');
  const [integer = '0', fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const trimmed = fraction.replace(/0+$/, '').padEnd(minDecimals, '0');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}${trimmed ? `.${trimmed}` : ''}`;
}

/**
 * "1 USD = 154.25 ETB": the one way rates are written, as they are entered.
 * US dollars need no conversion: "1.00".
 */
export function rateText(currency: string, unitsPerUsd: string): string {
  if (currency === 'USD') return '1.00';
  return `1 USD = ${formatDecimal(unitsPerUsd, 2)} ${currency}`;
}

/** Decimal for an input box: drops trailing fraction zeros, "1500.5000" → "1500.5". */
export function toInputDecimal(value: string | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (!value.includes('.')) return value;
  return value.replace(/0+$/, '').replace(/\.$/, '');
}

/** Today's date in Africa/Addis_Ababa as `YYYY-MM-DD` (default for date inputs). */
export function businessToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: BUSINESS_TIME_ZONE,
  }).format(now);
}
