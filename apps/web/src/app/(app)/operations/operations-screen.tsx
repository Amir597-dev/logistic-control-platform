'use client';

import {
  OPERATION_TYPE_LABELS,
  OPERATION_TYPES,
  OperationExpenseTypeOptionSchema,
  type OperationSummary,
  OperationSummarySchema,
} from '@lcs/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useId, useMemo, useState } from 'react';
import { z } from 'zod';

import {
  AlertCircleIcon,
  CheckCircleSolidIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  ExternalLinkIcon,
  FileIcon,
  LayersIcon,
  PlusIcon,
  SortIcon,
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
import { apiRequest } from '../../../lib/api/client';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate } from '../../../lib/format';
import { useHasPermission, useSession } from '../../../lib/session/session-provider';
import orderStyles from '../orders/orders.module.css';
import { OperationSummaryList } from './operation-detail-screen';
import {
  documentCountText,
  formatDjf,
  formatUsdCents,
  OPERATIONS_PATH,
  operationStateLabel,
} from './operation-display';
import {
  DocumentsTable,
  OrderBar,
  OrderPicker,
  orderOptionLabel,
  StatusEffectBox,
  useOperation,
  useOperationOrder,
} from './operation-parts';
import styles from './operations.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

const SORT_OPTIONS = [
  { value: 'operationDate:desc', field: 'Operation Date', direction: 'newest' },
  { value: 'operationDate:asc', field: 'Operation Date', direction: 'oldest' },
  { value: 'fileNumber:asc', field: 'File No.', direction: 'A–Z' },
  { value: 'fileNumber:desc', field: 'File No.', direction: 'Z–A' },
  { value: 'createdAt:desc', field: 'Posted', direction: 'newest' },
] as const;
const SORT_FIELDS = ['operationDate', 'fileNumber', 'createdAt'] as const;

/**
 * Operations list (approved "Operation list" templates): the operations of
 * the selected order (spec OPS 01), or of all orders until one is chosen.
 */
