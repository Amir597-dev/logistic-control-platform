'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { CreateDepartmentRequestSchema, type Department, DepartmentSchema } from '@lcs/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { CloseIcon, DocumentLinesIcon, LayersIcon, UserIcon } from '../../../../components/icons';
import { ConfirmDialog } from '../../../../components/records/confirm-dialog';
import { ArchivedBadge, type Column, DataTable } from '../../../../components/records/data-table';
import { TextField } from '../../../../components/records/fields';
import { RECORD_STATUS_FIELD } from '../../../../components/records/filters/filter-model';
import { useFilters } from '../../../../components/records/filters/use-filters';
import { ListHeading } from '../../../../components/records/list-heading';
import { ListToolbar } from '../../../../components/records/list-toolbar';
import { Notice, type NoticeMessage } from '../../../../components/records/notice';
import { DiscardDialog } from '../../../../components/records/record-workspace';
import styles from '../../../../components/records/records.module.css';
import type { RowAction } from '../../../../components/records/row-actions-menu';
import { useSectionAddHandler } from '../../../../components/records/section-frame';
import { useInlineForm } from '../../../../components/records/use-inline-form';
import { useIsMobile } from '../../../../components/records/use-is-mobile';
import { useListState } from '../../../../components/records/use-list-state';
import { apiRequest } from '../../../../lib/api/client';
import { ApiError } from '../../../../lib/api/errors';
import { applyFieldErrors, describeApiError } from '../../../../lib/api/form-errors';
import { useHasPermission } from '../../../../lib/session/session-provider';

const PATH = '/departments';
const STATUS_FIELDS = [RECORD_STATUS_FIELD];
const DepartmentListSchema = z.array(DepartmentSchema);
type FormIn = z.input<typeof CreateDepartmentRequestSchema>;
type FormOut = z.output<typeof CreateDepartmentRequestSchema>;

const COLUMNS: readonly Column<Department>[] = [
  { key: 'code', header: 'Code', render: (row) => row.code },
  {
    key: 'name',
    header: 'Name',
    primary: true,
    render: (row) =>
      row.isSeeded ? (
        <>
          {row.name} <span className="status status-processing">System</span>
        </>
      ) : (
        row.name
      ),
  },
  { key: 'users', header: 'Active users', numeric: true, render: (row) => row.activeUserCount },
  {
    key: 'employees',
    header: 'Active employees',
    numeric: true,
    render: (row) => row.activeEmployeeCount,
  },
  {
    key: 'status',
    header: 'Status',
    render: (row) => <ArchivedBadge archivedAt={row.archivedAt} />,
  },
];

type Notices = { readonly where: 'form' | 'list'; readonly message: NoticeMessage } | null;

/**
 * Client "New > Department". Admin, Operation and Finance are seeded and
 * cannot be archived; any department with active users or employees must be
 * emptied first (the API enforces both). The list is short, so it is not paged.
 */
