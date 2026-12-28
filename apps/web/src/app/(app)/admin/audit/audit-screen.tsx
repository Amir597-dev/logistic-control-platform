'use client';

import {
  AUDIT_ACTION_LABELS,
  AUDIT_ACTIONS,
  type AuditEvent,
  AuditEventSchema,
} from '@lcs/contracts';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useId, useMemo } from 'react';
import { z } from 'zod';

import { ClockIcon, UserIcon } from '../../../../components/icons';
import { type Column, DataTable } from '../../../../components/records/data-table';
import { addDays, parseDayRange } from '../../../../components/records/filters/date-range';
import { DateRangeButton } from '../../../../components/records/filters/date-range-button';
import type { FilterField } from '../../../../components/records/filters/filter-model';
import { useFilters } from '../../../../components/records/filters/use-filters';
import { ListHeading } from '../../../../components/records/list-heading';
import { ListToolbar } from '../../../../components/records/list-toolbar';
import { Notice } from '../../../../components/records/notice';
import { LoadMore, Pagination } from '../../../../components/records/pagination';
import styles from '../../../../components/records/records.module.css';
import { useParamWriter } from '../../../../components/records/url-state';
import { useIsMobile } from '../../../../components/records/use-is-mobile';
import { useListState } from '../../../../components/records/use-list-state';
import { useRecordList } from '../../../../components/records/use-record-list';
import { apiRequest } from '../../../../lib/api/client';
import { describeApiError } from '../../../../lib/api/form-errors';
import { formatDateTime } from '../../../../lib/format';
import auditStyles from './audit.module.css';

function show(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value === '' ? '—' : value;
  return JSON.stringify(value);
}

