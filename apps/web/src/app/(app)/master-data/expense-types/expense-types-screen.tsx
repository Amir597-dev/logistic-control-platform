'use client';

import {
  CreateExpenseTypeRequestSchema,
  EXPENSE_TYPE_SORT_FIELDS,
  type ExpenseType,
  ExpenseTypeSchema,
} from '@lcs/contracts';
import type { z } from 'zod';

import { DocumentLinesIcon, FileIcon } from '../../../../components/icons';
import { ArchivedBadge, type Column } from '../../../../components/records/data-table';
import { TextField } from '../../../../components/records/fields';
import { RecordWorkspace } from '../../../../components/records/record-workspace';
import styles from '../../../../components/records/records.module.css';
import { formatDecimal, toInputDecimal } from '../../../../lib/format';
import { useHasPermission } from '../../../../lib/session/session-provider';

type FormIn = z.input<typeof CreateExpenseTypeRequestSchema>;
type FormOut = z.output<typeof CreateExpenseTypeRequestSchema>;

const COLUMNS: readonly Column<ExpenseType>[] = [
  { key: 'code', header: 'Code', sortField: 'code', sortAs: 'newest', render: (row) => row.code },
  { key: 'name', header: 'Name', sortField: 'name', primary: true, render: (row) => row.name },
  {
    key: 'default',
    header: 'Default value (USD)',
    numeric: true,
    render: (row) => formatDecimal(row.defaultValueUsd),
  },
  {
    key: 'kind',
    header: 'Type',
    render: (row) =>
      row.systemKey ? <span className="status status-processing">System</span> : 'Standard',
  },
  {
    key: 'status',
    header: 'Status',
    render: (row) => <ArchivedBadge archivedAt={row.archivedAt} />,
  },
];

/**
 * Client "New > Expense Type". Default values are in US dollars. The
 * four system types used by later business rules cannot be archived.
 */
export function ExpenseTypesScreen() {
  const canManage = useHasPermission('expense-types.manage');
  return (
    <RecordWorkspace<ExpenseType, FormIn, FormOut>
      path="/expense-types"
      noun="expense type"
      itemSchema={ExpenseTypeSchema}
      canManage={canManage}
      columns={COLUMNS}
      pluralNoun="expense types"
      card={(row) => ({
        leading: <FileIcon size={26} />,
        badge: <ArchivedBadge archivedAt={row.archivedAt} />,
        lines: [
          {
            label: 'Code and type',
            icon: <DocumentLinesIcon size={18} />,
            value: `${row.code} · ${row.systemKey ? 'System' : 'Standard'}`,
          },
          {
            label: 'Default value',
            value: row.defaultValueUsd
              ? `Default ${formatDecimal(row.defaultValueUsd)} USD`
              : 'No default value',
          },
        ],
      })}
      searchLabel="Search by code or name"
      sortFields={EXPENSE_TYPE_SORT_FIELDS}
      defaultSort={{ field: 'code', order: 'asc' }}
      formSchema={CreateExpenseTypeRequestSchema}
      fieldNames={['name', 'defaultValueUsd']}
      emptyValues={() => ({ name: '', defaultValueUsd: '' })}
      toFormValues={(row) => ({
        name: row.name,
        defaultValueUsd: toInputDecimal(row.defaultValueUsd),
      })}
      toCreateBody={(values) => values}
      toUpdateBody={(values) => values}
      describe={(row) => `${row.code} ${row.name}`}
      archiveBlockedReason={(row) =>
        row.systemKey
          ? 'This is a system expense type used by order and operation rules, so it cannot be archived.'
          : undefined
      }
      renderFields={(form, { disabled, selected }) => (
        <>
          {selected ? (
            <div className={styles.field}>
              <span className="form-label">Expense type code</span>
              <p>{selected.code}</p>
            </div>
          ) : null}
          <TextField
            form={form}
            name="name"
            label="Expense type name"
            required
            maxLength={100}
            disabled={disabled}
          />
          <TextField
            form={form}
            name="defaultValueUsd"
            label="Default value (USD)"
            inputMode="decimal"
            hint="Optional. Suggested amount in US dollars"
            disabled={disabled}
          />
        </>
      )}
    />
  );
}
