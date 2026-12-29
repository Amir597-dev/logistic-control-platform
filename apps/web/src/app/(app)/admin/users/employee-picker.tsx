'use client';

import { type LinkableEmployee, LinkableEmployeeSchema } from '@lcs/contracts';
import { useQueryClient } from '@tanstack/react-query';
import type { FieldValues, Path, PathValue, UseFormReturn } from 'react-hook-form';

import { PartyCombobox } from '../../orders/party-combobox';

export const LINKABLE_EMPLOYEES_KEY = '/users/linkable-employees';

function label(employee: LinkableEmployee) {
  return `${employee.code} ${employee.fullName} (${employee.department.name})`;
}

/**
 * Chooses an active employee without a user account by typing a code or name
 * (the API returns at most 50 matches). `currentLabel` is the employee the
 * account already has, shown until another one is chosen.
 */
export function EmployeePicker<T extends FieldValues & { employeeId: string }>(props: {
  readonly form: UseFormReturn<T, unknown, unknown>;
  readonly chosen: LinkableEmployee | null;
  readonly onChoose: (employee: LinkableEmployee) => void;
  readonly currentLabel?: string;
  readonly required?: boolean;
  readonly hint?: string;
  readonly disabled?: boolean;
}) {
  const { form, chosen } = props;
  const name = 'employeeId' as Path<T>;
  const queryClient = useQueryClient();

  return (
    <PartyCombobox
      id="field-employeeId"
      label="Employee"
      placeholder="Search by code or name"
      path={LINKABLE_EMPLOYEES_KEY}
      schema={LinkableEmployeeSchema}
      toOption={(employee) => ({ id: employee.id, label: label(employee) })}
      emptyText="No active employee without an account matches"
      value={chosen?.id ?? ''}
      selectedLabel={chosen ? label(chosen) : (props.currentLabel ?? '')}
      onSelect={(option) => {
        const employee = queryClient
          .getQueriesData<readonly LinkableEmployee[]>({ queryKey: [LINKABLE_EMPLOYEES_KEY] })
          .flatMap(([, data]) => data ?? [])
          .find((item) => item.id === option.id);
        if (!employee) return;
        props.onChoose(employee);
        form.setValue(name, employee.id as PathValue<T, Path<T>>, {
          shouldDirty: true,
          shouldValidate: true,
        });
      }}
      required={props.required}
      error={form.getFieldState(name, form.formState).error?.message}
      hint={props.hint}
      disabled={props.disabled}
    />
  );
}
