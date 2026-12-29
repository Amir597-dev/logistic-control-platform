'use client';

import type { MouseEvent, ReactNode } from 'react';

import styles from './records.module.css';
import { type RowAction, RowActionsMenu } from './row-actions-menu';
import type { SortOrder } from './use-list-state';

export interface Column<T> {
  readonly key: string;
  readonly header: string;
  readonly render: (row: T) => ReactNode;
  /** Set when the API can sort by this column (the value sent as `sort`). */
  readonly sortField?: string;
  /** How the Sort button names the directions: "newest" for dates and running codes. */
  readonly sortAs?: 'text' | 'newest';
  readonly numeric?: boolean;
  /**
   * The column that names the record. When rows are selectable its value is a
   * button, which is how keyboard users open a row. Defaults to the first column.
   */
  readonly primary?: boolean;
}

export interface CardLine {
  /** Read to screen readers before the value, e.g. "Telephone". */
  readonly label: string;
  readonly icon?: ReactNode;
  readonly value: ReactNode;
}

/** How a record looks as a card on phones. The title is the primary column. */
export interface CardContent {
  readonly lines: readonly CardLine[];
  readonly badge?: ReactNode;
  readonly leading?: ReactNode;
}

interface DataTableProps<T extends { readonly id: string }> {
  readonly caption: string;
  readonly columns: readonly Column<T>[];
  readonly rows: readonly T[];
  readonly loading: boolean;
  readonly emptyText: string;
  /** Prefix of the element ids of rows, so focus can return to a row after its form closes. */
  readonly idPrefix: string;
  readonly selectedId?: string | null;
  /** Makes rows selectable: a click on the row or its primary button. */
  readonly onSelect?: (row: T) => void;
  /** The row's ⋯ menu; rows without actions show none. */
  readonly rowActions?: (row: T) => readonly RowAction[];
  /** Short description of a row for the ⋯ button, e.g. "CUS-00001 Selam Trading". */
  readonly describeRow?: (row: T) => string;
  readonly sort?: { readonly field: string; readonly order: SortOrder };
  readonly onSort?: (field: string) => void;
  /** Cards instead of a table (phones). Needs `card`. */
  readonly layout?: 'table' | 'cards';
  readonly card?: (row: T) => CardContent;
}

/** Element id of a row's primary button. */
export function rowButtonId(idPrefix: string, rowId: string): string {
  return `${idPrefix}-${rowId}`;
}

const INTERACTIVE = 'a, button, input, select, textarea, summary, details, label, [role="menu"]';

/** A click on the row itself, not on a control inside it and not the end of a text selection. */
function isRowClick(event: MouseEvent<HTMLElement>): boolean {
  if ((event.target as Element).closest(INTERACTIVE)) return false;
  return (window.getSelection()?.toString() ?? '') === '';
}

/** The record's name: a button when rows can be opened, which is how keyboard users open one. */
function RowTitle({
  id,
  selected,
  onSelect,
  children,
}: {
  readonly id: string;
  readonly selected: boolean;
  readonly onSelect?: () => void;
  readonly children: ReactNode;
}) {
  if (!onSelect) return children;
  return (
    <button
      type="button"
      id={id}
      className={styles.rowLink}
      aria-current={selected ? 'true' : undefined}
      onClick={onSelect}
    >
      {children}
    </button>
  );
}

export type RecordCardsProps<T extends { readonly id: string }> = Pick<
  DataTableProps<T>,
  | 'caption'
  | 'rows'
  | 'loading'
  | 'emptyText'
  | 'idPrefix'
  | 'selectedId'
  | 'onSelect'
  | 'rowActions'
  | 'describeRow'
> & {
  readonly title: (row: T) => ReactNode;
  readonly card: (row: T) => CardContent;
};

