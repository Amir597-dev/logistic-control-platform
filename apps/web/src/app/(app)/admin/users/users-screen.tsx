'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type Department,
  DepartmentSchema,
  ForceSignOutResultSchema,
  requiredText,
  TemporaryPasswordSchema,
  USER_SORT_FIELDS,
  type UserAccount,
  UserAccountSchema,
  UsernameSchema,
} from '@lcs/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  type FieldValues,
  type Path,
  type PathValue,
  useForm,
  type UseFormReturn,
} from 'react-hook-form';
import { z } from 'zod';

import { ClockIcon, CloseIcon, LayersIcon, UserIcon } from '../../../../components/icons';
import { ConfirmDialog } from '../../../../components/records/confirm-dialog';
import { type Column, DataTable } from '../../../../components/records/data-table';
import { TextField } from '../../../../components/records/fields';
import { countText, ListToolbar } from '../../../../components/records/list-toolbar';
import { Notice } from '../../../../components/records/notice';
import {
  clearErrorToasts,
  showInvalidFormToast,
  showToast,
} from '../../../../components/toast/toast-store';
import { LoadMore, Pagination } from '../../../../components/records/pagination';
import { DiscardDialog } from '../../../../components/records/record-workspace';
import styles from '../../../../components/records/records.module.css';
import type { RowAction } from '../../../../components/records/row-actions-menu';
import { useSectionAddHandler } from '../../../../components/records/section-frame';
import type { FilterField } from '../../../../components/records/filters/filter-model';
import { useFilters } from '../../../../components/records/filters/use-filters';
import { columnSortOptions, SortMenu } from '../../../../components/records/sort-menu';
import { useInlineForm } from '../../../../components/records/use-inline-form';
import { useIsMobile } from '../../../../components/records/use-is-mobile';
import { useListState } from '../../../../components/records/use-list-state';
import { useRecordList } from '../../../../components/records/use-record-list';
import { apiRequest } from '../../../../lib/api/client';
import { ApiError } from '../../../../lib/api/errors';
import { applyFieldErrors, describeApiError } from '../../../../lib/api/form-errors';
import { formatDateTime } from '../../../../lib/format';
import { generateTemporaryPassword } from '../../../../lib/password';
import { useHasPermission, useSession } from '../../../../lib/session/session-provider';
import { EmployeePicker, LINKABLE_EMPLOYEES_KEY } from './employee-picker';

const USERS_KEY = '/users';

const NewUserFormSchema = z.object({
  employeeId: z.string().min(1, 'Select an employee'),
  username: UsernameSchema,
  /** Empty: the API uses the employee's name. */
  displayName: z.string().trim().max(100, 'Use at most 100 characters'),
  temporaryPassword: TemporaryPasswordSchema,
});
type NewUserIn = z.input<typeof NewUserFormSchema>;
type NewUserOut = z.output<typeof NewUserFormSchema>;

const EditUserFormSchema = z.object({
  displayName: requiredText(100),
  /** Empty: keep the linked employee. */
  employeeId: z.string(),
});
type EditUserIn = z.input<typeof EditUserFormSchema>;
type EditUserOut = z.output<typeof EditUserFormSchema>;

const ResetFormSchema = z.object({ temporaryPassword: TemporaryPasswordSchema });
type ResetIn = z.input<typeof ResetFormSchema>;

function StatusBadge({ status }: { readonly status: UserAccount['status'] }) {
  return status === 'ACTIVE' ? (
    <span className="status status-completed">Active</span>
  ) : (
    <span className="status status-warning">Disabled</span>
  );
}

const COLUMNS: readonly Column<UserAccount>[] = [
  {
    key: 'username',
    header: 'Username',
    sortField: 'username',
    primary: true,
    render: (row) => row.username,
  },
  {
    key: 'displayName',
    header: 'Display name',
    sortField: 'displayName',
    render: (row) => row.displayName,
  },
  { key: 'department', header: 'Department', render: (row) => row.department.name },
  {
    key: 'employee',
    header: 'Employee',
    render: (row) =>
      row.employee ? (
        `${row.employee.code} ${row.employee.fullName}`
      ) : (
        <span className={styles.muted}>Not linked</span>
      ),
  },
  {
    key: 'status',
    header: 'Status',
    render: (row) => (
      <>
        <StatusBadge status={row.status} />
        {row.mustChangePassword ? (
          <span className={styles.muted}> · must change password</span>
        ) : null}
      </>
    ),
  },
  {
    key: 'lastLoginAt',
    header: 'Last sign-in',
    sortField: 'lastLoginAt',
    sortAs: 'newest',
    render: (row) =>
      row.lastLoginAt ? (
        formatDateTime(row.lastLoginAt)
      ) : (
        <span className={styles.muted}>Never</span>
      ),
  },
];

