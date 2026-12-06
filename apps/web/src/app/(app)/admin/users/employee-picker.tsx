'use client';

import { type LinkableEmployee, LinkableEmployeeSchema } from '@lcs/contracts';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { z } from 'zod';

import { SelectField } from '../../../../components/records/fields';
import styles from '../../../../components/records/records.module.css';
import { apiRequest, queryString } from '../../../../lib/api/client';

const LinkableEmployeeListSchema = z.array(LinkableEmployeeSchema);
const SEARCH_DELAY_MS = 300;

export const LINKABLE_EMPLOYEES_KEY = '/users/linkable-employees';

function label(employee: LinkableEmployee) {
  return `${employee.code} ${employee.fullName} (${employee.department.name})`;
}

/**
 * Chooses an active employee without a user account. The API returns at
 * most 50 matches, so a search box narrows the choice; the employee already
 * chosen stays listed while the search changes.
 */
export function EmployeePicker<T extends FieldValues & { employeeId: string }>(props: {
  readonly form: UseFormReturn<T, unknown, unknown>;
  readonly label: string;
  readonly placeholder: string;
  readonly required?: boolean;
  readonly hint?: string;
  readonly disabled?: boolean;
}) {
  const { form } = props;
  const name = 'employeeId' as Path<T>;
  const searchId = useId();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const queryClient = useQueryClient();

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search.trim());
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [search]);

  const employees = useQuery({
    queryKey: [LINKABLE_EMPLOYEES_KEY, debounced],
    queryFn: ({ signal }) =>
      apiRequest(`${LINKABLE_EMPLOYEES_KEY}${queryString({ search: debounced || undefined })}`, {
        schema: LinkableEmployeeListSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
  });

  const results = employees.data ?? [];
  const chosenId = String(form.watch(name) ?? '');
  // The chosen employee may come from an earlier search: look in every cached result.
  const chosen = chosenId
    ? queryClient
        .getQueriesData<readonly LinkableEmployee[]>({ queryKey: [LINKABLE_EMPLOYEES_KEY] })
        .flatMap(([, data]) => data ?? [])
        .find((employee) => employee.id === chosenId)
    : undefined;
  const options = [
    ...(chosen && !results.some((employee) => employee.id === chosen.id) ? [chosen] : []),
    ...results,
  ].map((employee) => ({ value: employee.id, label: label(employee) }));

  return (
    <>
      <div className={styles.field}>
        <label className="form-label" htmlFor={searchId}>
          Find employee
        </label>
        <input
          id={searchId}
          type="search"
          className="form-control"
          placeholder="Code or name"
          maxLength={100}
          value={search}
          disabled={props.disabled}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
      </div>
      <SelectField
        form={form}
        name={name}
        label={props.label}
        required={props.required}
        options={options}
        placeholder={employees.isLoading ? 'Loading…' : props.placeholder}
        hint={
          results.length === 0 && !employees.isLoading
            ? 'No active employee without an account matches. Create the employee first.'
            : props.hint
        }
        disabled={props.disabled}
      />
    </>
  );
}
