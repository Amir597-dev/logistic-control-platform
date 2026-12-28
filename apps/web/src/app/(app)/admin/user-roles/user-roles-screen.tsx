'use client';

import {
  type DepartmentPermissions,
  DepartmentPermissionsSchema,
  type ModuleId,
  type PermissionDescriptor,
  type PermissionMatrix,
  PermissionMatrixSchema,
} from '@lcs/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { z } from 'zod';

import { ChevronDownIcon } from '../../../../components/icons';
import {
  type FilterField,
  type FilterValues,
  splitList,
} from '../../../../components/records/filters/filter-model';
import { useFilters } from '../../../../components/records/filters/use-filters';
import { ListToolbar } from '../../../../components/records/list-toolbar';
import { Notice } from '../../../../components/records/notice';
import { clearErrorToasts, showToast } from '../../../../components/toast/toast-store';
import styles from '../../../../components/records/records.module.css';
import { RowActionsMenu } from '../../../../components/records/row-actions-menu';
import { useListState } from '../../../../components/records/use-list-state';
import { apiRequest } from '../../../../lib/api/client';
import { ApiError } from '../../../../lib/api/errors';
import { describeApiError } from '../../../../lib/api/form-errors';
import { useHasPermission } from '../../../../lib/session/session-provider';
import { type DepartmentChange, PermissionDialog } from './permission-dialog';
import roleStyles from './user-roles.module.css';

const QUERY_KEY = ['/department-permissions'] as const;
const UpdatedDepartmentsSchema = z.array(DepartmentPermissionsSchema);
const LIST_DEFAULTS = { sort: 'name', order: 'asc', sortFields: ['name'] } as const;

const MODULE_LABELS: Readonly<Record<ModuleId, string>> = {
  identity: 'Users and administration',
  'master-data': 'Master data',
  orders: 'Orders',
  operations: 'Operations',
  waybills: 'Waybills',
  finance: 'Finance',
  reports: 'Reports',
};

interface Group {
  readonly module: ModuleId;
  readonly enabled: boolean;
  readonly permissions: readonly PermissionDescriptor[];
}

function groupByModule(permissions: readonly PermissionDescriptor[]): Group[] {
  const groups = new Map<ModuleId, PermissionDescriptor[]>();
  for (const permission of permissions) {
    const group = groups.get(permission.module) ?? [];
    group.push(permission);
    groups.set(permission.module, group);
  }
  return [...groups.entries()].map(([module, list]) => ({
    module,
    enabled: list.every((permission) => permission.moduleEnabled),
    permissions: list,
  }));
}

function plural(count: number, word: string) {
  return `${String(count)} ${word}${count === 1 ? '' : 's'}`;
}

/**
 * Client "Setup > User Role": permissions are granted to departments (ADR
 * 0002) and every user inherits the grants of their department. The list
 * shows each permission with the departments that hold it, grouped by module
 * (groups start collapsed). "Edit permission" changes which departments hold
 * one permission; the API saves all of those changes together or none, and
 * refuses a change that would leave no active administrator (ADR 0012).
 */