const SORT_OPTIONS = columnSortOptions(COLUMNS);

/**
 * Client "New > User": accounts are created for existing employees and take
 * the employee's department, which decides their permissions. Administrators
 * can disable and enable accounts, reset passwords and end sessions; the API
 * refuses these on one's own account and refuses any change that would leave
 * no active administrator.
 */
export function UsersScreen() {
  const canManage = useHasPermission('users.manage');
  const canFilterDepartment = useHasPermission('departments.view');
  const session = useSession();
  const queryClient = useQueryClient();
  const mobile = useIsMobile();
  const titleId = useId();
  const rowIdPrefix = useId();
  const listTitleId = useId();
  const list = useListState({ sort: 'username', order: 'asc', sortFields: USER_SORT_FIELDS });
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [confirmDisable, setConfirmDisable] = useState<UserAccount | null>(null);
  /** Bumped after a user is created so the New User form (and its employee search) starts empty. */
  const [newUserForm, setNewUserForm] = useState(0);
  /** Set by the open panel: whether its form has unsaved changes. */
  const dirtyRef = useRef(false);

  const inline = useInlineForm({ isDirty: () => dirtyRef.current, titleId, rowIdPrefix });
  const target = canManage ? inline.target : null;
  const editId = target?.kind === 'edit' ? target.id : null;

  const departments = useQuery({
    queryKey: ['/departments', 'all'],
    queryFn: ({ signal }) =>
      apiRequest('/departments?status=all', { schema: z.array(DepartmentSchema), signal }),
    enabled: canFilterDepartment,
    staleTime: 5 * 60_000,
  });

  const filterFields = useMemo<FilterField[]>(
    () => [
      {
        kind: 'multi',
        name: 'account',
        label: 'Account status',
        icon: 'user',
        chipLabel: 'Account',
        options: [
          { value: 'ACTIVE', label: 'Active' },
          { value: 'DISABLED', label: 'Disabled' },
        ],
      },
      ...(canFilterDepartment
        ? [
            {
              kind: 'multi' as const,
              name: 'department',
              label: 'Department',
              icon: 'department' as const,
              options: (departments.data ?? []).map((department: Department) => ({
                value: department.id,
                label: department.archivedAt ? `${department.name} (archived)` : department.name,
              })),
            },
          ]
        : []),
    ],
    [canFilterDepartment, departments.data],
  );
  const filters = useFilters(filterFields);

  const users = useRecordList({
    path: USERS_KEY,
    schema: UserAccountSchema,
    params: {
      search: list.state.search || undefined,
      status: filters.values.account || undefined,
      departmentId: filters.values.department || undefined,
      sort: list.state.sort,
      order: list.state.order,
    },
    page: list.state.page,
    pageSize: list.state.pageSize,
    loadMore: mobile,
  });

  const record = useQuery({
    queryKey: [USERS_KEY, 'item', editId],
    queryFn: ({ signal }) =>
      apiRequest(`${USERS_KEY}/${editId ?? ''}`, { schema: UserAccountSchema, signal }),
    enabled: editId !== null,
    placeholderData: users.items.find((user) => user.id === editId),
  });
  const selected = editId === null ? null : (record.data ?? null);

  const recordError = record.error;
  const { closeNow } = inline;
  useEffect(() => {
    if (recordError instanceof ApiError && recordError.code === 'NOT_FOUND') {
      showToast({ tone: 'error', text: 'This user account no longer exists.' });
      closeNow();
    }
  }, [recordError, closeNow]);

  useSectionAddHandler(() => {
    inline.open({ kind: 'new' });
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: [USERS_KEY] });
    void queryClient.invalidateQueries({ queryKey: [LINKABLE_EMPLOYEES_KEY] });
    void queryClient.invalidateQueries({ queryKey: ['/departments'] });
  };

  const openUser = (user: UserAccount) => {
    setHighlightId(user.id);
    inline.open({ kind: 'edit', id: user.id });
  };

  /** A change made in the open form: `close` after an update of the account details. */
  const onChanged = (user: UserAccount | null, message: string, close = false) => {
    refresh();
    if (user === null) {
      setNewUserForm((current) => current + 1);
      showToast({ tone: 'success', text: message });
      return;
    }
    queryClient.setQueryData([USERS_KEY, 'item', user.id], user);
    setHighlightId(user.id);
    showToast({ tone: 'success', text: message });
    if (close) {
      dirtyRef.current = false;
      inline.closeNow();
    }
  };

  const onFailure = (error: unknown) => {
    showToast({ tone: 'error', text: describeApiError(error) });
    if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') refresh();
  };

  // Disable and enable from the ⋯ menu (the form offers them too).
  const setStatus = useMutation({
    mutationFn: ({ user, status }: { user: UserAccount; status: UserAccount['status'] }) =>
      apiRequest(`${USERS_KEY}/${user.id}/status`, {
        method: 'POST',
        body: { version: user.version, status },
        schema: UserAccountSchema,
      }),
    onSuccess: (updated) => {
      setConfirmDisable(null);
      refresh();
      queryClient.setQueryData([USERS_KEY, 'item', updated.id], updated);
      setHighlightId(updated.id);
      showToast({
        tone: 'success',
        text:
          updated.status === 'ACTIVE'
            ? `User ${updated.username} enabled.`
            : `User ${updated.username} disabled and signed out everywhere.`,
      });
    },
    onError: (error) => {
      setConfirmDisable(null);
      onFailure(error);
    },
  });

  const rowActions = canManage
    ? (user: UserAccount): RowAction[] => {
        const actions: RowAction[] = [
          {
            label: 'Edit',
            onSelect: () => {
              openUser(user);
            },
          },
        ];
        if (user.id === session.user.id) return actions;
        if (user.status === 'ACTIVE') {
          actions.push({
            label: 'Disable',
            danger: true,
            onSelect: () => {
              setConfirmDisable(user);
            },
          });
        } else {
          actions.push({
            label: 'Enable',
            onSelect: () => {
              setStatus.mutate({ user, status: 'ACTIVE' });
            },
          });
        }
        return actions;
      }
    : undefined;

  const formTitle =
    target?.kind === 'new'
      ? 'New user'
      : selected
        ? `Edit user: ${selected.username}`
        : 'Loading user…';

  return (
    <div className={styles.workspace}>
      {target ? (
        <section className={`panel ${styles.formPanel}`} aria-labelledby={titleId}>
          <div className={styles.formHeader}>
            <h2 id={titleId} className={styles.formTitle} tabIndex={-1}>
              {formTitle}
            </h2>
            <button
              type="button"
              className={styles.closeButton}
              aria-label="Close the form"
              onClick={() => {
                inline.close();
              }}
            >
              <CloseIcon size={20} />
            </button>
          </div>
          {target.kind === 'new' ? (
            <NewUserPanel
              key={newUserForm}
              dirtyRef={dirtyRef}
              onChanged={onChanged}
              onFailure={onFailure}
              onCancel={inline.close}
            />
          ) : selected ? (
            <EditUserPanel
              // A new version (after any change) re-creates the forms with fresh values.
              key={`${selected.id}:${String(selected.version)}`}
              user={selected}
              dirtyRef={dirtyRef}
              onChanged={onChanged}
              onFailure={onFailure}
              onCancel={inline.close}
            />
          ) : null}
        </section>
      ) : null}

      <section className={styles.listSection} aria-labelledby={listTitleId}>
        <h2 id={listTitleId} className="visually-hidden">
          Users
        </h2>
        <ListToolbar
          count={countText(users.total, 'user')}
          search={list.state.search}
          onSearch={list.setSearch}
          searchLabel="Search by username or name"
          filters={filters}
          trailing={
            <div className={styles.toolbarTrailing}>
              <SortMenu
                label="Sort users"
                options={SORT_OPTIONS}
                sort={list.state.sort}
                order={list.state.order}
                onSort={list.setSort}
              />
            </div>
          }
        />
        {users.error ? (
          <Notice
            message={{
              tone: 'error',
              text: describeApiError(users.error, 'The list could not be loaded'),
            }}
          />
        ) : null}
        <div className={mobile ? undefined : `panel ${styles.tablePanel}`}>
          <DataTable
            caption="Users"
            columns={COLUMNS}
            rows={users.items}
            loading={users.fetching}
            emptyText={list.state.search ? `No users match “${list.state.search}”.` : 'No users.'}
            idPrefix={rowIdPrefix}
            selectedId={editId ?? highlightId}
            onSelect={canManage ? openUser : undefined}
            rowActions={rowActions}
            describeRow={(user) => user.username}
            sort={{ field: list.state.sort, order: list.state.order }}
            onSort={list.toggleSort}
            layout={mobile ? 'cards' : 'table'}
            card={(user) => ({
              leading: <UserIcon size={26} />,
              badge: <StatusBadge status={user.status} />,
              lines: [
                { label: 'Display name', value: user.displayName },
                {
                  label: 'Department',
                  icon: <LayersIcon size={18} />,
                  value: user.department.name,
                },
                {
                  label: 'Last sign-in',
                  icon: <ClockIcon size={18} />,
                  value: user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Never signed in',
                },
              ],
            })}
          />
          {!mobile && users.total ? (
            <Pagination
              page={users.page}
              pageSize={users.pageSize}
              total={users.total}
              noun="users"
              onPage={list.setPage}
              onPageSize={list.setPageSize}
            />
          ) : null}
        </div>
        {mobile && users.total !== null ? (
          <LoadMore
            shown={users.items.length}
            total={users.total}
            noun="users"
            hasMore={users.hasMore}
            loading={users.loadingMore}
            onLoadMore={users.fetchMore}
          />
        ) : null}
      </section>

      <ConfirmDialog
        open={confirmDisable !== null}
        title="Disable user?"
        message={`${confirmDisable?.username ?? ''} will be signed out and can no longer sign in until enabled again.`}
        confirmLabel="Disable"
        danger
        busy={setStatus.isPending}
        onCancel={() => {
          setConfirmDisable(null);
        }}
        onConfirm={() => {
          if (confirmDisable) setStatus.mutate({ user: confirmDisable, status: 'DISABLED' });
        }}
      />
      <DiscardDialog {...inline.discardDialog} />
    </div>
  );
}