/** One card per record: how every list looks on phones. */
export function RecordCards<T extends { readonly id: string }>(props: RecordCardsProps<T>) {
  const { rows, onSelect } = props;
  return (
    <div aria-busy={props.loading}>
      {rows.length === 0 ? (
        <p className={styles.empty}>{props.loading ? 'Loading…' : props.emptyText}</p>
      ) : (
        <ul className={styles.cards} aria-label={props.caption}>
          {rows.map((row) => {
            const content = props.card(row);
            const actions = props.rowActions?.(row) ?? [];
            const selected = props.selectedId === row.id;
            const select = onSelect
              ? () => {
                  onSelect(row);
                }
              : undefined;
            return (
              <li
                key={row.id}
                className={`${styles.card}${selected ? ` ${styles.cardSelected}` : ''}${select ? ` ${styles.clickableRow}` : ''}`}
                onClick={
                  select
                    ? (event) => {
                        if (isRowClick(event)) select();
                      }
                    : undefined
                }
              >
                {content.leading ? (
                  <span className={styles.cardLeading} aria-hidden="true">
                    {content.leading}
                  </span>
                ) : null}
                <div className={styles.cardBody}>
                  <div className={styles.cardTitle}>
                    <RowTitle
                      id={rowButtonId(props.idPrefix, row.id)}
                      selected={selected}
                      onSelect={select}
                    >
                      {props.title(row)}
                    </RowTitle>
                  </div>
                  <dl className={styles.cardLines}>
                    {content.lines.map((line) => (
                      <div key={line.label} className={styles.cardLine}>
                        <dt>
                          {line.icon ? <span aria-hidden="true">{line.icon}</span> : null}
                          <span className="visually-hidden">{line.label}</span>
                        </dt>
                        <dd>{line.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <div className={styles.cardSide}>
                  {content.badge}
                  <RowActionsMenu label={props.describeRow?.(row) ?? row.id} actions={actions} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Every empty value reads "—", so columns may return it as it is. */
function cellContent(content: ReactNode): ReactNode {
  return content === null || content === undefined || content === '' ? '—' : content;
}

/** Accessible list table (or cards on phones) with sortable headers and selectable rows. */
export function DataTable<T extends { readonly id: string }>(props: DataTableProps<T>) {
  const { columns, rows, onSelect, rowActions, sort, onSort } = props;
  const primary = columns.find((column) => column.primary) ?? columns[0];
  const describeRow = props.describeRow ?? ((row: T) => row.id);

  const primaryContent = (row: T) => (
    <RowTitle
      id={rowButtonId(props.idPrefix, row.id)}
      selected={props.selectedId === row.id}
      onSelect={
        onSelect
          ? () => {
              onSelect(row);
            }
          : undefined
      }
    >
      {primary?.render(row)}
    </RowTitle>
  );

  if (props.layout === 'cards' && props.card) {
    return (
      <RecordCards
        caption={props.caption}
        rows={rows}
        loading={props.loading}
        emptyText={props.emptyText}
        idPrefix={props.idPrefix}
        selectedId={props.selectedId}
        onSelect={onSelect}
        rowActions={rowActions}
        describeRow={props.describeRow}
        title={(row) => primary?.render(row)}
        card={props.card}
      />
    );
  }

  const columnCount = columns.length + (rowActions ? 1 : 0);
  return (
    <div className={styles.tableWrap}>
      <table className="data-table" aria-busy={props.loading}>
        <caption className="visually-hidden">{props.caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => {
              const sorted = sort && column.sortField === sort.field;
              const ariaSort = sorted
                ? sort.order === 'asc'
                  ? 'ascending'
                  : 'descending'
                : undefined;
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={ariaSort}
                  className={column.numeric ? styles.numeric : undefined}
                >
                  {column.sortField && onSort ? (
                    <button
                      type="button"
                      className={styles.sortButton}
                      onClick={() => {
                        if (column.sortField) onSort(column.sortField);
                      }}
                    >
                      {column.header}
                      {sorted ? (
                        <span className={styles.sortIndicator} aria-hidden="true">
                          {sort.order === 'asc' ? '▲' : '▼'}
                        </span>
                      ) : null}
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
            {rowActions ? (
              <th scope="col" className={styles.actionsCell}>
                Actions
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columnCount} className={styles.empty}>
                {props.loading ? 'Loading…' : props.emptyText}
              </td>
            </tr>
          ) : (
            rows.map((row) => {
              const selected = props.selectedId === row.id;
              return (
                <tr
                  key={row.id}
                  className={[selected ? 'is-selected' : '', onSelect ? styles.clickableRow : '']
                    .filter(Boolean)
                    .join(' ')}
                  onClick={
                    onSelect
                      ? (event) => {
                          if (isRowClick(event)) onSelect(row);
                        }
                      : undefined
                  }
                >
                  {columns.map((column) => (
                    <td key={column.key} className={column.numeric ? styles.numeric : undefined}>
                      {column === primary ? primaryContent(row) : cellContent(column.render(row))}
                    </td>
                  ))}
                  {rowActions ? (
                    <td className={styles.actionsCell}>
                      <RowActionsMenu label={describeRow(row)} actions={rowActions(row)} />
                    </td>
                  ) : null}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

export function ArchivedBadge({ archivedAt }: { readonly archivedAt: string | null }) {
  return archivedAt ? (
    <span className="status status-warning">Archived</span>
  ) : (
    <span className="status status-completed">Active</span>
  );
}
