'use client';

import {
  INSPECTION_LOCATION_LABELS,
  SHIPMENT_TYPE_LABELS,
  SHIPMENT_TYPES,
  WAYBILL_STATUS_LABELS,
  WAYBILL_STATUSES,
  type WaybillSummary,
  WaybillSummarySchema,
} from '@lcs/contracts';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useId, useMemo } from 'react';

import {
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  ContainerIcon,
  ExternalLinkIcon,
  FileIcon,
  LayersIcon,
  PlusIcon,
  SortIcon,
  TruckIcon,
  DownloadIcon,
} from '../../../components/icons';
import { addDays, parseDayRange } from '../../../components/records/filters/date-range';
import { DateRangeButton } from '../../../components/records/filters/date-range-button';
import type { FilterField } from '../../../components/records/filters/filter-model';
import { useFilters } from '../../../components/records/filters/use-filters';
import { ListToolbar } from '../../../components/records/list-toolbar';
import { Notice } from '../../../components/records/notice';
import { Pagination } from '../../../components/records/pagination';
import { useParamWriter } from '../../../components/records/url-state';
import { useDetailReveal } from '../../../components/records/use-detail-reveal';
import { useIsMobile } from '../../../components/records/use-is-mobile';
import { useListState } from '../../../components/records/use-list-state';
import { useRecordList } from '../../../components/records/use-record-list';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate } from '../../../lib/format';
import { useHasPermission, useSession } from '../../../lib/session/session-provider';
import orderStyles from '../orders/orders.module.css';
import {
  allocationText,
  formatKg,
  pdfStateText,
  quantityText,
  WAYBILLS_PATH,
} from './waybill-display';
import {
  remainingNote,
  ReprintReasonDialog,
  StatusEffectBox,
  useCopyAction,
  useWaybill,
  WaybillStatusBadge,
} from './waybill-parts';
import styles from './waybills.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

const SORT_OPTIONS = [
  { value: 'waybillDate:desc', field: 'Waybill Date', direction: 'newest' },
  { value: 'waybillDate:asc', field: 'Waybill Date', direction: 'oldest' },
  { value: 'waybillNumber:desc', field: 'Waybill No.', direction: 'newest' },
  { value: 'waybillNumber:asc', field: 'Waybill No.', direction: 'oldest' },
  { value: 'createdAt:desc', field: 'Committed', direction: 'newest' },
] as const;
const SORT_FIELDS = ['waybillDate', 'waybillNumber', 'createdAt'] as const;

/**
 * Waybills workspace (approved "Waybills workspace" templates): every
 * waybill with its order, allocation, driver and status; selecting one shows
 * its allocation, journey and status effect below the list.
 */
