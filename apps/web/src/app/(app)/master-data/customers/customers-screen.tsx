'use client';

import {
  CreateCustomerRequestSchema,
  CUSTOMER_SORT_FIELDS,
  type Customer,
  CustomerSchema,
} from '@lcs/contracts';
import type { z } from 'zod';

import { BuildingIcon, DocumentLinesIcon, PhoneIcon, UserIcon } from '../../../../components/icons';
import { ArchivedBadge, type Column } from '../../../../components/records/data-table';
import { TextAreaField, TextField } from '../../../../components/records/fields';
import { RecordWorkspace } from '../../../../components/records/record-workspace';
import styles from '../../../../components/records/records.module.css';
import { businessToday, formatDate, formatDecimal } from '../../../../lib/format';
import { useHasPermission } from '../../../../lib/session/session-provider';

type FormIn = z.input<typeof CreateCustomerRequestSchema>;
type FormOut = z.output<typeof CreateCustomerRequestSchema>;

const FIELDS = [
  'customerName',
  'companyName',
  'telephone',
  'tin',
  'address',
  'registrationDate',
  'remarks',
] as const;

const COLUMNS: readonly Column<Customer>[] = [
  { key: 'code', header: 'Code', sortField: 'code', sortAs: 'newest', render: (row) => row.code },
  {
    key: 'companyName',
    header: 'Company',
    sortField: 'companyName',
    primary: true,
    render: (row) => row.companyName,
  },
  {
    key: 'customerName',
    header: 'Customer name',
    sortField: 'customerName',
    render: (row) => row.customerName,
  },
  { key: 'telephone', header: 'Telephone', render: (row) => row.telephone },
  { key: 'tin', header: 'TIN', render: (row) => row.tin },
  {
    key: 'registrationDate',
    header: 'Registered',
    sortField: 'registrationDate',
    sortAs: 'newest',
    render: (row) => formatDate(row.registrationDate),
  },
  {
    key: 'balance',
    header: 'Balance (USD)',
    numeric: true,
    render: (row) => formatDecimal(row.balanceUsd),
  },
  {
    key: 'status',
    header: 'Status',
    render: (row) => <ArchivedBadge archivedAt={row.archivedAt} />,
  },
];

const emptyValues = (): FormIn => ({
  customerName: '',
  companyName: '',
  telephone: '',
  tin: '',
  address: '',
  registrationDate: businessToday(),
  remarks: '',
});

/** Client "New > Customer" (spec MDM 02). */
export function CustomersScreen() {
  const canManage = useHasPermission('customers.manage');
  return (
    <RecordWorkspace<Customer, FormIn, FormOut>
      path="/customers"
      noun="customer"
      itemSchema={CustomerSchema}
      canManage={canManage}
      columns={COLUMNS}
      card={(row) => ({
        leading: <BuildingIcon size={26} />,
        badge: <ArchivedBadge archivedAt={row.archivedAt} />,
        lines: [
          { label: 'Customer name', icon: <UserIcon size={18} />, value: row.customerName },
          ...(row.telephone
            ? [{ label: 'Telephone', icon: <PhoneIcon size={18} />, value: row.telephone }]
            : []),
          {
            label: 'Code',
            icon: <DocumentLinesIcon size={18} />,
            value: row.code,
          },
        ],
      })}
      searchLabel="Search by code, name, company, telephone or TIN"
      sortFields={CUSTOMER_SORT_FIELDS}
      defaultSort={{ field: 'code', order: 'desc' }}
      formSchema={CreateCustomerRequestSchema}
      fieldNames={FIELDS}
      emptyValues={emptyValues}
      toFormValues={(row) => ({
        customerName: row.customerName,
        companyName: row.companyName,
        telephone: row.telephone ?? '',
        tin: row.tin ?? '',
        address: row.address ?? '',
        registrationDate: row.registrationDate,
        remarks: row.remarks ?? '',
      })}
      toCreateBody={(values) => values}
      toUpdateBody={(values) => values}
      describe={(row) => `${row.code} ${row.companyName}`}
      renderFields={(form, { disabled, selected }) => (
        <>
          {selected ? (
            <div className={styles.field}>
              <span className="form-label">Customer code</span>
              <p>{selected.code}</p>
            </div>
          ) : null}
          <TextField
            form={form}
            name="customerName"
            label="Customer name"
            required
            maxLength={150}
            disabled={disabled}
          />
          <TextField
            form={form}
            name="companyName"
            label="Company name"
            required
            maxLength={200}
            hint="Must be unique among active customers"
            disabled={disabled}
          />
          <TextField
            form={form}
            name="telephone"
            label="Telephone"
            type="tel"
            inputMode="tel"
            maxLength={25}
            disabled={disabled}
          />
          <TextField form={form} name="tin" label="TIN" maxLength={30} disabled={disabled} />
          <TextField
            form={form}
            name="registrationDate"
            label="Registration date"
            type="date"
            required
            hint="Cannot be in the future"
            disabled={disabled}
          />
          {selected ? (
            <div className={styles.field}>
              <span className="form-label">Balance (USD)</span>
              <p>
                {formatDecimal(selected.balanceUsd)}{' '}
                <span className={styles.muted}>(calculated from posted transactions)</span>
              </p>
            </div>
          ) : null}
          <TextAreaField
            form={form}
            name="address"
            label="Address"
            maxLength={300}
            wide
            disabled={disabled}
          />
          <TextAreaField
            form={form}
            name="remarks"
            label="Remarks"
            maxLength={1000}
            wide
            disabled={disabled}
          />
        </>
      )}
    />
  );
}
