/**
 * Calendar-day ranges (`YYYY-MM-DD`, inclusive at both ends as the user picks
 * them). Days are business days in Africa/Addis_Ababa; they are handled as
 * plain dates, never converted through a time zone.
 */

export interface DayRange {
  readonly from: string;
  readonly to: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day in `YYYY-MM-DD` form. */
export function isDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Reads a range from query parameters: both days valid and in order, or none. */
export function parseDayRange(from: string | null, to: string | null): DayRange | null {
  if (!from || !isDay(from)) return null;
  const end = to && isDay(to) ? to : from;
  return end >= from ? { from, to: end } : null;
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Local midnight of a day, as the calendar component expects. */
export function dayToDate(day: string): Date {
  const [year = 1970, month = 1, date = 1] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}

/** The day a calendar date (local midnight) stands for. */
export function dateToDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${String(date.getFullYear())}-${month}-${day}`;
}

function parts(day: string) {
  const date = new Date(`${day}T00:00:00Z`);
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(date);
  return {
    day: format({ day: 'numeric' }),
    month: format({ month: 'short' }),
    year: format({ year: 'numeric' }),
  };
}

/**
 * Short label in the app's date style: "5 Dec 2026", "1–5 Dec 2026",
 * "28 Nov – 5 Dec 2026", "28 Dec 2025 – 3 Jan 2026".
 */
export function formatDayRange(range: DayRange): string {
  const start = parts(range.from);
  const end = parts(range.to);
  if (range.from === range.to) return `${start.day} ${start.month} ${start.year}`;
  if (start.year === end.year && start.month === end.month) {
    return `${start.day}–${end.day} ${end.month} ${end.year}`;
  }
  if (start.year === end.year) {
    return `${start.day} ${start.month} – ${end.day} ${end.month} ${end.year}`;
  }
  return `${start.day} ${start.month} ${start.year} – ${end.day} ${end.month} ${end.year}`;
}