export function WaybillsScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const write = useParamWriter();
  const mobile = useIsMobile();
  const canManage = useHasPermission('waybills.manage');
  const ids = { heading: useId(), sort: useId() };

  const list = useListState({ sort: 'waybillDate', order: 'desc', sortFields: SORT_FIELDS });
  const selectedId = params.get('selected');
  const detail = useDetailReveal(selectedId);
  const orderId = params.get('orderId');
  const range = parseDayRange(params.get('from'), params.get('to'));

  const filterFields = useMemo<readonly FilterField[]>(
    () => [
      {
        kind: 'select',
        name: 'shipmentType',
        label: 'Shipment type',
        anyLabel: 'Bulk and container',
        options: SHIPMENT_TYPES.map((type) => ({ value: type, label: SHIPMENT_TYPE_LABELS[type] })),
      },
      {
        kind: 'select',
        name: 'status',
        label: 'Status',
        anyLabel: 'Committed and reversed',
        options: WAYBILL_STATUSES.map((status) => ({
          value: status,
          label: WAYBILL_STATUS_LABELS[status],
        })),
      },
    ],
    [],
  );
  const filters = useFilters(filterFields);

  const waybills = useRecordList<WaybillSummary>({
    path: WAYBILLS_PATH,
    schema: WaybillSummarySchema,
    params: {
      orderId: orderId ?? undefined,
      search: list.state.search || undefined,
      shipmentType: filters.values.shipmentType || undefined,
      status: filters.values.status || undefined,
      from: range?.from,
      to: range ? addDays(range.to, 1) : undefined,
      sort: list.state.sort,
      order: list.state.order,
    },
    page: list.state.page,
    pageSize: list.state.pageSize,
    loadMore: false,
  });

  const select = (waybill: WaybillSummary) => {
    if (mobile) router.push(`/waybills/${waybill.id}`);
    else {
      detail.reveal(waybill.id);
      write({ selected: waybill.id });
    }
  };
  const sortOption =
    SORT_OPTIONS.find((option) => option.value === `${list.state.sort}:${list.state.order}`) ??
    SORT_OPTIONS[0];

  return (
    <div className="page-container">
      <header className={orderStyles.listHeader}>
        <div className={orderStyles.listTitleBlock}>
          <h1>Waybills</h1>
          <p className={orderStyles.subtitle}>
            Allocate remaining cargo and manage issued waybills
          </p>
        </div>
        {canManage ? (
          <Link
            href={orderId ? `/waybills/new?orderId=${orderId}` : '/waybills/new'}
            className={`button button-primary ${orderStyles.newOrder}`}
          >
            <PlusIcon size={22} />
            New waybill
          </Link>
        ) : null}
      </header>

      {orderId ? (
        <p className={styles.orderFilter}>
          <ContainerIcon size={20} />
          Showing the waybills of one order.
          <button
            type="button"
            className={orderStyles.linkButton}
            onClick={() => {
              write({ orderId: null, selected: null, page: null });
            }}
          >
            Show all waybills
          </button>
        </p>
      ) : null}

      <div className={orderStyles.toolbarRow}>
        <ListToolbar
          search={list.state.search}
          onSearch={list.setSearch}
          searchLabel="Search waybill, B/L, driver or vehicle"
          filters={filters}
          filterTitle="Filter waybills"
          trailing={
            <div className={orderStyles.toolbarTrailing}>
              <DateRangeButton
                value={range}
                subject="Waybill"
                emptyLabel="Date range"
                onChange={(next) => {
                  write({ from: next?.from ?? null, to: next?.to ?? null, page: null });
                }}
              />
              <div className={orderStyles.sortBox}>
                <span className={orderStyles.sortFace} aria-hidden="true">
                  <SortIcon size={20} />
                  <span className={orderStyles.notMobile}>
                    Sort: <strong>{sortOption.field}</strong> ({sortOption.direction})
                  </span>
                  <span className={orderStyles.mobileOnly}>Sort</span>
                  <ChevronDownIcon size={18} />
                </span>
                <label htmlFor={ids.sort} className="visually-hidden">
                  Sort waybills
                </label>
                <select
                  id={ids.sort}
                  className={orderStyles.sortSelect}
                  value={sortOption.value}
                  onChange={(event) => {
                    const [sort = 'waybillDate', direction = 'desc'] =
                      event.target.value.split(':');
                    const isDefault = sort === 'waybillDate' && direction === 'desc';
                    write({
                      sort: isDefault ? null : sort,
                      order: isDefault ? null : direction,
                      page: null,
                    });
                  }}
                >
                  {SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.field} ({option.direction})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          }
        />
        <p className={orderStyles.orderCount} aria-live="polite">
          {waybills.total === null
            ? ''
            : `${String(waybills.total)} ${waybills.total === 1 ? 'waybill' : 'waybills'}`}
        </p>
      </div>

      <Notice
        message={
          waybills.error
            ? {
                tone: 'error',
                text: describeApiError(waybills.error, 'The waybills could not be loaded'),
              }
            : null
        }
      />

      <section className={`panel ${orderStyles.tableCard}`} aria-labelledby={ids.heading}>
        <h2 id={ids.heading} className="visually-hidden">
          Waybills
        </h2>
        <ScrollArea className={styles.tableScroll}>
          <table className={`data-table ${styles.waybillsTable}`} aria-busy={waybills.fetching}>
            <thead>
              <tr>
                <th scope="col">
                  <span className={orderStyles.notMobile}>Waybill No.</span>
                  <span className={orderStyles.mobileOnly}>Waybill</span>
                </th>
                <th scope="col">
                  <span className={styles.wideOnly}>Order / Customer</span>
                  <span className={styles.narrowOnly}>Order</span>
                </th>
                <th scope="col" className={styles.wideOnly}>
                  Allocation
                </th>
                <th scope="col" className={orderStyles.desktopOnly}>
                  Driver / Vehicle
                </th>
                <th scope="col">
                  <span className={styles.wideOnly}>Waybill Date</span>
                  <span className={styles.narrowOnly}>
                    Date
                    <br />
                    Allocation
                  </span>
                </th>
                <th scope="col">
                  <span className={styles.wideOnly}>Status</span>
                  <span className={styles.narrowOnly}>
                    Status
                    <br />
                    PDF
                  </span>
                </th>
                <th scope="col" className={styles.wideOnly}>
                  PDF
                </th>
                <th scope="col" className={orderStyles.desktopOnly}>
                  Created By
                </th>
                <th scope="col" className={orderStyles.notMobile}>
                  <span className="visually-hidden">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {waybills.items.length === 0 ? (
                <tr>
                  <td colSpan={9} className={orderStyles.emptyCell}>
                    {waybills.fetching
                      ? 'Loading…'
                      : list.state.search || filters.count > 0 || range
                        ? 'No waybill matches these filters.'
                        : 'No waybills yet.'}
                  </td>
                </tr>
              ) : (
                waybills.items.map((waybill) => {
                  const selected = waybill.id === selectedId;
                  return (
                    <tr
                      key={waybill.id}
                      className={`${orderStyles.clickableRow}${selected ? ' is-selected' : ''}`}
                      onClick={(event) => {
                        if ((event.target as Element).closest('a, button')) return;
                        select(waybill);
                      }}
                    >
                      <td>
                        <button
                          type="button"
                          className={styles.numberButton}
                          aria-current={selected ? 'true' : undefined}
                          onClick={() => {
                            select(waybill);
                          }}
                        >
                          {waybill.waybillNumber}
                        </button>
                      </td>
                      <td>
                        <span className={styles.stack}>
                          <span>{waybill.order.orderNumber}</span>
                          <span className={styles.secondary}>{waybill.customer.companyName}</span>
                        </span>
                      </td>
                      <td className={styles.wideOnly}>{allocationText(waybill)}</td>
                      <td className={orderStyles.desktopOnly}>
                        {waybill.driverName}, {waybill.vehiclePlate}
                      </td>
                      <td className={orderStyles.dateCell}>
                        {formatDate(waybill.waybillDate)}
                        <span className={`${styles.narrowOnly} ${styles.secondary}`}>
                          {quantityText(waybill.allocation.quantity, waybill.allocation.unit)}
                        </span>
                      </td>
                      <td>
                        <span className={styles.stack}>
                          <WaybillStatusBadge status={waybill.status} />
                          <span className={styles.narrowOnly}>
                            <PdfState summary={waybill} />
                          </span>
                        </span>
                      </td>
                      <td className={styles.wideOnly}>
                        <PdfState summary={waybill} />
                      </td>
                      <td className={orderStyles.desktopOnly}>{waybill.createdBy.displayName}</td>
                      <td className={`${orderStyles.chevronCell} ${orderStyles.notMobile}`}>
                        <Link
                          href={`/waybills/${waybill.id}`}
                          className={orderStyles.chevronLink}
                          aria-label={`Open waybill ${waybill.waybillNumber}`}
                        >
                          <ChevronRightIcon size={20} />
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </ScrollArea>
        {waybills.total !== null && waybills.total > 0 ? (
          <Pagination
            page={waybills.page}
            pageSize={waybills.pageSize}
            total={waybills.total}
            noun="waybills"
            onPage={list.setPage}
            onPageSize={list.setPageSize}
          />
        ) : null}
      </section>

      {selectedId && !mobile ? (
        <div ref={detail.ref}>
          <WaybillPreview
            waybillId={selectedId}
            onClose={() => {
              write({ selected: null });
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function PdfState({ summary }: { readonly summary: WaybillSummary }) {
  const ready = summary.status === 'COMMITTED';
  return (
    <span className={`${styles.pdfState} ${ready ? styles.pdfReady : styles.pdfVoid}`}>
      <FileIcon size={18} />
      {pdfStateText(summary.status)}
      {ready && summary.revision > 1 ? ` · Rev ${String(summary.revision)}` : ''}
    </span>
  );
}

/** The selected waybill under the list (approved workspace template). */
function WaybillPreview({
  waybillId,
  onClose,
}: {
  readonly waybillId: string;
  readonly onClose: () => void;
}) {
  const waybill = useWaybill(waybillId);
  const session = useSession();
  const ids = { title: useId(), allocation: useId(), journey: useId(), effect: useId() };
  if (waybill.isPending) {
    return (
      <section className={`panel ${styles.preview}`} aria-busy="true">
        <p className="helper-text">Loading the waybill…</p>
      </section>
    );
  }
  if (waybill.isError) {
    return (
      <section className={`panel ${styles.preview}`}>
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(waybill.error, 'The waybill could not be loaded'),
          }}
        />
      </section>
    );
  }
  return (
    <WaybillPreviewBody
      waybill={waybill.data}
      ids={ids}
      onClose={onClose}
      canAudit={session.permissions.includes('audit.view')}
    />
  );
}

function WaybillPreviewBody({
  waybill,
  ids,
  onClose,
  canAudit,
}: {
  readonly waybill: NonNullable<ReturnType<typeof useWaybill>['data']>;
  readonly ids: { title: string; allocation: string; journey: string; effect: string };
  readonly onClose: () => void;
  readonly canAudit: boolean;
}) {
  const { copy, asking, setAsking, start } = useCopyAction(waybill);
  const containers = waybill.lines.filter((line) => line.containerNumber !== null);
  const { progress } = waybill.order;
  return (
    <section className={`panel ${styles.preview}`} aria-labelledby={ids.title}>
      <div className={styles.previewHeader}>
        <h2 id={ids.title}>{waybill.waybillNumber}</h2>
        <WaybillStatusBadge status={waybill.status} />
        <p className={styles.previewMeta}>
          Order: <strong>{waybill.order.orderNumber}</strong>
        </p>
        <button
          type="button"
          className={styles.closeButton}
          aria-label="Close the waybill summary"
          onClick={onClose}
        >
          <CloseIcon size={22} />
        </button>
      </div>
      <div className={styles.previewGrid}>
        <section aria-labelledby={ids.allocation}>
          <h3 id={ids.allocation} className={styles.panelTitle}>
            <ContainerIcon size={26} />
            Allocation summary
          </h3>
          <dl className={styles.pairs}>
            <div>
              <dt>Shipment type:</dt>
              <dd>
                {waybill.shipmentType === 'CONTAINER' ? 'Container shipment' : 'Bulk shipment'}
              </dd>
            </div>
            {containers.length > 0 ? (
              <div>
                <dt>Container No.:</dt>
                <dd>{containers.map((line) => line.containerNumber).join(', ')}</dd>
              </div>
            ) : null}
            <div>
              <dt>Allocation:</dt>
              <dd>
                {progress.unit === 'CONTAINER'
                  ? `${quantityText(waybill.allocation.quantity, 'CONTAINER').replace(/ containers?$/, '')} of ${quantityText(progress.planned, 'CONTAINER')}`
                  : `${quantityText(waybill.allocation.quantity, waybill.allocation.unit)} of ${quantityText(progress.planned, progress.unit)}`}
              </dd>
            </div>
            <div>
              <dt>Weight:</dt>
              <dd>{formatKg(waybill.weightKg)}</dd>
            </div>
          </dl>
        </section>
        <section aria-labelledby={ids.journey}>
          <h3 id={ids.journey} className={styles.panelTitle}>
            <TruckIcon size={26} />
            Journey details
          </h3>
          <dl className={styles.pairs}>
            <div>
              <dt>Driver:</dt>
              <dd>{waybill.driverName}</dd>
            </div>
            <div>
              <dt>Vehicle:</dt>
              <dd>{waybill.vehiclePlate}</dd>
            </div>
            <div>
              <dt>Checkpoint:</dt>
              <dd>{waybill.checkpoint}</dd>
            </div>
            <div>
              <dt>Inspection:</dt>
              <dd>{INSPECTION_LOCATION_LABELS[waybill.inspectionLocation]}</dd>
            </div>
            <div>
              <dt>Final destination:</dt>
              <dd>{waybill.finalDestination}</dd>
            </div>
          </dl>
        </section>
        <section aria-labelledby={ids.effect}>
          <h3 id={ids.effect} className={styles.panelTitle}>
            <LayersIcon size={26} />
            Status effect
          </h3>
          {waybill.reversal ? (
            <StatusEffectBox
              from={waybill.reversal.statusEffect.from}
              to={waybill.reversal.statusEffect.to}
              note={`Reversed: ${waybill.reversal.reason}`}
            />
          ) : (
            <StatusEffectBox
              from={waybill.statusEffect.from}
              to={waybill.statusEffect.to}
              note={
                <>
                  <ContainerIcon size={20} /> Now: {remainingNote(waybill.order)}
                </>
              }
            />
          )}
        </section>
      </div>
      {copy.isError && asking === null ? (
        <Notice
          message={{ tone: 'error', text: describeApiError(copy.error, 'The PDF was not created') }}
        />
      ) : null}
      <div className={styles.previewActions}>
        <Link href={`/waybills/${waybill.id}`} className="button button-secondary">
          <ExternalLinkIcon size={22} />
          View waybill
        </Link>
        <button
          type="button"
          className="button button-secondary"
          disabled={copy.isPending}
          aria-busy={copy.isPending}
          onClick={() => {
            start('DOWNLOAD');
          }}
        >
          <DownloadIcon size={22} />
          {copy.isPending ? 'Preparing…' : 'Download PDF'}
        </button>
        {canAudit ? (
          <Link
            href={`/admin/audit?entityType=waybill&entityId=${waybill.id}`}
            className="button button-secondary"
          >
            <ClockIcon size={22} />
            View audit history
          </Link>
        ) : null}
      </div>
      <ReprintReasonDialog
        purpose={asking}
        waybill={waybill}
        busy={copy.isPending}
        error={copy.error}
        onCancel={() => {
          setAsking(null);
          copy.reset();
        }}
        onConfirm={(reason) => {
          if (!asking) return;
          copy.mutate(
            { revision: waybill.revision, purpose: asking, reason },
            {
              onSuccess: () => {
                setAsking(null);
              },
            },
          );
        }}
      />
    </section>
  );
}
