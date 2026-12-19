import { z } from 'zod';

/**
 * Reusable field rules shared by the API (authoritative validation) and the
 * web forms (early feedback). Text is normalised the same way on both sides
 * so that what the user sees is what the database stores.
 */

/** Trims and collapses internal runs of whitespace to one space. */
export function collapseWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** Normalisation used by case-insensitive uniqueness rules (customer company name, agent name). */
export function normalizeName(value: string): string {
  return collapseWhitespace(value).toLowerCase();
}

/** Required single-line text, normalised with {@link collapseWhitespace}. */
export function requiredText(max: number) {
  return z
    .string({ error: 'Required' })
    .transform(collapseWhitespace)
    .pipe(z.string().min(1, 'Required').max(max, `Use at most ${max} characters`));
}

/**
 * Optional text. `undefined` means "not supplied" (unchanged on update);
 * an empty string or null means "no value" and becomes null.
 */
export function optionalText(max: number, options: { readonly multiline?: boolean } = {}) {
  const normalise = options.multiline
    ? (value: string) => value.replace(/\r\n/g, '\n').trim()
    : collapseWhitespace;
  return z
    .union([z.string(), z.null()])
    .optional()
    .transform((value) => {
      if (value === undefined) return undefined;
      if (value === null) return null;
      const normalised = normalise(value);
      return normalised === '' ? null : normalised;
    })
    .pipe(z.string().max(max, `Use at most ${max} characters`).nullable().optional());
}

/** Telephone numbers: digits with optional leading +, spaces, dashes and brackets. */
export const TELEPHONE_PATTERN = /^\+?[0-9][0-9 ()-]{5,24}$/;

export function optionalTelephone() {
  return optionalText(25).refine(
    (value) => value === null || value === undefined || TELEPHONE_PATTERN.test(value),
    'Enter a telephone number using digits, spaces, dashes or a leading +',
  );
}

/** Calendar date without time, `YYYY-MM-DD` (stored as DATE). */
export const DateOnlySchema = z.iso.date('Enter a date as YYYY-MM-DD');

/**
 * Monetary amounts travel as decimal strings so no binary floating point is
 * ever involved (spec FIN 04). NUMERIC(19,2): up to 15 integer digits and
 * whole cents (ADR 0013), never negative here. Trailing zeros up to 4
 * decimals are accepted, so a value the API sent ("1250.5000") can be sent
 * back as is.
 */
export const MONEY_PATTERN = /^(0|[1-9]\d{0,14})(\.\d{1,2}0{0,2})?$/;

export const MoneySchema = z
  .string()
  .trim()
  .regex(MONEY_PATTERN, 'Enter an amount with at most 2 decimal places, for example 1250.50');

/**
 * Exchange rates: NUMERIC(19,8), strictly positive, up to 11 integer digits
 * and 8 decimals.
 */
export const RATE_PATTERN = /^(0|[1-9]\d{0,10})(\.\d{1,8})?$/;

export const RateSchema = z
  .string()
  .trim()
  .regex(RATE_PATTERN, 'Enter a rate with at most 8 decimal places, for example 155.25')
  .refine((value) => /[1-9]/.test(value), 'The rate must be greater than zero');

export const CURRENCIES = ['ETB', 'DJF', 'USD'] as const;
export type Currency = (typeof CURRENCIES)[number];
export const CurrencySchema = z.enum(CURRENCIES);

/** Display names (spec FIN 11: DJF is shown as Djiboutian Franc). */
export const CURRENCY_LABELS: Readonly<Record<Currency, string>> = {
  ETB: 'Ethiopian Birr',
  DJF: 'Djiboutian Franc',
  USD: 'US Dollar',
};

/** Optimistic concurrency token sent back with every update (spec ORD 09, 7.5). */
export const VersionSchema = z.number().int().min(1);

export const IdParamsSchema = z.strictObject({ id: z.uuid('Invalid identifier') });
export type IdParams = z.infer<typeof IdParamsSchema>;

/** Body of archive and restore actions: only the expected version. */
export const VersionedActionSchema = z.strictObject({ version: VersionSchema });
export type VersionedAction = z.infer<typeof VersionedActionSchema>;

/** `active` (default), `archived` or `all` records in master-data lists. */
export const RECORD_STATUS_FILTERS = ['active', 'archived', 'all'] as const;
export const RecordStatusFilterSchema = z.enum(RECORD_STATUS_FILTERS).default('active');
export type RecordStatusFilter = z.infer<typeof RecordStatusFilterSchema>;

export const SortOrderSchema = z.enum(['asc', 'desc']).default('asc');

/** Free-text list search, bounded so it cannot become an expensive query. */
export const SearchSchema = z
  .string()
  .trim()
  .max(100)
  .optional()
  .transform((value) => (value === undefined || value === '' ? undefined : value));

/**
 * A list filter that accepts several values as one comma-separated query
 * parameter, e.g. `status=ACTIVE,DISABLED`. Missing or empty means "no
 * restriction" (an empty array); duplicates are dropped. `all` may be given
 * for the same meaning, so older links keep working.
 */
export function commaSeparatedFilter<T extends string>(item: z.ZodType<T, string>, max: number) {
  return z
    .string()
    .max(max * 40)
    .optional()
    .transform((value) =>
      value === undefined || value.trim() === 'all'
        ? []
        : [
            ...new Set(
              value
                .split(',')
                .map((part) => part.trim())
                .filter((part) => part !== ''),
            ),
          ],
    )
    .pipe(z.array(item).max(max, `Select at most ${String(max)} values`));
}
