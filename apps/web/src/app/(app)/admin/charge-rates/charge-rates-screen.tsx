'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  CreateOrderChargeRateRequestSchema,
  CurrentOrderChargeRatesSchema,
  ORDER_CHARGE_KINDS,
  ORDER_CHARGE_LABELS,
  type OrderChargeKind,
  type OrderChargeRate,
  OrderChargeRateSchema,
} from '@lcs/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';

import { ClockIcon, CloseIcon } from '../../../../components/icons';
import { ConfirmDialog } from '../../../../components/records/confirm-dialog';
import { type Column, DataTable } from '../../../../components/records/data-table';
import { SelectField, TextAreaField, TextField } from '../../../../components/records/fields';
import type { FilterField } from '../../../../components/records/filters/filter-model';
import { useFilters } from '../../../../components/records/filters/use-filters';
import { ListHeading } from '../../../../components/records/list-heading';
import { ListToolbar } from '../../../../components/records/list-toolbar';
import { Notice, type NoticeMessage } from '../../../../components/records/notice';
import { LoadMore, Pagination } from '../../../../components/records/pagination';
import { DiscardDialog } from '../../../../components/records/record-workspace';
import styles from '../../../../components/records/records.module.css';
import { useSectionAddHandler } from '../../../../components/records/section-frame';
import { useInlineForm } from '../../../../components/records/use-inline-form';
import { useIsMobile } from '../../../../components/records/use-is-mobile';
import { useListState } from '../../../../components/records/use-list-state';
import { useRecordList } from '../../../../components/records/use-record-list';
import { apiRequest } from '../../../../lib/api/client';
import { applyFieldErrors, describeApiError } from '../../../../lib/api/form-errors';
import { businessToday, formatDate, formatDateTime, formatDecimal } from '../../../../lib/format';
import { useHasPermission } from '../../../../lib/session/session-provider';
import rateStyles from '../exchange-rates/exchange-rates.module.css';

const PATH = '/order-charge-rates';
type FormIn = z.input<typeof CreateOrderChargeRateRequestSchema>;
type FormOut = z.output<typeof CreateOrderChargeRateRequestSchema>;
const FIELDS = ['kind', 'amountUsd', 'effectiveDate', 'note'] as const;

const KIND_OPTIONS = ORDER_CHARGE_KINDS.map((kind) => ({
  value: kind,
  label: `${ORDER_CHARGE_LABELS[kind].name} (${ORDER_CHARGE_LABELS[kind].unit})`,
}));

const FILTER_FIELDS: readonly FilterField[] = [
  {
    kind: 'choice',
    name: 'kind',
    label: 'Charge',
    options: [{ value: '', label: 'All charges' }, ...KIND_OPTIONS],
    defaultValue: '',
  },
];

const emptyValues = (): FormIn => ({
  kind: 'FILE_COST',
  amountUsd: '',
  effectiveDate: businessToday(),
  note: '',
});

/** "USD 250.00 per container". */
export function describeRate(kind: OrderChargeKind, amountUsd: string): string {
  return `USD ${formatDecimal(amountUsd)} ${ORDER_CHARGE_LABELS[kind].unit}`;
}

function recordedByName(rate: OrderChargeRate): string {
  return rate.recordedBy?.displayName ?? 'System (initial rate)';
}

const COLUMNS: readonly Column<OrderChargeRate>[] = [
  {
    key: 'effectiveDate',
    header: 'Effective from',
    render: (row) => formatDate(row.effectiveDate),
  },
  { key: 'kind', header: 'Charge', render: (row) => ORDER_CHARGE_LABELS[row.kind].name },
  {
    key: 'amount',
    header: 'Rate',
    numeric: true,
    // The card title on phones.
    primary: true,
    render: (row) => describeRate(row.kind, row.amountUsd),
  },
  { key: 'note', header: 'Note', render: (row) => row.note ?? '' },
  { key: 'recordedBy', header: 'Recorded by', render: recordedByName },
  { key: 'createdAt', header: 'Recorded at', render: (row) => formatDateTime(row.createdAt) },
];

/**
 * The automatic order charges (client decisions 2026-12-08): File Cost per
 * order and the Service Charge per container or per ton of bulk weight, all
 * in USD. Rates are append-only: a change is a new rate from a chosen date,
 * which may be in the future. Each order uses the rate in force on its order
 * date, so earlier orders never change.
 */
