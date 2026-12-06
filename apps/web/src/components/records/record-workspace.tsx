'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { type FieldValues, type Path, useForm, type UseFormReturn } from 'react-hook-form';
import type { z } from 'zod';

import { apiRequest } from '../../lib/api/client';
import { ApiError } from '../../lib/api/errors';
import { applyFieldErrors, describeApiError } from '../../lib/api/form-errors';
import { CloseIcon } from '../icons';
import { ConfirmDialog } from './confirm-dialog';
import { type CardContent, type Column, DataTable } from './data-table';
import { type FilterField, type FilterValues, RECORD_STATUS_FIELD } from './filters/filter-model';
import { useFilters } from './filters/use-filters';
import { ListHeading } from './list-heading';
import { ListToolbar } from './list-toolbar';
import { Notice, type NoticeMessage } from './notice';
import { LoadMore, Pagination } from './pagination';
import styles from './records.module.css';
import type { RowAction } from './row-actions-menu';
import { useSectionAddHandler } from './section-frame';
import { useInlineForm } from './use-inline-form';
import { useIsMobile } from './use-is-mobile';
import { type SortOrder, useListState } from './use-list-state';
import { useRecordList } from './use-record-list';

export interface ArchivableRecord {
  readonly id: string;
  readonly version: number;
  readonly archivedAt: string | null;
}

export interface RecordWorkspaceProps<
  TRecord extends ArchivableRecord,
  TFormIn extends FieldValues,
  TFormOut,
> {
  /** API collection path, e.g. `/customers`. Also the TanStack Query key. */
  readonly path: string;
  /** Singular noun, e.g. "customer"; the plural adds an "s" unless given. */
  readonly noun: string;
  readonly pluralNoun?: string;
  readonly itemSchema: z.ZodType<TRecord>;
  readonly canManage: boolean;
  readonly columns: readonly Column<TRecord>[];
  /** Phone layout of a row. */
  readonly card: (record: TRecord) => CardContent;
  readonly searchLabel: string;
  readonly sortFields: readonly string[];
  readonly defaultSort: { readonly field: string; readonly order: SortOrder };
  /** Filters after "Record status" in the Filters panel (kept in the URL). */
  readonly filterFields?: readonly FilterField[];
  /** API query parameters for the applied extra filters. */
  readonly filterQuery?: (values: FilterValues) => Readonly<Record<string, string | undefined>>;
  readonly formSchema: z.ZodType<TFormOut, TFormIn>;
  readonly fieldNames: readonly Path<TFormIn>[];
  /** API field name → form field name, where they differ. */
  readonly fieldMap?: Readonly<Record<string, Path<TFormIn>>>;
  readonly emptyValues: () => TFormIn;
  readonly toFormValues: (record: TRecord) => TFormIn;
  readonly toCreateBody: (values: TFormOut) => object;
  /** The workspace adds the `version` that was read. */
  readonly toUpdateBody: (values: TFormOut, record: TRecord) => object;
  readonly renderFields: (
    form: UseFormReturn<TFormIn, unknown, TFormOut>,
    context: { readonly disabled: boolean; readonly selected: TRecord | null },
  ) => ReactNode;
  /** Short label of a record for messages, e.g. "CUS-00012 Selam Trading". */
  readonly describe: (record: TRecord) => string;
  /** A reason that archiving is not offered for this record (shown as a hint). */
  readonly archiveBlockedReason?: (record: TRecord) => string | undefined;
}

interface PendingArchive<TRecord> {
  readonly record: TRecord;
  readonly action: 'archive' | 'restore';
}

interface PlacedNotice {
  /** In the form, or above the list once the form has closed. */
  readonly where: 'form' | 'list';
  readonly message: NoticeMessage;
}

/**
 * The client's record screen ("New > Customer" and similar) in the approved
 * template layout: a searchable, sortable, paginated list (cards with "Load
 * more" on phones) with the entry form above it. The form opens from the
 * section's Add button, a row click or the row's ⋯ menu, and closes after an
 * update. Archived records open read-only until restored. Every write carries
 * the version that was read.
 */