export function UserRolesScreen() {
  const canManage = useHasPermission('department-permissions.manage');
  const queryClient = useQueryClient();
  const titleId = useId();
  const listState = useListState(LIST_DEFAULTS);
  const search = listState.state.search;
  const [editing, setEditing] = useState<PermissionDescriptor | null>(null);
  /** Groups the user opened or closed; the rest follow the default. */
  const [toggled, setToggled] = useState<Readonly<Partial<Record<ModuleId, boolean>>>>({});

  const matrix = useQuery({
    queryKey: QUERY_KEY,
    queryFn: ({ signal }) =>
      apiRequest('/department-permissions', { schema: PermissionMatrixSchema, signal }),
  });
  const data: PermissionMatrix | undefined = matrix.data;
  const departments = useMemo(() => data?.departments ?? [], [data]);

  const filterFields = useMemo<readonly FilterField[]>(
    () => [
      {
        kind: 'multi',
        name: 'module',
        label: 'Module',
        icon: 'module',
        options: (Object.keys(MODULE_LABELS) as ModuleId[]).map((module) => ({
          value: module,
          label: MODULE_LABELS[module],
        })),
      },
      {
        kind: 'multi',
        name: 'department',
        label: 'Department',
        icon: 'department',
        hint: 'Permissions held by any of the chosen departments',
        options: departments.map((department) => ({
          value: department.id,
          label: department.name,
        })),
      },
    ],
    [departments],
  );
  const filters = useFilters(filterFields);
  const filtering = search !== '' || filters.count > 0;

  const holders = (code: string): DepartmentPermissions[] =>
    departments.filter((department) =>
      (department.permissionCodes as readonly string[]).includes(code),
    );

  const needle = search.toLowerCase();
  /** The permissions for the search and the given filters: the applied ones, or the panel's draft. */
  const matching = (values: FilterValues): PermissionDescriptor[] => {
    const moduleFilter = splitList(values.module ?? '');
    const departmentFilter = splitList(values.department ?? '');
    return (data?.permissions ?? []).filter(
      (permission) =>
        (moduleFilter.length === 0 || moduleFilter.includes(permission.module)) &&
        (departmentFilter.length === 0 ||
          holders(permission.code).some((department) =>
            departmentFilter.includes(department.id),
          )) &&
        (needle === '' ||
          permission.label.toLowerCase().includes(needle) ||
          permission.description.toLowerCase().includes(needle) ||
          permission.code.includes(needle)),
    );
  };
  const visible = matching(filters.values);
  const groups = groupByModule(visible);

  const save = useMutation({
    mutationFn: ({
      permission,
      changes,
    }: {
      permission: PermissionDescriptor;
      changes: readonly DepartmentChange[];
    }) =>
      apiRequest(`/permissions/${permission.code}/departments`, {
        method: 'PUT',
        body: { changes },
        schema: UpdatedDepartmentsSchema,
      }),
    onSuccess: (_result, { permission }) => {
      setEditing(null);
      showToast({ tone: 'success', text: `${permission.label} saved.` });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (error, { permission }) => {
      if (
        error instanceof ApiError &&
        (error.code === 'VERSION_CONFLICT' || error.code === 'NOT_FOUND')
      ) {
        // Someone else changed a department meanwhile: show the current grants.
        setEditing(null);
        showToast({ tone: 'error', text: `${permission.label}: ${describeApiError(error)}` });
        void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
        return;
      }
      showToast({ tone: 'error', text: describeApiError(error) });
    },
  });

  if (matrix.isPending) return <p className="helper-text">Loading permissions…</p>;
  if (matrix.isError) {
    return (
      <Notice
        message={{
          tone: 'error',
          text: describeApiError(matrix.error, 'The permissions could not be loaded'),
        }}
      />
    );
  }

  const total = matrix.data.permissions.length;
  const columnCount = canManage ? 4 : 3;

  return (
    <div className={styles.workspace}>
      <section className={styles.listSection} aria-labelledby={titleId}>
        <h2 id={titleId} className="visually-hidden">
          Permissions
        </h2>
        <ListToolbar
          search={search}
          onSearch={listState.setSearch}
          searchLabel="Search permissions"
          filters={filters}
          filterApplyLabel={(draft) => `Show ${plural(matching(draft).length, 'permission')}`}
        />
        {canManage ? null : (
          <p className="helper-text">Read only: you may view but not change permissions.</p>
        )}
        <div className={`panel ${styles.tablePanel}`}>
          <div className={styles.tableWrap}>
            <table className={`data-table ${roleStyles.table}`}>
              <caption className="visually-hidden">
                Permissions, grouped by module, and the departments that hold them
              </caption>
              <thead>
                <tr>
                  <th scope="col" className={roleStyles.nameColumn}>
                    Name
                  </th>
                  <th scope="col" className={roleStyles.departmentsColumn}>
                    Departments
                  </th>
                  <th scope="col" className={roleStyles.descriptionColumn}>
                    Description
                  </th>
                  {canManage ? (
                    <th scope="col" className={styles.actionsCell}>
                      <span className="visually-hidden">Actions</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              {groups.length === 0 ? (
                <tbody>
                  <tr>
                    <td colSpan={columnCount} className={styles.empty}>
                      {search
                        ? `No permissions match “${search}”.`
                        : 'No permissions match the filters.'}
                    </td>
                  </tr>
                </tbody>
              ) : null}
              {groups.map((group) => {
                const open = toggled[group.module] ?? filtering;
                const bodyId = `${titleId}-${group.module}`;
                return (
                  <tbody key={group.module} id={bodyId}>
                    <tr className={roleStyles.groupRow}>
                      <th scope="colgroup" colSpan={columnCount}>
                        <button
                          type="button"
                          className={roleStyles.groupToggle}
                          aria-expanded={open}
                          onClick={() => {
                            setToggled((current) => ({ ...current, [group.module]: !open }));
                          }}
                        >
                          <ChevronDownIcon
                            size={18}
                            className={open ? roleStyles.chevronOpen : roleStyles.chevronClosed}
                          />
                          <span className={roleStyles.groupName}>
                            {MODULE_LABELS[group.module]}
                          </span>
                          <span className={roleStyles.groupCount}>
                            {plural(group.permissions.length, 'permission')}
                          </span>
                          {group.enabled ? null : (
                            <span className={roleStyles.moduleOff}>Module switched off</span>
                          )}
                        </button>
                      </th>
                    </tr>
                    {open
                      ? group.permissions.map((permission) => (
                          <PermissionRow
                            key={permission.code}
                            permission={permission}
                            holders={holders(permission.code)}
                            canManage={canManage}
                            onEdit={() => {
                              clearErrorToasts();
                              setEditing(permission);
                            }}
                          />
                        ))
                      : null}
                  </tbody>
                );
              })}
            </table>
          </div>
        </div>
        <div className={roleStyles.summary}>
          <span className={roleStyles.summaryLabel}>Permissions</span>
          <span className={roleStyles.summaryValue}>
            {filtering ? `${String(visible.length)} of ${String(total)}` : total}
          </span>
        </div>
      </section>

      {canManage ? (
        <PermissionDialog
          permission={editing}
          departments={departments}
          busy={save.isPending}
          onSave={(changes) => {
            if (!editing) return;
            clearErrorToasts();
            if (changes.length === 0) {
              setEditing(null);
              return;
            }
            save.mutate({ permission: editing, changes });
          }}
          onClose={() => {
            if (!save.isPending) setEditing(null);
          }}
        />
      ) : null}
    </div>
  );
}

function PermissionRow({
  permission,
  holders,
  canManage,
  onEdit,
}: {
  readonly permission: PermissionDescriptor;
  readonly holders: readonly DepartmentPermissions[];
  readonly canManage: boolean;
  readonly onEdit: () => void;
}) {
  return (
    <tr>
      <th scope="row" className={roleStyles.nameCell}>
        {canManage ? (
          <button type="button" className={styles.rowLink} onClick={onEdit}>
            {permission.label}
          </button>
        ) : (
          permission.label
        )}
        <span className={roleStyles.mobileDescription}>{permission.description}</span>
      </th>
      <td className={roleStyles.departmentsCell}>
        <HolderSummary holders={holders} />
      </td>
      <td className={roleStyles.descriptionCell}>
        <span className={roleStyles.description}>{permission.description}</span>
        <code className={roleStyles.code}>{permission.code}</code>
      </td>
      {canManage ? (
        <td className={styles.actionsCell}>
          <RowActionsMenu
            label={permission.label}
            actions={[{ label: 'Edit permission', onSelect: onEdit }]}
          />
        </td>
      ) : null}
    </tr>
  );
}

/** "Admin", "No departments", or "3 departments" with the names on hover and focus. */
function HolderSummary({ holders }: { readonly holders: readonly DepartmentPermissions[] }) {
  const tooltipId = useId();
  if (holders.length === 0) return <span className={roleStyles.none}>No departments</span>;
  if (holders.length === 1) return <>{holders[0]?.name}</>;
  return (
    <span className={roleStyles.tooltipHost} tabIndex={0} aria-describedby={tooltipId}>
      <span className={roleStyles.holderCount}>{plural(holders.length, 'department')}</span>
      <span id={tooltipId} role="tooltip" className={roleStyles.tooltip}>
        {holders.map((department) => department.name).join(', ')}
      </span>
    </span>
  );
}