function Details({ event }: { readonly event: AuditEvent }) {
  const changes = Object.entries(event.changes ?? {});
  const metadata = Object.entries(event.metadata ?? {});
  if (changes.length === 0 && metadata.length === 0 && !event.requestId) {
    return <span className={styles.muted}>—</span>;
  }
  return (
    <details className={auditStyles.details}>
      <summary>{changes.length > 0 ? `${changes.length} change(s)` : 'Details'}</summary>
      {changes.length > 0 ? (
        <table className={auditStyles.changes}>
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">From</th>
              <th scope="col">To</th>
            </tr>
          </thead>
          <tbody>
            {changes.map(([field, change]) => (
              <tr key={field}>
                <th scope="row">{field}</th>
                <td>{show(change.from)}</td>
                <td>{show(change.to)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <dl className={auditStyles.meta}>
        {metadata.map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{show(value)}</dd>
          </div>
        ))}
        {event.requestId ? (
          <div>
            <dt>Request</dt>
            <dd>
              <code>{event.requestId}</code>
            </dd>
          </div>
        ) : null}
        {event.ipAddress ? (
          <div>
            <dt>IP address</dt>
            <dd>{event.ipAddress}</dd>
          </div>
        ) : null}
      </dl>
    </details>
  );
}

const COLUMNS: readonly Column<AuditEvent>[] = [
  { key: 'occurredAt', header: 'When', render: (row) => formatDateTime(row.occurredAt) },
  {
    key: 'actor',
    header: 'User',
    render: (row) => row.actor.username ?? <span className={styles.muted}>System</span>,
  },
  {
    key: 'action',
    header: 'Action',
    // The card title on phones; audit rows are not selectable.
    primary: true,
    render: (row) => <code>{row.action}</code>,
  },
  {
    key: 'entity',
    header: 'Record',
    render: (row) => (
      <>
        {row.entityType}
        {row.entityId ? (
          <span className={`${styles.muted} ${auditStyles.entityId}`}> {row.entityId}</span>
        ) : null}
      </>
    ),
  },
  { key: 'details', header: 'Details', render: (row) => <Details event={row} /> },
];

/**
 * Record types the system audits (the `entityType` of its events). Keep it
 * complete: "View audit" links filter by these, and unknown values are ignored.
 */
const RECORD_TYPES = [
  { value: 'agent', label: 'Agent' },
  { value: 'bank-account', label: 'Bank account' },
  { value: 'company', label: 'Company' },
  { value: 'customer', label: 'Customer' },
  { value: 'department', label: 'Department' },
  { value: 'employee', label: 'Employee' },
  { value: 'exchange-rate', label: 'Exchange rate' },
  { value: 'expense-type', label: 'Expense type' },
  { value: 'invoice', label: 'Invoice' },
  { value: 'ledger-transaction', label: 'Ledger transaction' },
  { value: 'operation', label: 'Operation' },
  { value: 'order', label: 'Order' },
  { value: 'order-charge-rate', label: 'Charge rate' },
  { value: 'report', label: 'Report' },
  { value: 'report-export', label: 'Report export' },
  { value: 'system', label: 'System' },
  { value: 'user', label: 'User' },
  { value: 'waybill', label: 'Waybill' },
] as const;

/** Found by name ("Customer created") or by the code shown in the table. */
const ACTION_OPTIONS = AUDIT_ACTIONS.map((action) => ({
  value: action,
  label: AUDIT_ACTION_LABELS[action],
  keywords: action,
})).sort((a, b) => a.label.localeCompare(b.label));

const UsernamesSchema = z.array(z.string());

/** The Filters panel; the dates are the range button. Mirrors AuditEventListQuerySchema. */
function filterFields(usernames: readonly string[]): readonly FilterField[] {
  return [
    {
      kind: 'multi',
      name: 'actor',
      label: 'Username',
      icon: 'user',
      options: usernames.map((username) => ({ value: username, label: username })),
      openEnded: true,
    },
    {
      kind: 'multi',
      name: 'action',
      label: 'Action',
      icon: 'action',
      options: ACTION_OPTIONS,
      // Links may hold the beginning of an action, e.g. `user.`.
      openEnded: true,
    },
    {
      kind: 'multi',
      name: 'entityType',
      label: 'Record type',
      icon: 'record',
      options: RECORD_TYPES,
    },
    {
      kind: 'text',
      name: 'entityId',
      label: 'Record ID',
      icon: 'id',
      chipLabel: 'Record',
      placeholder: 'Enter record ID',
      hint: 'Paste the full ID',
      maxLength: 100,
    },
  ];
}

/**
 * Audit log search (spec AUD 02): who did what and when, newest first. The
 * date range covers whole days in Africa/Addis_Ababa, both ends included.
 * Sensitive values (salaries, account numbers, passwords) are redacted when
 * recorded.
 */
export function AuditScreen() {
  const list = useListState({ sort: 'occurredAt', order: 'desc', sortFields: ['occurredAt'] });
  const usernames = useQuery({
    queryKey: ['/audit-events/usernames'],
    queryFn: ({ signal }) =>
      apiRequest('/audit-events/usernames', { schema: UsernamesSchema, signal }),
    staleTime: 60_000,
  });
  const fields = useMemo(() => filterFields(usernames.data ?? []), [usernames.data]);
  const filters = useFilters(fields);
  const params = useSearchParams();
  const write = useParamWriter();
  const range = parseDayRange(params.get('from'), params.get('to'));

  const mobile = useIsMobile();
  const rowIdPrefix = useId();
  const listTitleId = useId();
  const { actor, action, entityType, entityId } = filters.values;
  const events = useRecordList({
    path: '/audit-events',
    schema: AuditEventSchema,
    params: {
      search: list.state.search || undefined,
      actor: actor || undefined,
      action: action || undefined,
      entityType: entityType || undefined,
      entityId: entityId || undefined,
      // The API's end date is exclusive: the day after the last day picked.
      from: range?.from,
      to: range ? addDays(range.to, 1) : undefined,
    },
    page: list.state.page,
    pageSize: list.state.pageSize,
    loadMore: mobile,
  });

  return (
    <div className={styles.workspace}>
      <section className={styles.listSection} aria-labelledby={listTitleId}>
        <ListToolbar
          leading={
            <DateRangeButton
              subject="Audit events"
              value={range}
              onChange={(next) => {
                write({ from: next?.from ?? null, to: next?.to ?? null, page: null });
              }}
            />
          }
          search={list.state.search}
          onSearch={list.setSearch}
          searchLabel="Search audit events"
          filters={filters}
        />
        <ListHeading id={listTitleId} title="Audit events" total={events.total} />
        {events.error ? (
          <Notice
            message={{
              tone: 'error',
              text: describeApiError(events.error, 'The audit log could not be loaded'),
            }}
          />
        ) : null}
        <div className={mobile ? undefined : `panel ${styles.tablePanel}`}>
          <DataTable
            caption="Audit events"
            columns={COLUMNS}
            rows={events.items}
            loading={events.fetching}
            emptyText="No audit events match these filters."
            idPrefix={rowIdPrefix}
            layout={mobile ? 'cards' : 'table'}
            card={(row) => ({
              lines: [
                {
                  label: 'When',
                  icon: <ClockIcon size={18} />,
                  value: formatDateTime(row.occurredAt),
                },
                {
                  label: 'User',
                  icon: <UserIcon size={18} />,
                  value: row.actor.username ?? 'System',
                },
                {
                  label: 'Record',
                  value: row.entityId ? `${row.entityType} ${row.entityId}` : row.entityType,
                },
                { label: 'Details', value: <Details event={row} /> },
              ],
            })}
          />
        </div>
        {events.total === null ? null : mobile ? (
          <LoadMore
            shown={events.items.length}
            total={events.total}
            noun="events"
            hasMore={events.hasMore}
            loading={events.loadingMore}
            onLoadMore={events.fetchMore}
          />
        ) : (
          <Pagination
            page={events.page}
            pageSize={events.pageSize}
            total={events.total}
            noun="events"
            onPage={list.setPage}
            onPageSize={list.setPageSize}
          />
        )}
      </section>
    </div>
  );
}
