'use client';

import {
  CURRENCIES,
  CURRENCY_LABELS,
  CurrencySchema,
  DateOnlySchema,
  type Department,
  DepartmentSchema,
  type Employee,
  EMPLOYEE_SORT_FIELDS,
  EmployeeSchema,
  MONEY_PATTERN,
  optionalTelephone,
  requiredText,
} from '@lcs/contracts';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { z } from 'zod';

import { DocumentLinesIcon, LayersIcon, PhoneIcon, UserIcon } from '../../../../components/icons';
import { ArchivedBadge, type Column } from '../../../../components/records/data-table';
import { SelectField, TextField } from '../../../../components/records/fields';
import { RecordWorkspace } from '../../../../components/records/record-workspace';
import styles from '../../../../components/records/records.module.css';
import type { FilterField } from '../../../../components/records/filters/filter-model';
import { apiRequest } from '../../../../lib/api/client';
import { businessToday, formatDate, formatDecimal, toInputDecimal } from '../../../../lib/format';
import { useHasPermission } from '../../../../lib/session/session-provider';

/**
 * Form shape: the salary is two plain inputs (amount and currency); both empty
 * means "no salary recorded".
 */
const EmployeeFormSchema = z
  .object({
    fullName: requiredText(150),
    telephone: optionalTelephone(),
    hiredDate: DateOnlySchema,
    departmentId: z.string().min(1, 'Select a department'),
    salaryAmount: z.string().trim(),
    salaryCurrency: z.union([CurrencySchema, z.literal('')]),
  })
  .superRefine((values, context) => {
    if (values.salaryAmount !== '' && !MONEY_PATTERN.test(values.salaryAmount)) {
      context.addIssue({
        code: 'custom',
        path: ['salaryAmount'],
        message: 'Enter an amount with at most 2 decimal places, for example 25000.50',
      });
    }
    if (values.salaryAmount !== '' && values.salaryCurrency === '') {
      context.addIssue({
        code: 'custom',
        path: ['salaryCurrency'],
        message: 'Select the currency',
      });
    }
    if (values.salaryAmount === '' && values.salaryCurrency !== '') {
      context.addIssue({
        code: 'custom',
        path: ['salaryAmount'],
        message: 'Enter the amount or clear the currency',
      });
    }
  });

type FormIn = z.input<typeof EmployeeFormSchema>;
type FormOut = z.output<typeof EmployeeFormSchema>;

const FIELDS = [
  'fullName',
  'telephone',
  'hiredDate',
  'departmentId',
  'salaryAmount',
  'salaryCurrency',
] as const;

const DepartmentListSchema = z.array(DepartmentSchema);

const emptyValues = (): FormIn => ({
  fullName: '',
  telephone: '',
  hiredDate: businessToday(),
  departmentId: '',
  salaryAmount: '',
  salaryCurrency: '',
});

function toBody(values: FormOut, includeSalary: boolean) {
  return {
    fullName: values.fullName,
    telephone: values.telephone,
    hiredDate: values.hiredDate,
    departmentId: values.departmentId,
    ...(includeSalary
      ? {
          salary:
            values.salaryAmount === '' || values.salaryCurrency === ''
              ? null
              : { amount: values.salaryAmount, currency: values.salaryCurrency },
        }
      : {}),
  };
}