export function RecordWorkspace<
  TRecord extends ArchivableRecord,
  TFormIn extends FieldValues,
  TFormOut,
>(props: RecordWorkspaceProps<TRecord, TFormIn, TFormOut>) {
  const { path, noun, itemSchema, canManage } = props;
  const plural = props.pluralNoun ?? `${noun}s`;
  const queryClient = useQueryClient();
  const mobile = useIsMobile();
  const titleId = useId();
  const rowIdPrefix = useId();
  const listTitleId = useId();
  const [notice, setNotice] = useState<PlacedNotice | null>(null);
  const [pending, setPending] = useState<PendingArchive<TRecord> | null>(null);
  /** The row last opened, kept highlighted after its form closes. */
  const [highlightId, setHighlightId] = useState<string | null>(null);

  const list = useListState({
    sort: props.defaultSort.field,
    order: props.defaultSort.order,
    sortFields: props.sortFields,
  });
  const { filterFields } = props;
  const fields = useMemo(() => [RECORD_STATUS_FIELD, ...(filterFields ?? [])], [filterFields]);
  const filters = useFilters(fields);

  const form = useForm<TFormIn, unknown, TFormOut>({
    resolver: zodResolver(props.formSchema),
    defaultValues: props.emptyValues() as never,
    mode: 'onSubmit',
    reValidateMode: 'onChange',
  });
  // Read during render so react-hook-form tracks it; used by the discard guard.
  const dirty = form.formState.isDirty;
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  const inline = useInlineForm({ isDirty: () => dirtyRef.current, titleId, rowIdPrefix });
  const target = canManage ? inline.target : null;
  const editId = target?.kind === 'edit' ? target.id : null;

  const records = useRecordList({
    path,
    schema: itemSchema,
    params: {
      search: list.state.search || undefined,
      status: list.state.status,
      sort: list.state.sort,
      order: list.state.order,
      ...props.filterQuery?.(filters.values),
    },
    page: list.state.page,
    pageSize: list.state.pageSize,
    loadMore: mobile,
  });

  // The open record, read fresh (with the list's copy shown meanwhile) so the version is current.
  const listCopy = records.items.find((item) => item.id === editId);
  const recordQuery = useQuery({
    queryKey: [path, 'item', editId],
    queryFn: ({ signal }) => apiRequest(`${path}/${editId ?? ''}`, { schema: itemSchema, signal }),
    enabled: editId !== null,
  });
  const selected = editId === null ? null : (recordQuery.data ?? listCopy ?? null);

  // Load the form whenever another record (or a newer version of it) is opened.
  const formKey =
    target === null
      ? 'closed'
      : target.kind === 'new'
        ? 'new'
        : `${selected?.id ?? 'loading'}:${String(selected?.version ?? '')}`;
  const latest = useRef({ props, selected });
  useEffect(() => {
    latest.current = { props, selected };
  });
  const { reset } = form;
  useEffect(() => {
    const current = latest.current;
    if (formKey === 'new') reset(current.props.emptyValues());
    else if (current.selected) reset(current.props.toFormValues(current.selected));
  }, [formKey, reset]);

  // An open record that no longer exists closes the form.
  const recordError = recordQuery.error;
  const { closeNow } = inline;
  useEffect(() => {
    if (recordError instanceof ApiError && recordError.code === 'NOT_FOUND') {
      setNotice({
        where: 'list',
        message: { tone: 'error', text: `This ${noun} no longer exists.` },
      });
      closeNow();
    }
  }, [recordError, noun, closeNow]);

  useSectionAddHandler(() => {
    setNotice(null);
    inline.open({ kind: 'new' });
  });

  const openRecord = (record: TRecord) => {
    setNotice(null);
    setHighlightId(record.id);
    inline.open({ kind: 'edit', id: record.id });
  };

  const showRecord = (record: TRecord) => {
    queryClient.setQueryData([path, 'item', record.id], record);
  };

  const onFailure = (error: unknown, record: TRecord | null, where: PlacedNotice['where']) => {
    if (where === 'form') applyFieldErrors(error, form.setError, props.fieldNames, props.fieldMap);
    setNotice({ where, message: { tone: 'error', text: describeApiError(error) } });
    if (error instanceof ApiError && error.code === 'VERSION_CONFLICT' && record) {
      void queryClient.invalidateQueries({ queryKey: [path] });
    }
  };

  const save = useMutation({
    mutationFn: (values: TFormOut) =>
      selected
        ? apiRequest(`${path}/${selected.id}`, {
            method: 'PATCH',
            body: { ...props.toUpdateBody(values, selected), version: selected.version },
            schema: itemSchema,
          })
        : apiRequest(path, {
            method: 'POST',
            body: props.toCreateBody(values),
            schema: itemSchema,
          }),
    onSuccess: (record) => {
      void queryClient.invalidateQueries({ queryKey: [path] });
      setHighlightId(record.id);
      if (selected) {
        showRecord(record);
        setNotice({
          where: 'list',
          message: {
            tone: 'success',
            text: `${capitalize(noun)} ${props.describe(record)} updated.`,
          },
        });
        reset(props.toFormValues(record));
        inline.closeNow();
      } else {
        // As in the client's form: the fields clear for the next record.
        reset(props.emptyValues());
        setNotice({
          where: 'form',
          message: {
            tone: 'success',
            text: `${capitalize(noun)} ${props.describe(record)} saved. You can add the next one.`,
          },
        });
      }
    },
    onError: (error) => {
      onFailure(error, selected, 'form');
    },
  });

  const archiveOrRestore = useMutation({
    mutationFn: ({ record, action }: PendingArchive<TRecord>) =>
      apiRequest(`${path}/${record.id}/${action}`, {
        method: 'POST',
        body: { version: record.version },
        schema: itemSchema,
      }),
    onSuccess: (record, { action }) => {
      setPending(null);
      void queryClient.invalidateQueries({ queryKey: [path] });
      showRecord(record);
      setHighlightId(record.id);
      setNotice({
        where: editId === record.id ? 'form' : 'list',
        message: {
          tone: 'success',
          text: `${capitalize(noun)} ${props.describe(record)} ${action === 'archive' ? 'archived' : 'restored'}.`,
        },
      });
    },
    onError: (error, { record }) => {
      setPending(null);
      onFailure(error, record, editId === record.id ? 'form' : 'list');
    },
  });

  const requestArchive = (record: TRecord, action: PendingArchive<TRecord>['action']) => {
    const ask = () => {
      setNotice(null);
      setPending({ record, action });
    };
    // Archiving the record open in the form would discard its unsaved changes.
    if (editId === record.id) inline.guard(ask);
    else ask();
  };

  const rowActions = canManage
    ? (record: TRecord): RowAction[] => {
        const actions: RowAction[] = [
          {
            label: record.archivedAt ? 'View' : 'Edit',
            onSelect: () => {
              openRecord(record);
            },
          },
        ];
        if (record.archivedAt) {
          actions.push({
            label: 'Restore',
            onSelect: () => {
              requestArchive(record, 'restore');
            },
          });
        } else if (!props.archiveBlockedReason?.(record)) {
          actions.push({
            label: 'Archive',
            danger: true,
            onSelect: () => {
              requestArchive(record, 'archive');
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
  const blockedReason = selected ? props.archiveBlockedReason?.(selected) : undefined;
  const formTitle =
    target?.kind === 'new'
      ? `New ${noun}`
      : selected
        ? `${archived ? 'Archived' : 'Edit'} ${noun}: ${props.describe(selected)}`
        : `Loading ${noun}…`;

  return (
    <div className={styles.workspace}>
      {target ? (
        <section className={`panel ${styles.formPanel}`} aria-labelledby={titleId}>
          <div className={styles.formHeader}>
            <h2 id={titleId} className={styles.formTitle} tabIndex={-1}>
              {formTitle}
            </h2>
            {archived ? (
              <span className={styles.formMeta}>Restore this {noun} to change it.</span>
            ) : null}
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
          {recordQuery.isError && !(recordError instanceof ApiError) ? (
            <Notice
              message={{
                tone: 'error',
                text: describeApiError(recordError, `The ${noun} could not be loaded`),
              }}
            />
          ) : null}
          <form
            noValidate
            onSubmit={(event) => {
              setNotice(null);
              void form.handleSubmit((values) => {
                // Never create a record while the one being edited is still loading.
                if (!loadingRecord) save.mutate(values);
              })(event);
            }}
          >
            <div className={styles.formGrid}>
              {props.renderFields(form, { disabled: formDisabled, selected })}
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
              {target.kind === 'new' ? (
                <button
                  type="button"
                  className={`button ${styles.buttonQuiet}`}
                  disabled={busy}
                  onClick={() => {
                    setNotice(null);
                    reset(props.emptyValues());
                  }}
                >
                  Clear
                </button>
              ) : null}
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
              {selected && !archived && !blockedReason ? (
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
            {blockedReason ? <p className={styles.hint}>{blockedReason}</p> : null}
          </form>
          <div className={styles.formNotice}>
            <Notice message={notice?.where === 'form' ? notice.message : null} />
          </div>
        </section>
      ) : null}

      <section className={styles.listSection} aria-labelledby={listTitleId}>
        <ListToolbar
          search={list.state.search}
          onSearch={list.setSearch}
          searchLabel={props.searchLabel}
          filters={filters}
          filterTitle={`Filter ${plural}`}
        />
        <ListHeading id={listTitleId} title={capitalize(plural)} total={records.total} />
        <Notice message={notice?.where === 'list' ? notice.message : null} />
        {records.error ? (
          <Notice
            message={{
              tone: 'error',
              text: describeApiError(records.error, 'The list could not be loaded'),
            }}
          />
        ) : null}
        <div className={mobile ? undefined : `panel ${styles.tablePanel}`}>
          <DataTable
            caption={capitalize(plural)}
            columns={props.columns}
            rows={records.items}
            loading={records.fetching}
            emptyText={
              list.state.search ? `No ${plural} match “${list.state.search}”.` : `No ${plural} yet.`
            }
            idPrefix={rowIdPrefix}
            selectedId={editId ?? highlightId}
            onSelect={canManage ? openRecord : undefined}
            rowActions={rowActions}
            describeRow={props.describe}
            sort={{ field: list.state.sort, order: list.state.order }}
            onSort={list.toggleSort}
            layout={mobile ? 'cards' : 'table'}
            card={props.card}
          />
        </div>
        {records.total === null ? null : mobile ? (
          <LoadMore
            shown={records.items.length}
            total={records.total}
            noun={plural}
            hasMore={records.hasMore}
            loading={records.loadingMore}
            onLoadMore={records.fetchMore}
          />
        ) : (
          <Pagination
            page={records.page}
            pageSize={records.pageSize}
            total={records.total}
            noun={plural}
            onPage={list.setPage}
            onPageSize={list.setPageSize}
          />
        )}
      </section>

      <ConfirmDialog
        open={pending !== null}
        title={pending?.action === 'restore' ? `Restore ${noun}?` : `Archive ${noun}?`}
        message={
          pending?.action === 'restore'
            ? `${props.describe(pending.record)} will appear in selection lists again.`
            : `${pending ? props.describe(pending.record) : ''} will no longer appear in selection lists. Its history is kept and it can be restored later.`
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

/** "Discard unsaved changes?" before the form switches record or closes. */
export function DiscardDialog(props: {
  readonly open: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      open={props.open}
      title="Discard unsaved changes?"
      message="The changes in the form have not been saved. They will be lost."
      confirmLabel="Discard changes"
      danger
      onCancel={props.onCancel}
      onConfirm={props.onConfirm}
    />
  );
}

export function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