export function DepartmentsScreen() {
  const canManage = useHasPermission('departments.manage');
  const queryClient = useQueryClient();
  const mobile = useIsMobile();
  const titleId = useId();
  const rowIdPrefix = useId();
  const listTitleId = useId();
  const listState = useListState({ sort: 'name', order: 'asc', sortFields: ['name'] });
  const filters = useFilters(STATUS_FIELDS);
  const { search, status } = listState.state;
  const [notice, setNotice] = useState<Notices>(null);
  const [pending, setPending] = useState<{
    department: Department;
    action: 'archive' | 'restore';
  } | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);

  const form = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(CreateDepartmentRequestSchema),
    defaultValues: { name: '' },
  });
  const dirty = form.formState.isDirty;
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const inline = useInlineForm({ isDirty: () => dirtyRef.current, titleId, rowIdPrefix });
  const target = canManage ? inline.target : null;
  const editId = target?.kind === 'edit' ? target.id : null;

  const list = useQuery({
    queryKey: [PATH, 'list', status],
    queryFn: ({ signal }) =>
      apiRequest(`${PATH}?status=${status}`, { schema: DepartmentListSchema, signal }),
    placeholderData: keepPreviousData,
  });

  const needle = search.toLowerCase();
  const rows = (list.data ?? []).filter(
    (row) =>
      needle === '' ||
      row.name.toLowerCase().includes(needle) ||
      row.code.toLowerCase().includes(needle),
  );

  const record = useQuery({
    queryKey: [PATH, 'item', editId],
    queryFn: ({ signal }) =>
      apiRequest(`${PATH}/${editId ?? ''}`, { schema: DepartmentSchema, signal }),
    enabled: editId !== null,
    placeholderData: list.data?.find((row) => row.id === editId),
  });
  const selected = editId === null ? null : (record.data ?? null);

  const formKey =
    target === null
      ? 'closed'
      : target.kind === 'new'
        ? 'new'
        : `${selected?.id ?? 'loading'}:${String(selected?.version ?? '')}`;
  const selectedRef = useRef(selected);
  useEffect(() => {
    selectedRef.current = selected;
  });
  const { reset } = form;
  useEffect(() => {
    if (formKey === 'new') reset({ name: '' });
    else if (selectedRef.current) reset({ name: selectedRef.current.name });
  }, [formKey, reset]);

  const recordError = record.error;
  const { closeNow } = inline;
  useEffect(() => {
    if (recordError instanceof ApiError && recordError.code === 'NOT_FOUND') {
      setNotice({
        where: 'list',
        message: { tone: 'error', text: 'This department no longer exists.' },
      });
      closeNow();
    }
  }, [recordError, closeNow]);

  useSectionAddHandler(() => {
    setNotice(null);
    inline.open({ kind: 'new' });
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: [PATH] });
    void queryClient.invalidateQueries({ queryKey: ['/department-permissions'] });
  };

  const openDepartment = (department: Department) => {
    setNotice(null);
    setHighlightId(department.id);
    inline.open({ kind: 'edit', id: department.id });
  };

  const onFailure = (error: unknown, where: 'form' | 'list') => {
    if (where === 'form') applyFieldErrors(error, form.setError, ['name']);
    setNotice({ where, message: { tone: 'error', text: describeApiError(error) } });
    if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') refresh();
  };

  const save = useMutation({
    mutationFn: (values: FormOut) =>
      selected
        ? apiRequest(`${PATH}/${selected.id}`, {
            method: 'PATCH',
            body: { version: selected.version, name: values.name },
            schema: DepartmentSchema,
          })
        : apiRequest(PATH, { method: 'POST', body: values, schema: DepartmentSchema }),
    onSuccess: (department) => {
      refresh();
      setHighlightId(department.id);
      if (selected) {
        queryClient.setQueryData([PATH, 'item', department.id], department);
        reset({ name: department.name });
        setNotice({
          where: 'list',
          message: { tone: 'success', text: `Department ${department.name} updated.` },
        });
        inline.closeNow();
      } else {
        reset({ name: '' });
        setNotice({
          where: 'form',
          message: {
            tone: 'success',
            text: `Department ${department.name} saved with code ${department.code}. You can add the next one.`,
          },
        });
      }
    },
    onError: (error) => {
      onFailure(error, 'form');
    },
  });

  const archiveOrRestore = useMutation({
    mutationFn: ({
      department,
      action,
    }: {
      department: Department;
      action: 'archive' | 'restore';
    }) =>
      apiRequest(`${PATH}/${department.id}/${action}`, {
        method: 'POST',
        body: { version: department.version },
        schema: DepartmentSchema,
      }),
    onSuccess: (department, { action }) => {
      setPending(null);
      refresh();
      queryClient.setQueryData([PATH, 'item', department.id], department);
      setHighlightId(department.id);
      setNotice({
        where: editId === department.id ? 'form' : 'list',
        message: {
          tone: 'success',
          text: `Department ${department.name} ${action === 'archive' ? 'archived' : 'restored'}.`,
        },
      });
    },
    onError: (error, { department }) => {
      setPending(null);
      onFailure(error, editId === department.id ? 'form' : 'list');
    },
  });

  const requestArchive = (department: Department, action: 'archive' | 'restore') => {
    const ask = () => {
      setNotice(null);
      setPending({ department, action });
    };
    if (editId === department.id) inline.guard(ask);
    else ask();
  };

  const rowActions = canManage
    ? (department: Department): RowAction[] => {
        const actions: RowAction[] = [
          {
            label: department.archivedAt ? 'View' : 'Edit',
            onSelect: () => {
              openDepartment(department);
            },
          },
        ];
        if (department.archivedAt) {
          actions.push({
            label: 'Restore',
            onSelect: () => {
              requestArchive(department, 'restore');
            },
          });
        } else if (!department.isSeeded) {
          actions.push({
            label: 'Archive',
            danger: true,
            onSelect: () => {
              requestArchive(department, 'archive');
            },
          });
        }
        return actions;
      }
    : undefined;

  const archived = selected !== null && selected.archivedAt !== null;
  const loadingRecord = editId !== null && selected === null;
  const busy = save.isPending || archiveOrRestore.isPending;
  const formDisabled = busy || archived || loadingRecord;

  return (
    <div className={styles.workspace}>
      {target ? (
        <section className={`panel ${styles.formPanel}`} aria-labelledby={titleId}>
          <div className={styles.formHeader}>
            <h2 id={titleId} className={styles.formTitle} tabIndex={-1}>
              {target.kind === 'new'
                ? 'New department'
                : selected
                  ? `${archived ? 'Archived' : 'Edit'} department: ${selected.name}`
                  : 'Loading department…'}
            </h2>
            {selected ? <span className={styles.formMeta}>Code {selected.code}</span> : null}
            <button
              type="button"
              className={styles.closeButton}
              aria-label="Close the form"
              disabled={busy}
              onClick={() => {
                setNotice(null);
                inline.close();
              }}
            >
              <CloseIcon size={20} />
            </button>
          </div>
          <form
            noValidate
            onSubmit={(event) => {
              setNotice(null);
              void form.handleSubmit((values) => {
                if (!loadingRecord) save.mutate(values);
              })(event);
            }}
          >
            <div className={styles.formGrid}>
              <TextField
                form={form}
                name="name"
                label="Department name"
                required
                maxLength={100}
                hint={
                  selected
                    ? 'The department code does not change'
                    : 'The code is derived from the name'
                }
                disabled={formDisabled}
              />
            </div>
            <div className={styles.actions}>
              <button
                type="submit"
                className="button button-primary"
                disabled={formDisabled}
                aria-busy={save.isPending}
              >
                {save.isPending ? 'Saving…' : selected ? 'Update' : 'Save'}
              </button>
              <button
                type="button"
                className={`button ${styles.buttonQuiet}`}
                disabled={busy}
                onClick={() => {
                  setNotice(null);
                  inline.close();
                }}
              >
                Cancel
              </button>
              {selected && !archived && !selected.isSeeded ? (
                <button
                  type="button"
                  className={`button ${styles.buttonDanger}`}
                  disabled={busy}
                  onClick={() => {
                    requestArchive(selected, 'archive');
                  }}
                >
                  Archive
                </button>
              ) : null}
              {selected && archived ? (
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => {
                    requestArchive(selected, 'restore');
                  }}
                >
                  Restore
                </button>
              ) : null}
            </div>
            {selected?.isSeeded ? (
              <p className={styles.hint}>
                Admin, Operation and Finance are system departments and cannot be archived.
              </p>
            ) : null}
          </form>
          <div className={styles.formNotice}>
            <Notice message={notice?.where === 'form' ? notice.message : null} />
          </div>
        </section>
      ) : null}

      <section className={styles.listSection} aria-labelledby={listTitleId}>
        <ListToolbar
          search={search}
          onSearch={listState.setSearch}
          searchLabel="Search by code or name"
          filters={filters}
          filterTitle="Filter departments"
        />
        <ListHeading id={listTitleId} title="Departments" total={list.data ? rows.length : null} />
        <Notice message={notice?.where === 'list' ? notice.message : null} />
        {list.isError ? (
          <Notice
            message={{
              tone: 'error',
              text: describeApiError(list.error, 'The list could not be loaded'),
            }}
          />
        ) : null}
        <div className={mobile ? undefined : `panel ${styles.tablePanel}`}>
          <DataTable
            caption="Departments"
            columns={COLUMNS}
            rows={rows}
            loading={list.isFetching}
            emptyText={search ? `No departments match “${search}”.` : 'No departments.'}
            idPrefix={rowIdPrefix}
            selectedId={editId ?? highlightId}
            onSelect={canManage ? openDepartment : undefined}
            rowActions={rowActions}
            describeRow={(row) => `${row.code} ${row.name}`}
            layout={mobile ? 'cards' : 'table'}
            card={(row) => ({
              leading: <LayersIcon size={26} />,
              badge: <ArchivedBadge archivedAt={row.archivedAt} />,
              lines: [
                {
                  label: 'Code',
                  icon: <DocumentLinesIcon size={18} />,
                  value: row.isSeeded ? `${row.code} · System` : row.code,
                },
                {
                  label: 'Active users and employees',
                  icon: <UserIcon size={18} />,
                  value: `${String(row.activeUserCount)} users · ${String(row.activeEmployeeCount)} employees`,
                },
              ],
            })}
          />
        </div>
      </section>

      <ConfirmDialog
        open={pending !== null}
        title={pending?.action === 'restore' ? 'Restore department?' : 'Archive department?'}
        message={
          pending?.action === 'restore'
            ? `${pending.department.name} will be available for employees again. Its permissions are kept.`
            : `${pending?.department.name ?? ''} will no longer be offered for employees. It must have no active users or employees.`
        }
        confirmLabel={pending?.action === 'restore' ? 'Restore' : 'Archive'}
        danger={pending?.action === 'archive'}
        busy={archiveOrRestore.isPending}
        onCancel={() => {
          setPending(null);
        }}
        onConfirm={() => {
          if (pending) archiveOrRestore.mutate(pending);
        }}
      />
      <DiscardDialog {...inline.discardDialog} />
    </div>
  );
}