/** Client "New > Employee". Salary requires the employees.salary permission. */
export function EmployeesScreen() {
  const canManage = useHasPermission('employees.manage');
  const canSeeSalary = useHasPermission('employees.salary');
  const departments = useQuery({
    queryKey: ['/departments', 'active'],
    queryFn: ({ signal }) =>
      apiRequest('/departments?status=active', { schema: DepartmentListSchema, signal }),
    staleTime: 5 * 60_000,
  });
  const departmentOptions = useMemo(
    () =>
      (departments.data ?? []).map((department: Department) => ({
        value: department.id,
        label: department.name,
      })),
    [departments.data],
  );
  const filterFields = useMemo<FilterField[]>(
    () => [
      {
        kind: 'multi',
        name: 'department',
        label: 'Department',
        icon: 'department',
        options: departmentOptions,
      },
    ],
    [departmentOptions],
  );

  const columns: Column<Employee>[] = [
    { key: 'code', header: 'Code', sortField: 'code', sortAs: 'newest', render: (row) => row.code },
    {
      key: 'fullName',
      header: 'Full name',
      sortField: 'fullName',
      primary: true,
      render: (row) => row.fullName,
    },
    { key: 'department', header: 'Department', render: (row) => row.department.name },
    { key: 'telephone', header: 'Telephone', render: (row) => row.telephone },
    {
      key: 'hiredDate',
      header: 'Hired',
      sortField: 'hiredDate',
      sortAs: 'newest',
      render: (row) => formatDate(row.hiredDate),
    },
    ...(canSeeSalary
      ? [
          {
            key: 'salary',
            header: 'Salary',
            numeric: true,
            render: (row: Employee) =>
              row.salary ? `${formatDecimal(row.salary.amount)} ${row.salary.currency}` : '',
          },
        ]
      : []),
    {
      key: 'account',
      header: 'User account',
      render: (row) => (row.hasUserAccount ? 'Yes' : <span className={styles.muted}>No</span>),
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

  return (
    <RecordWorkspace<Employee, FormIn, FormOut>
      path="/employees"
      noun="employee"
      itemSchema={EmployeeSchema}
      canManage={canManage}
      columns={columns}
      card={(row) => ({
        leading: <UserIcon size={26} />,
        badge: <ArchivedBadge archivedAt={row.archivedAt} />,
        lines: [
          { label: 'Department', icon: <LayersIcon size={18} />, value: row.department.name },
          ...(row.telephone
            ? [{ label: 'Telephone', icon: <PhoneIcon size={18} />, value: row.telephone }]
            : []),
          { label: 'Code', icon: <DocumentLinesIcon size={18} />, value: row.code },
        ],
      })}
      searchLabel="Search by code, name or telephone"
      sortFields={EMPLOYEE_SORT_FIELDS}
      defaultSort={{ field: 'code', order: 'desc' }}
      filterFields={filterFields}
      filterQuery={(values) => ({ departmentId: values.department || undefined })}
      formSchema={EmployeeFormSchema}
      fieldNames={FIELDS}
      fieldMap={{
        'salary.amount': 'salaryAmount',
        'salary.currency': 'salaryCurrency',
        salary: 'salaryAmount',
      }}
      emptyValues={emptyValues}
      toFormValues={(row) => ({
        fullName: row.fullName,
        telephone: row.telephone ?? '',
        hiredDate: row.hiredDate,
        departmentId: row.department.id,
        salaryAmount: toInputDecimal(row.salary?.amount),
        salaryCurrency: row.salary?.currency ?? '',
      })}
      toCreateBody={(values) => toBody(values, canSeeSalary)}
      toUpdateBody={(values) => toBody(values, canSeeSalary)}
      describe={(row) => `${row.code} ${row.fullName}`}
      renderFields={(form, { disabled, selected }) => {
        // An archived department is not offered for new choices but stays visible on its employees.
        const options =
          selected && !departmentOptions.some((option) => option.value === selected.department.id)
            ? [
                ...departmentOptions,
                { value: selected.department.id, label: `${selected.department.name} (archived)` },
              ]
            : departmentOptions;
        return (
          <>
            {selected ? (
              <div className={styles.field}>
                <span className="form-label">Employee code</span>
                <p>{selected.code}</p>
              </div>
            ) : null}
            <TextField
              form={form}
              name="fullName"
              label="Full name"
              required
              maxLength={150}
              disabled={disabled}
            />
            <SelectField
              form={form}
              name="departmentId"
              label="Department"
              required
              options={options}
              placeholder={departments.isLoading ? 'Loading…' : 'Select a department'}
              hint={
                selected?.hasUserAccount
                  ? 'The linked user account moves with the employee'
                  : undefined
              }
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
            <TextField
              form={form}
              name="hiredDate"
              label="Hired date"
              type="date"
              required
              hint="Cannot be in the future"
              disabled={disabled}
            />
            {canSeeSalary ? (
              <>
                <TextField
                  form={form}
                  name="salaryAmount"
                  label="Salary"
                  inputMode="decimal"
                  hint="Leave empty when no salary is recorded"
                  disabled={disabled}
                />
                <SelectField
                  form={form}
                  name="salaryCurrency"
                  label="Salary currency"
                  options={CURRENCIES.map((currency) => ({
                    value: currency,
                    label: `${currency} (${CURRENCY_LABELS[currency]})`,
                  }))}
                  placeholder="Select"
                  disabled={disabled}
                />
              </>
            ) : null}
            {selected ? (
              <div className={styles.field}>
                <span className="form-label">Balance (USD)</span>
                <p>
                  {formatDecimal(selected.balanceUsd)}{' '}
                  <span className={styles.muted}>(calculated from posted transactions)</span>
                </p>
              </div>
            ) : null}
          </>
        );
      }}
    />
  );
}
