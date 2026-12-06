'use client';

import {
  type DepartmentPermissions,
  type ModuleId,
  type PermissionCode,
  type PermissionDescriptor,
  type PermissionMatrix,
  PermissionMatrixSchema,
} from '@lcs/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { Notice, type NoticeMessage } from '../../../../components/records/notice';
import styles from '../../../../components/records/records.module.css';
import { apiRequest } from '../../../../lib/api/client';
import { ApiError } from '../../../../lib/api/errors';
import { describeApiError } from '../../../../lib/api/form-errors';
import { useHasPermission } from '../../../../lib/session/session-provider';
import matrixStyles from './user-roles.module.css';

const QUERY_KEY = ['/department-permissions'] as const;

const MODULE_LABELS: Readonly<Record<ModuleId, string>> = {
  identity: 'Users and administration',
  'master-data': 'Master data',
  orders: 'Orders',
  operations: 'Operations',
  waybills: 'Waybills',
  finance: 'Finance',
  reports: 'Reports',
};

/** Unsaved changes: department id → the complete set of codes being edited. */
type Drafts = Readonly<Record<string, ReadonlySet<PermissionCode>>>;

function groupByModule(permissions: readonly PermissionDescriptor[]) {
  const groups = new Map<ModuleId, PermissionDescriptor[]>();
  for (const permission of permissions) {
    const group = groups.get(permission.module) ?? [];
    group.push(permission);
    groups.set(permission.module, group);
  }
  return [...groups.entries()];
}

function sameSet(a: ReadonlySet<string>, b: readonly string[]) {
  return a.size === b.length && b.every((code) => a.has(code));
}

/**
 * Client "Setup > User Role": permissions are granted to departments (ADR
 * 0002) and every user inherits the grants of their department. Each
 * department column is saved on its own, carrying the version that was read.
 * The API refuses a change that would leave no active administrator able to
 * manage users and permissions.
 */
export function UserRolesScreen() {
  const canManage = useHasPermission('department-permissions.manage');
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Drafts>({});
  const [notice, setNotice] = useState<NoticeMessage | null>(null);

  const matrix = useQuery({
    queryKey: QUERY_KEY,
    queryFn: ({ signal }) =>
      apiRequest('/department-permissions', { schema: PermissionMatrixSchema, signal }),
  });

  const discard = (departmentId: string) => {
    setDrafts((current) => {
      const { [departmentId]: _removed, ...rest } = current;
      return rest;
    });
  };

  const save = useMutation({
    mutationFn: ({
      department,
      codes,
    }: {
      department: DepartmentPermissions;
      codes: ReadonlySet<PermissionCode>;
    }) =>
      apiRequest(`/departments/${department.id}/permissions`, {
        method: 'PUT',
        body: { version: department.version, permissionCodes: [...codes].sort() },
      }),
    onSuccess: (_result, { department }) => {
      discard(department.id);
      setNotice({ tone: 'success', text: `Permissions of ${department.name} saved.` });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (error, { department }) => {
      setNotice({ tone: 'error', text: `${department.name}: ${describeApiError(error)}` });
      if (
        error instanceof ApiError &&
        (error.code === 'VERSION_CONFLICT' || error.code === 'NOT_FOUND')
      ) {
        discard(department.id);
        void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      }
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

  const data: PermissionMatrix = matrix.data;
  const codesOf = (department: DepartmentPermissions): ReadonlySet<PermissionCode> =>
    drafts[department.id] ?? new Set(department.permissionCodes);

  const toggle = (department: DepartmentPermissions, code: PermissionCode, granted: boolean) => {
    const next = new Set(codesOf(department));
    if (granted) next.add(code);
    else next.delete(code);
    setNotice(null);
    setDrafts((current) => {
      if (sameSet(next, department.permissionCodes)) {
        const { [department.id]: _removed, ...rest } = current;
        return rest;
      }
      return { ...current, [department.id]: next };
    });
  };

  return (
    <div className={styles.workspace}>
      <section className={`panel ${styles.listPanel}`} aria-labelledby="user-roles-title">
        <div className={styles.formHeader}>
          <h2 id="user-roles-title" className={styles.formTitle}>
            Department permissions
          </h2>
          <span className={styles.formMeta}>
            {canManage
              ? 'Tick what each department may do, then save that department.'
              : 'Read only: you may view but not change permissions.'}
          </span>
        </div>
        <Notice message={notice} />
        <div className={styles.tableWrap}>
          <table className={`data-table ${matrixStyles.matrix}`}>
            <caption className="visually-hidden">Permissions granted to each department</caption>
            <thead>
              <tr>
                <th scope="col">Permission</th>
                {data.departments.map((department) => (
                  <th key={department.id} scope="col" className={matrixStyles.departmentHeader}>
                    {department.name}
                    {drafts[department.id] ? (
                      <span className={matrixStyles.unsaved}> (unsaved)</span>
                    ) : null}
                  </th>
                ))}
              </tr>
            </thead>
            {groupByModule(data.permissions).map(([module, permissions]) => {
              const enabled = permissions.every((permission) => permission.moduleEnabled);
              return (
                <tbody key={module}>
                  <tr className={matrixStyles.groupRow}>
                    <th scope="colgroup" colSpan={data.departments.length + 1}>
                      {MODULE_LABELS[module]}
                      {enabled ? null : (
                        <span className={matrixStyles.moduleOff}> (module switched off)</span>
                      )}
                    </th>
                  </tr>
                  {permissions.map((permission) => (
                    <tr key={permission.code}>
                      <th scope="row" className={matrixStyles.permissionCell}>
                        <span className={matrixStyles.permissionDescription}>
                          {permission.description}
                        </span>
                        <code className={matrixStyles.permissionCode}>{permission.code}</code>
                      </th>
                      {data.departments.map((department) => {
                        const granted = codesOf(department).has(permission.code);
                        return (
                          <td key={department.id} className={matrixStyles.checkCell}>
                            <input
                              type="checkbox"
                              checked={granted}
                              disabled={!canManage || save.isPending}
                              aria-label={`${department.name}: ${permission.description}`}
                              onChange={(event) => {
                                toggle(department, permission.code, event.target.checked);
                              }}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              );
            })}
            {canManage ? (
              <tfoot>
                <tr>
                  <th scope="row">Save</th>
                  {data.departments.map((department) => {
                    const draft = drafts[department.id];
                    return (
                      <td key={department.id} className={matrixStyles.checkCell}>
                        <div className={matrixStyles.footerActions}>
                          <button
                            type="button"
                            className={`button button-primary ${styles.buttonSmall}`}
                            disabled={!draft || save.isPending}
                            aria-label={`Save permissions of ${department.name}`}
                            onClick={() => {
                              if (draft) save.mutate({ department, codes: draft });
                            }}
                          >
                            Save
                          </button>
                          {draft ? (
                            <button
                              type="button"
                              className={`button ${styles.buttonQuiet} ${styles.buttonSmall}`}
                              disabled={save.isPending}
                              aria-label={`Discard changes to ${department.name}`}
                              onClick={() => {
                                discard(department.id);
                              }}
                            >
                              Discard
                            </button>
                          ) : null}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </section>
    </div>
  );
}