export function ChargeRatesScreen() {
  const canManage = useHasPermission('charge-rates.manage');
  const queryClient = useQueryClient();
  const mobile = useIsMobile();
  const titleId = useId();
  const rowIdPrefix = useId();
  const historyTitleId = useId();
  const list = useListState({
    sort: 'effectiveDate',
    order: 'desc',
    sortFields: ['effectiveDate'],
  });
  const filters = useFilters(FILTER_FIELDS);
  const kindFilter = filters.values.kind ?? '';
  const [notice, setNotice] = useState<{
    readonly where: 'form' | 'list';
    readonly message: NoticeMessage;
  } | null>(null);
  const [confirming, setConfirming] = useState<FormOut | null>(null);

  const form = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(CreateOrderChargeRateRequestSchema),
    defaultValues: emptyValues(),
  });
  const dirty = form.formState.isDirty;
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const inline = useInlineForm({ isDirty: () => dirtyRef.current, titleId, rowIdPrefix });
  // Rates are only ever added: the form opens for a new rate only.
  const open = canManage && inline.target?.kind === 'new';

  const { reset } = form;
  useEffect(() => {
    if (open) reset(emptyValues());
  }, [open, reset]);

  useSectionAddHandler(() => {
    setNotice(null);
    inline.open({ kind: 'new' });
  });

  const current = useQuery({
    queryKey: [PATH, 'current'],
    queryFn: ({ signal }) =>
      apiRequest(`${PATH}/current`, { schema: CurrentOrderChargeRatesSchema, signal }),
  });

  const history = useRecordList({
    path: PATH,
    schema: OrderChargeRateSchema,
    params: { kind: kindFilter || undefined },
    page: list.state.page,
    pageSize: list.state.pageSize,
    loadMore: mobile,
  });

  const record = useMutation({
    mutationFn: (values: FormOut) =>
      apiRequest(PATH, { method: 'POST', body: values, schema: OrderChargeRateSchema }),
    onSuccess: (rate) => {
      setConfirming(null);
      void queryClient.invalidateQueries({ queryKey: [PATH] });
      reset(emptyValues());
      dirtyRef.current = false;
      setNotice({
        where: 'list',
        message: {
          tone: 'success',
          text: `Recorded ${ORDER_CHARGE_LABELS[rate.kind].name}: ${describeRate(rate.kind, rate.amountUsd)}, effective ${formatDate(rate.effectiveDate)}.`,
        },
      });
      inline.closeNow();
    },
    onError: (error) => {
      setConfirming(null);
      applyFieldErrors(error, form.setError, FIELDS);
      setNotice({
        where: 'form',
        message: { tone: 'error', text: describeApiError(error, 'The rate was not recorded') },
      });
    },
  });

  const confirmingFuture = confirming !== null && confirming.effectiveDate > businessToday();

  return (
    <div className={styles.workspace}>
      {open ? (
        <section className={`panel ${styles.formPanel}`} aria-labelledby={titleId}>
          <div className={styles.formHeader}>
            <h2 id={titleId} className={styles.formTitle} tabIndex={-1}>
              Record a rate
            </h2>
            <span className={styles.formMeta}>
              Rates cannot be edited. A change is a new rate from the date you choose.
            </span>
            <button
              type="button"
              className={styles.closeButton}
              aria-label="Close the form"
              disabled={record.isPending}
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
                setConfirming(values);
              })(event);
            }}
          >
            <div className={styles.formGrid}>
              <SelectField
                form={form}
                name="kind"
                label="Charge"
                required
                options={KIND_OPTIONS}
                disabled={record.isPending}
              />
              <TextField
                form={form}
                name="amountUsd"
                label="Rate (USD)"
                required
                inputMode="decimal"
                maxLength={20}
                hint="Up to 4 decimal places, for example 250 or 6.25"
                disabled={record.isPending}
              />
              <TextField
                form={form}
                name="effectiveDate"
                label="Effective from"
                type="date"
                required
                hint="Orders dated from this day use the new rate. A future date schedules the change"
                disabled={record.isPending}
              />
              <TextAreaField
                form={form}
                name="note"
                label="Note"
                maxLength={300}
                wide
                disabled={record.isPending}
              />
            </div>
            <div className={styles.actions}>
              <button
                type="submit"
                className="button button-primary"
                disabled={record.isPending}
                aria-busy={record.isPending}
              >
                {record.isPending ? 'Recording…' : 'Record rate'}
              </button>
              <button
                type="button"
                className={`button ${styles.buttonQuiet}`}
                disabled={record.isPending}
                onClick={() => {
                  setNotice(null);
                  inline.close();
                }}
              >
                Cancel
              </button>
            </div>
          </form>
          <div className={styles.formNotice}>
            <Notice message={notice?.where === 'form' ? notice.message : null} />
          </div>
        </section>
      ) : null}

      <section className={`panel ${styles.formPanel}`} aria-labelledby={`${titleId}-current`}>
        <div className={styles.formHeader}>
          <h2 id={`${titleId}-current`} className={styles.formTitle}>
            Rates in force
          </h2>
          {current.data ? (
            <span className={styles.formMeta}>As of {formatDate(current.data.asOf)}</span>
          ) : null}
        </div>
        {current.isError ? (
          <Notice
            message={{
              tone: 'error',
              text: describeApiError(current.error, 'The current rates could not be loaded'),
            }}
          />
        ) : null}
        <div className={rateStyles.cards}>
          {ORDER_CHARGE_KINDS.map((kind) => {
            const entry = current.data?.rates.find((rate) => rate.kind === kind);
            return (
              <div key={kind} className={rateStyles.card}>
                <span className={rateStyles.cardLabel}>{ORDER_CHARGE_LABELS[kind].name}</span>
                {current.isPending ? (
                  <span className={styles.muted}>Loading…</span>
                ) : entry?.current ? (
                  <>
                    <span className={rateStyles.cardValue}>
                      {describeRate(kind, entry.current.amountUsd)}
                    </span>
                    <span className={styles.muted}>
                      {entry.current.recordedBy
                        ? `Effective ${formatDate(entry.current.effectiveDate)} · ${entry.current.recordedBy.displayName}`
                        : 'Initial rate'}
                    </span>
                  </>
                ) : (
                  <span className={rateStyles.missing}>No rate in force</span>
                )}
                {entry?.next ? (
                  <span className={rateStyles.scheduled}>
                    From {formatDate(entry.next.effectiveDate)}:{' '}
                    {describeRate(kind, entry.next.amountUsd)}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      <section className={styles.listSection} aria-labelledby={historyTitleId}>
        <ListToolbar filters={filters} filterTitle="Filter rate history" />
        <ListHeading id={historyTitleId} title="Rate history" total={history.total} />
        <Notice message={notice?.where === 'list' ? notice.message : null} />
        {history.error ? (
          <Notice
            message={{
              tone: 'error',
              text: describeApiError(history.error, 'The rate history could not be loaded'),
            }}
          />
        ) : null}
        <div className={mobile ? undefined : `panel ${styles.tablePanel}`}>
          <DataTable
            caption="Order charge rate history"
            columns={COLUMNS}
            rows={history.items}
            loading={history.fetching}
            emptyText="No rates recorded yet."
            idPrefix={rowIdPrefix}
            describeRow={(row) =>
              `${ORDER_CHARGE_LABELS[row.kind].name} ${formatDate(row.effectiveDate)}`
            }
            layout={mobile ? 'cards' : 'table'}
            card={(row) => ({
              lines: [
                { label: 'Charge', value: ORDER_CHARGE_LABELS[row.kind].name },
                { label: 'Effective from', value: `From ${formatDate(row.effectiveDate)}` },
                {
                  label: 'Recorded',
                  icon: <ClockIcon size={18} />,
                  value: `${recordedByName(row)}, ${formatDateTime(row.createdAt)}`,
                },
                ...(row.note ? [{ label: 'Note', value: row.note }] : []),
              ],
            })}
          />
        </div>
        {history.total === null ? null : mobile ? (
          <LoadMore
            shown={history.items.length}
            total={history.total}
            noun="rates"
            hasMore={history.hasMore}
            loading={history.loadingMore}
            onLoadMore={history.fetchMore}
          />
        ) : (
          <Pagination
            page={history.page}
            pageSize={history.pageSize}
            total={history.total}
            noun="rates"
            onPage={list.setPage}
            onPageSize={list.setPageSize}
          />
        )}
      </section>

      <ConfirmDialog
        open={confirming !== null}
        title="Record this rate?"
        message={
          confirming
            ? `${ORDER_CHARGE_LABELS[confirming.kind].name}: ${describeRate(confirming.kind, confirming.amountUsd)}, effective ${formatDate(confirming.effectiveDate)}. ${
                confirmingFuture
                  ? 'Orders dated from then will use it; the current rate stays in force until then.'
                  : 'Orders dated from then will use it; earlier orders keep their rate.'
              } Rates cannot be edited or deleted afterwards.`
            : ''
        }
        confirmLabel="Record rate"
        busy={record.isPending}
        onCancel={() => {
          setConfirming(null);
        }}
        onConfirm={() => {
          if (confirming) record.mutate(confirming);
        }}
      />
      <DiscardDialog {...inline.discardDialog} />
    </div>
  );
}
