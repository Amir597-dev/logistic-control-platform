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
  /** Extra text the panel's search finds, e.g. the code behind a name. */
  readonly keywords?: string;
}

/** What a filter is about; the panel shows the matching icon. */
export type FilterIcon =
  | 'action'
  | 'agent'
  | 'currency'
  | 'department'
  | 'expense'
  | 'id'
  | 'module'
  | 'operation'
  | 'party'
  | 'record'
  | 'shipment'
  | 'status'
  | 'transaction'
  | 'user';

interface FieldBase {
  /** Query parameter name. */
  readonly name: string;
  /** Section title in the panel and chip prefix, e.g. "Account status". */
  readonly label: string;
  /** Shorter chip prefix when it differs, e.g. "Account". */
  readonly chipLabel?: string;
  readonly icon: FilterIcon;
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
  /** Keeps values from a link that are not among the options, e.g. an action prefix. */
  readonly openEnded?: boolean;
}

/** At most one option (radio buttons); none selected means "any". */
export interface SelectField extends FieldBase {
  readonly kind: 'select';
  readonly options: readonly FilterOption[];
}

/** Free text. */
export interface TextField extends FieldBase {
  readonly kind: 'text';
  readonly placeholder?: string;
  readonly maxLength: number;
}

export type OptionField = ChoiceField | MultiField | SelectField;
export type FilterField = OptionField | TextField;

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
          splitList(raw).filter(
            (item) => field.openEnded === true || known.length === 0 || known.includes(item),
          ),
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

/** The chosen values under a filter's name in the panel, e.g. "Admin, Finance"; nothing for the default. */
export function filterSummary(field: FilterField, value: string): string | undefined {
  const text = value.trim();
  if (text === '' || !isActive(field, text)) return undefined;
  if (field.kind === 'text') return text;
  return (field.kind === 'multi' ? splitList(text) : [text])
    .map((item) => optionLabel(field.options, item))
    .join(', ');
}

/** How many options a long list shows before "Show all". */
export const OPTION_LIMIT = 8;

export function isLongList(options: readonly FilterOption[]): boolean {
  return options.length > OPTION_LIMIT;
}

/** The options to list: every match while searching, otherwise the first ones or all. */
export function visibleOptions(
  options: readonly FilterOption[],
  search: string,
  showAll: boolean,
): readonly FilterOption[] {
  const needle = search.trim().toLowerCase();
  if (needle !== '') {
    return options.filter((option) =>
      `${option.label}\n${option.keywords ?? ''}`.toLowerCase().includes(needle),
    );
  }
  return showAll ? options : options.slice(0, OPTION_LIMIT);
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

/** The record-status filter of master-data lists: active by default. */
export const RECORD_STATUS_FIELD: ChoiceField = {
  kind: 'choice',
  name: 'status',
  label: 'Record status',
  chipLabel: 'Status',
  icon: 'status',
  options: [
    { value: 'active', label: 'Active' },
    { value: 'archived', label: 'Archived' },
    { value: 'all', label: 'All' },
  ],
  defaultValue: 'active',
};
