'use client';

import {
  acceptsOperations,
  OPERATION_TYPE_LABELS,
  type OperationSummary,
  OperationSummarySchema,
  type OrderStatus,
} from '@lcs/contracts';
import Link from 'next/link';
import { useId } from 'react';

import { PlusIcon } from '../../../components/icons';
import { Notice } from '../../../components/records/notice';
import { useRecordList } from '../../../components/records/use-record-list';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate } from '../../../lib/format';
import { useHasPermission, useSession } from '../../../lib/session/session-provider';
import {
  documentCountText,
  formatDjf,
  formatUsdCents,
  OPERATIONS_PATH,
  operationStateLabel,
} from './operation-display';
import styles from './operations.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

const MAX_ROWS = 100;

/**
 * The operations table under an order (spec OPS 01, section 5.3: "the order
 * detail page displays all related operations in a table"). Shown when the
 * operations module is on and the user may read operations.
 */
export function OrderOperationsSection({
  orderId,
  orderNumber,
  status,
}: {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly status: OrderStatus;
}) {
  const session = useSession();
  const canView =
    session.modules.includes('operations') && session.permissions.includes('operations.view');
  if (!canView) return null;
  return <OperationsTable orderId={orderId} orderNumber={orderNumber} status={status} />;
}

function OperationsTable({
  orderId,
  orderNumber,
  status,
}: {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly status: OrderStatus;
}) {
  const headingId = useId();
  const canManage = useHasPermission('operations.manage');
  const operations = useRecordList<OperationSummary>({
    path: OPERATIONS_PATH,
    schema: OperationSummarySchema,
    params: { orderId, sort: 'operationDate', order: 'asc' },
    page: 1,
    pageSize: MAX_ROWS,
    loadMore: false,
  });
  const total = operations.total ?? 0;

  return (
    <section aria-labelledby={headingId}>
      <div className={styles.packageHeader}>
        <h2 id={headingId}>Operations ({operations.total === null ? '…' : String(total)})</h2>
        {canManage && acceptsOperations(status) ? (
          <>
            <Link
              href={`/operations/quick?orderId=${orderId}`}
              className={`button button-primary ${styles.smallButton}`}
            >
              <PlusIcon size={18} />
              Quick payment
            </Link>
            <Link
              href={`/operations/new?orderId=${orderId}`}
              className={`button button-secondary ${styles.smallButton}`}
            >
              <PlusIcon size={18} />
              New operation
            </Link>
          </>
        ) : null}
        <Link href={`/operations?orderId=${orderId}`} className={styles.smallButton}>
          Open in Operations
        </Link>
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
      {operations.items.length === 0 ? (
        <p className={styles.mutedText}>
          {operations.fetching ? 'Loading…' : `Order ${orderNumber} has no operations yet.`}
        </p>
      ) : (
        <ScrollArea className={styles.tableScroll}>
          <table className="data-table">
            <caption className="visually-hidden">Operations of order {orderNumber}</caption>
            <thead>
              <tr>
                <th scope="col">File No.</th>
                <th scope="col">Type</th>
                <th scope="col">Date</th>
                <th scope="col">Expense Type</th>
                <th scope="col" className={styles.amountCell}>
                  Amount
                </th>
                <th scope="col" className={styles.amountCell}>
                  USD
                </th>
                <th scope="col">Documents</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {operations.items.map((operation) => (
                <tr key={operation.id}>
                  <td>
                    <Link href={`/operations/${operation.id}`} className={styles.fileNumber}>
                      {operation.fileNumber}
                    </Link>
                  </td>
                  <td>{OPERATION_TYPE_LABELS[operation.operationType]}</td>
                  <td>{formatDate(operation.operationDate)}</td>
                  <td>{operation.expenseType.name}</td>
                  <td className={styles.amountCell}>{formatDjf(operation.amountDjf)}</td>
                  <td className={styles.amountCell}>{formatUsdCents(operation.amountUsd)}</td>
                  <td>{documentCountText(operation.documents)}</td>
                  <td>
                    <span
                      className={`${styles.stateBadge}${operation.version > 1 ? ` ${styles.stateCorrected}` : ''}`}
                    >
                      {operationStateLabel(operation.version)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollArea>
      )}
      {total > MAX_ROWS ? (
        <p className={styles.mutedText}>
          Showing the first {MAX_ROWS}. <Link href={`/operations?orderId=${orderId}`}>See all</Link>
        </p>
      ) : null}
    </section>
  );
}