interface PanelCallbacks {
  readonly onChanged: (user: UserAccount | null, message: string, close?: boolean) => void;
  readonly onFailure: (error: unknown) => void;
  readonly onCancel: () => void;
  /** The panel reports whether its form has unsaved changes. */
  readonly dirtyRef: { current: boolean };
}

/** Keeps the screen's unsaved-changes flag in step with a form. */
function useReportDirty(dirty: boolean, dirtyRef: { current: boolean }) {
  useEffect(() => {
    dirtyRef.current = dirty;
    return () => {
      dirtyRef.current = false;
    };
  }, [dirty, dirtyRef]);
}

function NewUserPanel({ onChanged, onFailure, onCancel, dirtyRef }: PanelCallbacks) {
  const form = useForm<NewUserIn, unknown, NewUserOut>({
    resolver: zodResolver(NewUserFormSchema),
    defaultValues: { employeeId: '', username: '', displayName: '', temporaryPassword: '' },
  });
  useReportDirty(form.formState.isDirty, dirtyRef);

  const create = useMutation({
    mutationFn: (values: NewUserOut) =>
      apiRequest(USERS_KEY, {
        method: 'POST',
        body: {
          employeeId: values.employeeId,
          username: values.username,
          temporaryPassword: values.temporaryPassword,
          ...(values.displayName ? { displayName: values.displayName } : {}),
        },
        schema: UserAccountSchema,
      }),
    onSuccess: (user) => {
      form.reset();
      onChanged(
        null,
        `User ${user.username} created in ${user.department.name}. Give them the temporary password; they must change it at the first sign-in.`,
      );
    },
    onError: (error) => {
      applyFieldErrors(error, form.setError, [
        'employeeId',
        'username',
        'displayName',
        'temporaryPassword',
      ]);
      onFailure(error);
    },
  });

  return (
    <>
      <p className={`${styles.formMeta} ${styles.formLead}`}>
        The account takes the employee&apos;s department and its permissions.
      </p>
      <form
        noValidate
        onSubmit={(event) => {
          clearErrorToasts();
          void form.handleSubmit((values) => {
            create.mutate(values);
          }, showInvalidFormToast)(event);
        }}
      >
        <div className={styles.formGrid}>
          <EmployeePicker
            form={form}
            label="Employee"
            placeholder="Select an employee"
            required
            disabled={create.isPending}
          />
          <TextField
            form={form}
            name="username"
            label="Username"
            required
            maxLength={64}
            hint="Letters, digits, dot, dash or underscore"
            disabled={create.isPending}
          />
          <TextField
            form={form}
            name="displayName"
            label="Display name"
            maxLength={100}
            hint="Optional. Defaults to the employee's name"
            disabled={create.isPending}
          />
          <TemporaryPasswordField form={form} disabled={create.isPending} />
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={`button ${styles.buttonQuiet}`}
            disabled={create.isPending}
            onClick={() => {
              form.reset();
            }}
          >
            Clear
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={create.isPending}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={create.isPending}
            aria-busy={create.isPending}
          >
            {create.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </>
  );
}

/** Temporary password input with a generator; shown in clear text so it can be handed over. */
function TemporaryPasswordField<T extends FieldValues & { temporaryPassword: string }>({
  form,
  disabled,
}: {
  readonly form: UseFormReturn<T, unknown, unknown>;
  readonly disabled: boolean;
}) {
  const name = 'temporaryPassword' as Path<T>;
  return (
    <div>
      <TextField
        form={form}
        name={name}
        label="Temporary password"
        required
        maxLength={128}
        hint="At least 12 characters. The user must change it at the first sign-in"
        disabled={disabled}
      />
      <button
        type="button"
        className={`button ${styles.buttonQuiet} ${styles.buttonSmall}`}
        style={{ marginTop: 'var(--space-2)' }}
        disabled={disabled}
        onClick={() => {
          form.setValue(name, generateTemporaryPassword() as PathValue<T, Path<T>>, {
            shouldValidate: true,
            shouldDirty: true,
          });
        }}
      >
        Generate password
      </button>
    </div>
  );
}

type PendingAction = 'disable' | 'sign-out' | null;

function EditUserPanel({
  user,
  onChanged,
  onFailure,
  onCancel,
  dirtyRef,
}: PanelCallbacks & { readonly user: UserAccount }) {
  const session = useSession();
  const self = session.user.id === user.id;
  const [pending, setPending] = useState<PendingAction>(null);

  const form = useForm<EditUserIn, unknown, EditUserOut>({
    resolver: zodResolver(EditUserFormSchema),
    defaultValues: { displayName: user.displayName, employeeId: '' },
  });
  const resetForm = useForm<ResetIn, unknown, ResetIn>({
    resolver: zodResolver(ResetFormSchema),
    defaultValues: { temporaryPassword: '' },
  });
  useReportDirty(form.formState.isDirty || resetForm.formState.isDirty, dirtyRef);

  const update = useMutation({
    mutationFn: (values: EditUserOut) =>
      apiRequest(`${USERS_KEY}/${user.id}`, {
        method: 'PATCH',
        body: {
          version: user.version,
          displayName: values.displayName,
          ...(values.employeeId ? { employeeId: values.employeeId } : {}),
        },
        schema: UserAccountSchema,
      }),
    onSuccess: (updated) => {
      onChanged(updated, `User ${updated.username} updated.`, true);
    },
    onError: (error) => {
      applyFieldErrors(error, form.setError, ['displayName', 'employeeId']);
      onFailure(error);
    },
  });

  const setStatus = useMutation({
    mutationFn: (status: UserAccount['status']) =>
      apiRequest(`${USERS_KEY}/${user.id}/status`, {
        method: 'POST',
        body: { version: user.version, status },
        schema: UserAccountSchema,
      }),
    onSuccess: (updated) => {
      setPending(null);
      onChanged(
        updated,
        updated.status === 'ACTIVE'
          ? `User ${updated.username} enabled.`
          : `User ${updated.username} disabled and signed out everywhere.`,
      );
    },
    onError: (error) => {
      setPending(null);
      onFailure(error);
    },
  });

  const resetPassword = useMutation({
    mutationFn: (values: ResetIn) =>
      apiRequest(`${USERS_KEY}/${user.id}/reset-password`, {
        method: 'POST',
        body: { version: user.version, temporaryPassword: values.temporaryPassword },
        schema: UserAccountSchema,
      }),
    onSuccess: (updated) => {
      onChanged(
        updated,
        `Password of ${updated.username} reset and their sessions ended. They must change it at the next sign-in.`,
      );
    },
    onError: (error) => {
      applyFieldErrors(error, resetForm.setError, ['temporaryPassword']);
      onFailure(error);
    },
  });

  const signOut = useMutation({
    mutationFn: () =>
      apiRequest(`${USERS_KEY}/${user.id}/sign-out`, {
        method: 'POST',
        body: {},
        schema: ForceSignOutResultSchema,
      }),
    onSuccess: ({ revokedSessions }) => {
      setPending(null);
      onChanged(
        user,
        revokedSessions === 0
          ? `${user.username} had no active sessions.`
          : `${revokedSessions} session(s) of ${user.username} ended.`,
      );
    },
    onError: (error) => {
      setPending(null);
      onFailure(error);
    },
  });

  const busy =
    update.isPending || setStatus.isPending || resetPassword.isPending || signOut.isPending;

  return (
    <>
      <p className={`${styles.formMeta} ${styles.formLead}`}>
        <StatusBadge status={user.status} /> {user.department.name}
        {user.employee ? ` · ${user.employee.code} ${user.employee.fullName}` : ''}
      </p>

      <form
        noValidate
        onSubmit={(event) => {
          clearErrorToasts();
          void form.handleSubmit((values) => {
            update.mutate(values);
          }, showInvalidFormToast)(event);
        }}
      >
        <div className={styles.formGrid}>
          <div className={styles.field}>
            <span className="form-label">Username</span>
            <p>{user.username}</p>
          </div>
          <TextField
            form={form}
            name="displayName"
            label="Display name"
            required
            maxLength={100}
            disabled={busy}
          />
          <EmployeePicker
            form={form}
            label={user.employee ? 'Move to another employee' : 'Link to employee'}
            placeholder={
              user.employee ? `Keep ${user.employee.code} ${user.employee.fullName}` : 'Not linked'
            }
            hint="The account takes the employee's department and its permissions"
            disabled={busy}
          />
        </div>
        <div className={styles.actions}>
          <div className={styles.actionsStart}>
            {!self && user.status === 'ACTIVE' ? (
              <button
                type="button"
                className={`button ${styles.buttonDanger}`}
                disabled={busy}
                onClick={() => {
                  setPending('disable');
                }}
              >
                Disable
              </button>
            ) : null}
            {user.status === 'DISABLED' ? (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                aria-busy={setStatus.isPending}
                onClick={() => {
                  setStatus.mutate('ACTIVE');
                }}
              >
                Enable
              </button>
            ) : null}
            {!self ? (
              <button
                type="button"
                className={`button ${styles.buttonQuiet}`}
                disabled={busy}
                onClick={() => {
                  setPending('sign-out');
                }}
              >
                Sign out everywhere
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={busy}
            aria-busy={update.isPending}
          >
            {update.isPending ? 'Saving…' : 'Update'}
          </button>
        </div>
        {self ? (
          <p className={styles.hint}>
            This is your own account: use &quot;Change password&quot; in your profile; you cannot
            disable it here.
          </p>
        ) : null}
      </form>

      {!self ? (
        <form
          noValidate
          style={{ marginTop: 'var(--space-6)' }}
          aria-labelledby="reset-password-title"
          onSubmit={(event) => {
            clearErrorToasts();
            void resetForm.handleSubmit((values) => {
              resetPassword.mutate(values);
            }, showInvalidFormToast)(event);
          }}
        >
          <h3 id="reset-password-title" className={styles.formTitle} style={{ fontSize: 16 }}>
            Reset password
          </h3>
          <p className={styles.hint}>
            Sets a temporary password, ends every session and unlocks the account.
          </p>
          <div className={styles.formGrid}>
            <TemporaryPasswordField form={resetForm} disabled={busy} />
          </div>
          <div className={styles.actions}>
            <button
              type="submit"
              className="button button-secondary"
              disabled={busy}
              aria-busy={resetPassword.isPending}
            >
              {resetPassword.isPending ? 'Resetting…' : 'Reset password'}
            </button>
          </div>
        </form>
      ) : null}

      <ConfirmDialog
        open={pending !== null}
        title={pending === 'disable' ? 'Disable user?' : 'Sign out everywhere?'}
        message={
          pending === 'disable'
            ? `${user.username} will be signed out and can no longer sign in until enabled again.`
            : `Every open session of ${user.username} ends now; they can sign in again.`
        }
        confirmLabel={pending === 'disable' ? 'Disable' : 'Sign out'}
        danger
        busy={setStatus.isPending || signOut.isPending}
        onCancel={() => {
          setPending(null);
        }}
        onConfirm={() => {
          if (pending === 'disable') setStatus.mutate('DISABLED');
          if (pending === 'sign-out') signOut.mutate();
        }}
      />
    </>
  );
}