export function OperationsScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const write = useParamWriter();
  const mobile = useIsMobile();
  const session = useSession();
  const canManage = useHasPermission('operations.manage');
  const canOpenOrders =
    session.modules.includes('orders') && session.permissions.includes('orders.view');
  const ids = { heading: useId(), sort: useId() };
  const [changingOrder, setChangingOrder] = useState(false);

  const list = useListState({ sort: 'operationDate', order: 'desc', sortFields: SORT_FIELDS });
  const orderId = params.get('orderId');
  const selectedId = params.get('selected');
  const detail = useDetailReveal(selectedId);
  const range = parseDayRange(params.get('from'), params.get('to'));
  const order = useOperationOrder(orderId);

  const expenseTypes = useQuery({
    queryKey: [OPERATIONS_PATH, 'expense-type-options'],
    queryFn: ({ signal }) =>
      apiRequest(`${OPERATIONS_PATH}/expense-type-options`, {
        schema: z.array(OperationExpenseTypeOptionSchema),
        signal,
      }),
    enabled: canManage,
    staleTime: 60_000,
  });
  const filterFields = useMemo<readonly FilterField[]>(
    () => [
      {
        kind: 'select',
        name: 'operationType',
        label: 'Operation type',
        anyLabel: 'Direct and Free Zone',
        options: OPERATION_TYPES.map((type) => ({
          value: type,
          label: OPERATION_TYPE_LABELS[type],
        })),
      },
      ...(expenseTypes.data
        ? [
            {
              kind: 'select' as const,
              name: 'expenseTypeId',
              label: 'Expense type',
              anyLabel: 'All expense types',
              options: expenseTypes.data.map((type) => ({ value: type.id, label: type.name })),
            },
          ]
        : []),
    ],
    [expenseTypes.data],
  );
  const filters = useFilters(filterFields);

  const operations = useRecordList<OperationSummary>({
    path: OPERATIONS_PATH,
    schema: OperationSummarySchema,
    params: {
      orderId: orderId ?? undefined,
      search: list.state.search || undefined,
      operationType: filters.values.operationType || undefined,
      expenseTypeId: filters.values.expenseTypeId || undefined,
      from: range?.from,
      to: range ? addDays(range.to, 1) : undefined,
      sort: list.state.sort,
      order: list.state.order,
    },
    page: list.state.page,
    pageSize: list.state.pageSize,
    loadMore: false,
  });

  const select = (operation: OperationSummary) => {
    if (mobile) router.push(`/operations/${operation.id}`);
    else {
      detail.reveal(operation.id);
      write({ selected: operation.id });
    }
  };
  const sortOption =
    SORT_OPTIONS.find((option) => option.value === `${list.state.sort}:${list.state.order}`) ??
    SORT_OPTIONS[0];
  const newHref = order.data?.acceptsOperations
    ? `/operations/new?orderId=${order.data.id}`
    : '/operations/new';
  const allOrders = orderId === null;

  return (
    <div className="page-container">
      <header className={orderStyles.listHeader}>
        <div className={orderStyles.listTitleBlock}>
          <h1>Operations</h1>
          <p className={orderStyles.subtitle}>Manage order operations and documents</p>
        </div>
        {canManage ? (
          <Link href={newHref} className={`button button-primary ${orderStyles.newOrder}`}>
            <PlusIcon size={22} />
            New operation
          </Link>
        ) : null}
      </header>

      {changingOrder ? (
        <div className={styles.orderPickerRow}>
          <OrderPicker
            id="operations-order"
            label="Order"
            scope="all"
            value={orderId ?? ''}
            selectedLabel={order.data ? orderOptionLabel(order.data) : ''}
            onSelect={(chosen) => {
              setChangingOrder(false);
              write({ orderId: chosen.id, selected: null, page: null });
            }}
          />
          <div className={styles.orderPickerActions}>
            <button
              type="button"
              className={orderStyles.linkButton}
              onClick={() => {
                setChangingOrder(false);
              }}
            >
              Cancel
            </button>
            {orderId ? (
              <button
                type="button"
                className={orderStyles.linkButton}
                onClick={() => {
                  setChangingOrder(false);
                  write({ orderId: null, selected: null, page: null });
                }}
              >
                Show all orders
              </button>
            ) : null}
          </div>
        </div>
      ) : order.data ? (
        <OrderBar
          order={order.data}
          orderHref={canOpenOrders ? `/orders/${order.data.id}` : undefined}
          action={
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setChangingOrder(true);
              }}
            >
              Change order
            </button>
          }
        />
      ) : (
        <section className={styles.orderBar} aria-label="Order">
          <p className={styles.orderBarNumber}>
            <LayersIcon size={24} />
            All orders
          </p>
          <p className={`${styles.orderBarItem} ${styles.orderBarEmpty}`}>
            {order.isError
              ? describeApiError(order.error, 'The order could not be loaded')
              : 'Choose an order to see its operations table'}
          </p>
          <div className={styles.orderBarAction}>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setChangingOrder(true);
              }}
            >
              Select order
            </button>
          </div>
        </section>
      )}

      <div className={orderStyles.toolbarRow}>
        <ListToolbar
          search={list.state.search}
          onSearch={list.setSearch}
          searchLabel={
            allOrders
              ? 'Search file number, expense type, B/L or customer'
              : 'Search file number or expense type'
          }
          filters={filters}
          filterTitle="Filter operations"
          trailing={
            <div className={orderStyles.toolbarTrailing}>
              <DateRangeButton
                value={range}
                subject="Operation"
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
                  Sort operations
                </label>
                <select
                  id={ids.sort}
                  className={orderStyles.sortSelect}
                  value={sortOption.value}
                  onChange={(event) => {
                    const [sort = 'operationDate', direction = 'desc'] =
                      event.target.value.split(':');
                    const isDefault = sort === 'operationDate' && direction === 'desc';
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
          {operations.total === null
            ? ''
            : `${String(operations.total)} ${operations.total === 1 ? 'operation' : 'operations'}`}
        </p>
      </div>

      <Notice
        message={
          operations.error
            ? {
                tone: 'error',
                text: describeApiError(operations.error, 'The operations could not be loaded'),
              }
            : null
        }
      />

      <div
        className={`${orderStyles.listLayout}${selectedId ? ` ${orderStyles.listLayoutWithPreview}` : ''}`}
      >
        <section className={`panel ${orderStyles.tableCard}`} aria-labelledby={ids.heading}>
          <h2 id={ids.heading} className="visually-hidden">
            {order.data
              ? `Operations of order ${order.data.orderNumber}`
              : 'Operations of all orders'}
          </h2>
          <ScrollArea className={styles.tableScroll}>
            <table
              className={`data-table ${styles.operationsTable}`}
              aria-busy={operations.fetching}
            >
              <thead>
                <tr>
                  <th scope="col">
                    <span className={orderStyles.notMobile}>File No.</span>
                    <span className={orderStyles.mobileOnly}>
                      File No.
                      <br />
                      Type
                    </span>
                  </th>
                  <th scope="col" className={orderStyles.notMobile}>
                    Type
                  </th>
                  {allOrders ? (
                    <th scope="col" className={orderStyles.desktopOnly}>
                      Order
                    </th>
                  ) : null}
                  <th scope="col">
                    <span className={orderStyles.notMobile}>Operation Date</span>
                    <span className={orderStyles.mobileOnly}>
                      Operation Date
                      <br />
                      Expense Type
                    </span>
                  </th>
                  <th scope="col" className={orderStyles.notMobile}>
                    Expense Type
                  </th>
                  <th scope="col" className={`${orderStyles.desktopOnly} ${styles.amountCell}`}>
                    Original Amount
                  </th>
                  <th scope="col" className={`${orderStyles.desktopOnly} ${styles.amountCell}`}>
                    Converted USD
                  </th>
                  <th scope="col" className={styles.compactOnly}>
                    Amount
                    <span className={orderStyles.mobileOnly}>
                      <br />
                      Status
                    </span>
                  </th>
                  <th scope="col">Documents</th>
                  <th scope="col" className={orderStyles.notMobile}>
                    Status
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
                {operations.items.length === 0 ? (
                  <tr>
                    <td colSpan={12} className={orderStyles.emptyCell}>
                      {operations.fetching
                        ? 'Loading…'
                        : list.state.search || filters.count > 0 || range
                          ? 'No operation matches these filters.'
                          : order.data
                            ? `Order ${order.data.orderNumber} has no operations yet.`
                            : 'No operations yet.'}
                    </td>
                  </tr>
                ) : (
                  operations.items.map((operation) => {
                    const selected = operation.id === selectedId;
                    return (
                      <tr
                        key={operation.id}
                        className={`${orderStyles.clickableRow}${selected ? ' is-selected' : ''}`}
                        onClick={(event) => {
                          if ((event.target as Element).closest('a, button')) return;
                          select(operation);
                        }}
                      >
                        <td>
                          <button
                            type="button"
                            className={styles.fileNumberButton}
                            aria-current={selected ? 'true' : undefined}
                            onClick={() => {
                              select(operation);
                            }}
                          >
                            {operation.fileNumber}
                          </button>
                          <span
                            className={`${orderStyles.mobileOnly} ${orderStyles.secondaryLine}`}
                          >
                            {OPERATION_TYPE_LABELS[operation.operationType]}
                          </span>
                        </td>
                        <td className={orderStyles.notMobile}>
                          {OPERATION_TYPE_LABELS[operation.operationType]}
                        </td>
                        {allOrders ? (
                          <td className={orderStyles.desktopOnly}>
                            <span className={styles.stack}>
                              <span>{operation.order.orderNumber}</span>
                              <span className={styles.secondary}>
                                {operation.customer.companyName}
                              </span>
                            </span>
                          </td>
                        ) : null}
                        <td className={orderStyles.dateCell}>
                          {formatDate(operation.operationDate)}
                          <span
                            className={`${orderStyles.mobileOnly} ${orderStyles.secondaryLine}`}
                          >
                            {operation.expenseType.name}
                          </span>
                        </td>
                        <td className={orderStyles.notMobile}>{operation.expenseType.name}</td>
                        <td className={`${orderStyles.desktopOnly} ${styles.amountCell}`}>
                          {formatDjf(operation.amountDjf)}
                        </td>
                        <td className={`${orderStyles.desktopOnly} ${styles.amountCell}`}>
                          {formatUsdCents(operation.amountUsd)}
                        </td>
                        <td className={styles.compactOnly}>
                          <span className={styles.stack}>
                            <span className={styles.amountLine}>
                              {formatDjf(operation.amountDjf)}
                            </span>
                            <span className={styles.amountLine}>
                              {formatUsdCents(operation.amountUsd)}
                            </span>
                            <span className={orderStyles.mobileOnly}>
                              <span
                                className={`${styles.stateBadge}${operation.version > 1 ? ` ${styles.stateCorrected}` : ''}`}
                                title={operationStateLabel(operation.version)}
                              >
                                {operation.version > 1 ? `v${String(operation.version)}` : 'Posted'}
                                <span className="visually-hidden">
                                  {operation.version > 1 ? ' (corrected)' : ''}
                                </span>
                              </span>
                            </span>
                          </span>
                        </td>
                        <td>
                          <span className={styles.stack}>
                            <span className={styles.docSummary}>
                              <FileIcon size={18} />
                              {documentCountText(operation.documents)}
                            </span>
                            {operation.documents.invoiceReady ? (
                              <span className={`${styles.docNote} ${styles.docReady}`}>
                                <CheckCircleSolidIcon size={16} />
                                Invoice PDF ready
                              </span>
                            ) : (
                              <span className={`${styles.docNote} ${styles.docMissingNote}`}>
                                <AlertCircleIcon size={16} />
                                Invoice PDF missing
                              </span>
                            )}
                          </span>
                        </td>
                        <td className={orderStyles.notMobile}>
                          <span
                            className={`${styles.stateBadge}${operation.version > 1 ? ` ${styles.stateCorrected}` : ''}`}
                          >
                            {operationStateLabel(operation.version)}
                          </span>
                        </td>
                        <td className={orderStyles.desktopOnly}>
                          {operation.createdBy.displayName}
                        </td>
                        <td className={`${orderStyles.chevronCell} ${orderStyles.notMobile}`}>
                          <Link
                            href={`/operations/${operation.id}`}
                            className={orderStyles.chevronLink}
                            aria-label={`Open operation ${operation.fileNumber}`}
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
          {operations.total !== null && operations.total > 0 ? (
            <Pagination
              page={operations.page}
              pageSize={operations.pageSize}
              total={operations.total}
              noun="operations"
              onPage={list.setPage}
              onPageSize={list.setPageSize}
            />
          ) : null}
        </section>

        {selectedId && !mobile ? (
          <div ref={detail.ref}>
            <OperationPreview
              operationId={selectedId}
              onClose={() => {
                write({ selected: null });
              }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The selected operation below (desktop) or beside (tablet) the list. */
function OperationPreview({
  operationId,
  onClose,
}: {
  readonly operationId: string;
  readonly onClose: () => void;
}) {
  const operation = useOperation(operationId);
  const session = useSession();
  const ids = { title: useId(), summary: useId(), effect: useId(), documents: useId() };
  if (operation.isPending) {
    return (
      <section className={`panel ${styles.preview}`} aria-busy="true">
        <p className="helper-text">Loading the operation…</p>
      </section>
    );
  }
  if (operation.isError) {
    return (
      <section className={`panel ${styles.preview}`}>
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(operation.error, 'The operation could not be loaded'),
          }}
        />
      </section>
    );
  }
  const data = operation.data;
  return (
    <section className={`panel ${styles.preview}`} aria-labelledby={ids.title}>
      <div className={styles.previewHeader}>
        <h2 id={ids.title}>{data.fileNumber}</h2>
        <span
          className={`${styles.stateBadge}${data.version > 1 ? ` ${styles.stateCorrected}` : ''}`}
        >
          {operationStateLabel(data.version)}
        </span>
        <p className={styles.previewMeta}>{OPERATION_TYPE_LABELS[data.operationType]}</p>
        <p className={styles.previewMeta}>
          Order: <strong>{data.order.orderNumber}</strong>
        </p>
        <button
          type="button"
          className={`${orderStyles.closeButton} ${styles.orderBarAction}`}
          aria-label="Close the operation summary"
          onClick={onClose}
        >
          <CloseIcon size={22} />
        </button>
      </div>
      <div className={styles.previewGrid}>
        <section aria-labelledby={ids.summary}>
          <h3 id={ids.summary} className={styles.panelTitle}>
            Operation summary
          </h3>
          <OperationSummaryList operation={data} />
        </section>
        <section aria-labelledby={ids.effect}>
          <h3 id={ids.effect} className={styles.panelTitle}>
            Status effect
          </h3>
          <StatusEffectBox operation={data} />
        </section>
        <DocumentsTable operation={data} headingId={ids.documents} />
      </div>
      <div className={styles.previewActions}>
        <Link href={`/operations/${data.id}`} className="button button-secondary">
          <ExternalLinkIcon size={20} />
          View operation
        </Link>
        {session.permissions.includes('audit.view') ? (
          <Link
            href={`/admin/audit?entityType=operation&entityId=${data.id}`}
            className="button button-secondary"
          >
            View audit history
          </Link>
        ) : null}
      </div>
    </section>
  );
}
