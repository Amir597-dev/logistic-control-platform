export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** Audit before/after summary: only fields whose values changed. */
export type FieldChanges = Readonly<
  Record<string, { readonly from: JsonValue; readonly to: JsonValue }>
>;

export const REDACTED = '[REDACTED]';

/**
 * Builds the before/after summary stored with an audit event (AUD 01).
 * Fields listed in `redact` are recorded as changed without their values,
 * which is used for secrets and sensitive values such as bank account numbers.
 */
export function diffFields<T extends Readonly<Record<string, unknown>>>(
  before: T,
  after: T,
  fields: readonly (keyof T & string)[],
  options: { readonly redact?: readonly (keyof T & string)[] } = {},
): FieldChanges {
  const redact = new Set<string>(options.redact ?? []);
  const changes: Record<string, { from: JsonValue; to: JsonValue }> = {};

  for (const field of fields) {
    const from = toJson(before[field]);
    const to = toJson(after[field]);
    if (JSON.stringify(from) === JSON.stringify(to)) continue;
    changes[field] = redact.has(field) ? { from: REDACTED, to: REDACTED } : { from, to };
  }
  return changes;
}

function toJson(value: unknown): JsonValue {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'object' && isDecimalLike(value)) return value.toFixed();
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

interface DecimalLike {
  toFixed(): string;
  isNaN(): boolean;
}

/**
 * Prisma Decimal values must be recorded exactly, as strings, never as floats.
 * `toFixed()` without arguments keeps every digit and, unlike `toString()`,
 * never switches to exponent notation (0.0000001 stays "0.0000001").
 */
function isDecimalLike(value: object): value is DecimalLike {
  return (
    'toFixed' in value &&
    'isNaN' in value &&
    typeof (value as { isNaN: unknown }).isNaN === 'function'
  );
}
