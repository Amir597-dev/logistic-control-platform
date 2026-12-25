/**
 * List filters shown in the Filters panel and as chips under the toolbar.
 * Every filter is a query parameter of the page, so a filtered list can be
 * reloaded or shared. Values are plain strings; a multi-choice filter stores
 * its values comma-separated (`account=ACTIVE,DISABLED`), the same form the
 * API accepts.
 */

export interface FilterOption {
  readonly value: string;
  readonly label: string;
}

interface FieldBase {
  /** Query parameter name. */
  readonly name: string;
  /** Section title in the panel and chip prefix, e.g. "Account status". */
  readonly label: string;
  /** Shorter chip prefix when it differs, e.g. "Account". */
  readonly chipLabel?: string;
  readonly hint?: string;
}

/** One of several options (radio buttons). The default is not shown as a chip. */
export interface ChoiceField extends FieldBase {
  readonly kind: 'choice';
  readonly options: readonly FilterOption[];
  readonly defaultValue: string;
}

/** Any number of options (checkboxes); none selected means "all". */
export interface MultiField extends FieldBase {
  readonly kind: 'multi';
  readonly options: readonly FilterOption[];
  /** Label of the "no restriction" checkbox, e.g. "All departments". */
  readonly allLabel: string;
}

/** A drop-down with an "any" entry (empty value). */
export interface SelectField extends FieldBase {
  readonly kind: 'select';
  readonly options: readonly FilterOption[];
  readonly anyLabel: string;
}

/** Free text; `validate` returns an error message or undefined. */
export interface TextField extends FieldBase {
  readonly kind: 'text';
  readonly placeholder?: string;
  readonly maxLength: number;
  readonly validate?: (value: string) => string | undefined;
}

export type FilterField = ChoiceField | MultiField | SelectField | TextField;

/** Current value of every field, by parameter name. */
export type FilterValues = Readonly<Record<string, string>>;

export interface FilterChip {
  readonly name: string;
  /** The one value this chip stands for; a multi-choice filter has a chip per value. */
  readonly value: string;
  /** "Department: Finance". */
  readonly text: string;
}

export function splitList(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

export function joinList(values: readonly string[]): string {
  return [...new Set(values)].join(',');
}

/** The value a field has when nothing is chosen. */
export function emptyValue(field: FilterField): string {
  return field.kind === 'choice' ? field.defaultValue : '';
}

/** Reads every field from query parameters; unknown choices fall back to the default. */
export function readFilters(
  fields: readonly FilterField[],
  params: { get(name: string): string | null },
): FilterValues {
  const values: Record<string, string> = {};
  for (const field of fields) {
    const raw = (params.get(field.name) ?? '').trim();
    switch (field.kind) {
      case 'choice':
        values[field.name] = field.options.some((option) => option.value === raw)
          ? raw
          : field.defaultValue;
        break;
      case 'multi': {
        // Options that load later (departments) cannot be checked yet; keep the values meanwhile.
        const known = field.options.map((option) => option.value);
        values[field.name] = joinList(
          splitList(raw).filter((item) => known.length === 0 || known.includes(item)),
        );
        break;
      }
      case 'select':
      case 'text':
        values[field.name] = raw.slice(0, field.kind === 'text' ? field.maxLength : 200);
        break;
    }
  }
  return values;
}

/** Values with every field cleared (choices back to their default). */
export function clearedFilters(fields: readonly FilterField[]): FilterValues {
  return Object.fromEntries(fields.map((field) => [field.name, emptyValue(field)]));
}

function isActive(field: FilterField, value: string): boolean {
  return value !== emptyValue(field);
}

function optionLabel(options: readonly FilterOption[], value: string): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

/** One chip per selected value, e.g. "Department: Admin" and "Department: Finance". */
export function filterChips(
  fields: readonly FilterField[],
  values: FilterValues,
): readonly FilterChip[] {
  const chips: FilterChip[] = [];
  for (const field of fields) {
    const value = values[field.name] ?? emptyValue(field);
    if (!isActive(field, value)) continue;
    const label = field.chipLabel ?? field.label;
    for (const item of field.kind === 'multi' ? splitList(value) : [value]) {
      const shown = field.kind === 'text' ? item : optionLabel(field.options, item);
      chips.push({ name: field.name, value: item, text: `${label}: ${shown}` });
    }
  }
  return chips;
}

/** Values without the chip's own value; other values of the same filter stay. */
export function withoutChip(
  fields: readonly FilterField[],
  values: FilterValues,
  chip: FilterChip,
): FilterValues {
  const field = fields.find((item) => item.name === chip.name);
  if (!field) return values;
  const next =
    field.kind === 'multi'
      ? joinList(splitList(values[field.name] ?? '').filter((item) => item !== chip.value))
      : emptyValue(field);
  return { ...values, [field.name]: next };
}

/** Query-parameter changes for applying values; defaults and empty values are removed. */
export function filterParamChanges(
  fields: readonly FilterField[],
  values: FilterValues,
): Record<string, string | null> {
  const changes: Record<string, string | null> = {};
  for (const field of fields) {
    const value = (values[field.name] ?? '').trim();
    changes[field.name] = value === '' || value === emptyValue(field) ? null : value;
  }
  return changes;
}

/** Whether anything is chosen beyond the defaults, i.e. there is something to clear. */
export function hasSelection(fields: readonly FilterField[], values: FilterValues): boolean {
  return Object.values(filterParamChanges(fields, values)).some((value) => value !== null);
}

/** Validation errors of the text fields, by name. */
export function filterErrors(
  fields: readonly FilterField[],
  values: FilterValues,
): Readonly<Record<string, string>> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    if (field.kind !== 'text' || !field.validate) continue;
    const message = field.validate((values[field.name] ?? '').trim());
    if (message) errors[field.name] = message;
  }
  return errors;
}

/** The record-status filter of master-data lists: active by default. */
export const RECORD_STATUS_FIELD: ChoiceField = {
  kind: 'choice',
  name: 'status',
  label: 'Record status',
  chipLabel: 'Status',
  options: [
    { value: 'active', label: 'Active' },
    { value: 'archived', label: 'Archived' },
    { value: 'all', label: 'All' },
  ],
  defaultValue: 'active',
};
