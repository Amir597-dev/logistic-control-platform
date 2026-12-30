'use client';

import {
  DOCUMENT_CATEGORY_LABELS,
  OPERATION_TYPE_LABELS,
  type OperationDetail,
} from '@lcs/contracts';
import Link from 'next/link';
import { useId, useState } from 'react';

import {
  BuildingIcon,
  CheckCircleSolidIcon,
  ChevronLeftIcon,
  ClockIcon,
  ContainerIcon,
  ExternalLinkIcon,
  InfoIcon,
} from '../../../components/icons';
import { showToast } from '../../../components/toast/toast-store';
import { Notice } from '../../../components/records/notice';
import { OrderStatusBadge } from '../../../components/status-badge';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate, formatDateTime, formatDecimal, rateText } from '../../../lib/format';
import { useHasPermission, useSession } from '../../../lib/session/session-provider';
import orderStyles from '../orders/orders.module.css';
import { CorrectionDialog } from './correction-dialog';
import {
  documentContentUrl,
  formatDjf,
  formatFileSize,
  formatUsdCents,
  operationStateLabel,
} from './operation-display';
import {
  DocumentsTable,
  OperationTimeline,
  StatusEffectBox,
  useOperation,
} from './operation-parts';
import styles from './operations.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

/** Operation detail page (approved "Operation detail" templates). */
export function OperationDetailScreen({ operationId }: { readonly operationId: string }) {
  const operation = useOperation(operationId);

  if (operation.isPending) {
    return (
      <div className="page-container">
        <p className="helper-text" role="status">
          Loading the operation…
        </p>
      </div>
    );
  }
  if (operation.isError) {
    return (
      <div className="page-container">
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(operation.error, 'The operation could not be loaded'),
          }}
        />
        <Link href="/operations">Back to operations</Link>
      </div>
    );
  }
  return <OperationDetailView operation={operation.data} />;
}

function OperationDetailView({ operation }: { readonly operation: OperationDetail }) {
  const session = useSession();
  const canCorrect = useHasPermission('operations.correct');
  const canOpenOrders =
    session.modules.includes('orders') && session.permissions.includes('orders.view');
  const canAudit = session.permissions.includes('audit.view');
  const [correcting, setCorrecting] = useState(false);
  const ids = {
    summary: useId(),
    effect: useId(),
    documents: useId(),
    policy: useId(),
    versions: useId(),
    replaced: useId(),
  };
  const backHref = `/operations?orderId=${operation.order.id}&selected=${operation.id}`;
  const auditHref = `/admin/audit?entityType=operation&entityId=${operation.id}`;

  return (
    <div className="page-container">
      <nav aria-label="Breadcrumb" className={orderStyles.breadcrumb}>
        <ol>
          <li>
            <Link href="/operations">Operations</Link>
          </li>
          <li aria-current="page">{operation.fileNumber}</li>
        </ol>
      </nav>
      <header className={styles.detailHeader}>
        <div className={orderStyles.listTitleBlock}>
          <h1>Operation {operation.fileNumber}</h1>
          <p className={orderStyles.subtitle}>Posted operation details, documents and history</p>
        </div>
        <div className={styles.detailHeaderActions}>
          <Link href={backHref} className="button button-secondary">
            <ChevronLeftIcon size={20} />
            Back to operations
          </Link>
          {canCorrect ? (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setCorrecting(true);
              }}
            >
              Correct operation
            </button>
          ) : null}
        </div>
      </header>

      <section className={styles.orderBar} aria-label="Operation">
        <p className={styles.orderBarNumber}>
          <ContainerIcon size={24} />
          {operation.fileNumber}
        </p>
        <span
          className={`${styles.stateBadge}${operation.version > 1 ? ` ${styles.stateCorrected}` : ''}`}
        >
          {operationStateLabel(operation.version)}
        </span>
        <p className={styles.orderBarItem}>{OPERATION_TYPE_LABELS[operation.operationType]}</p>
        <p className={styles.orderBarItem}>
          Order:&nbsp;
          {canOpenOrders ? (
            <Link href={`/orders/${operation.order.id}`}>
              <strong>{operation.order.orderNumber}</strong>
            </Link>
          ) : (
            <strong>{operation.order.orderNumber}</strong>
          )}
        </p>
        <p className={styles.orderBarItem}>
          <BuildingIcon size={22} />
          {operation.order.customer.companyName}
        </p>
        <OrderStatusBadge status={operation.order.status} />
      </section>

      <p className={styles.infoBanner}>
        <InfoIcon size={24} />
        <span>
          <strong>Posted operations</strong> cannot be edited directly. Authorized corrections
          create a new version and preserve the File Number and prior values.
        </span>
      </p>

      <div className={styles.detailGrid}>
        <div>
          <section className={styles.detailBlock} aria-labelledby={ids.summary}>
            <h2 id={ids.summary} className={styles.panelTitle}>
              Operation summary
            </h2>
            <OperationSummaryList operation={operation} />
          </section>
          <section className={styles.detailBlock} aria-labelledby={ids.effect}>
            <h2 id={ids.effect} className={styles.panelTitle}>
              Status effect
            </h2>
            <StatusEffectBox operation={operation} />
          </section>
        </div>

        <DocumentsTable operation={operation} headingId={ids.documents} />

        <div>
          <div className={styles.detailBlock}>
            <OperationTimeline operation={operation} />
            {canAudit ? (
              <Link href={auditHref} className={orderStyles.linkButton}>
                View full audit history
              </Link>
            ) : null}
          </div>
          <section className={styles.detailBlock} aria-labelledby={ids.policy}>
            <h2 id={ids.policy} className={styles.panelTitle}>
              Correction policy
            </h2>
            <ul className={styles.policy}>
              {[
                'A reason is required for any correction.',
                'Only authorized users can create a correction.',
                'Only the cost details, Free Time and remarks change; the saved rate is kept.',
                'Original operation values and files are preserved.',
                'Every correction is a new version and is fully audited.',
              ].map((rule) => (
                <li key={rule}>
                  <CheckCircleSolidIcon size={20} />
                  {rule}
                </li>
              ))}
            </ul>
            {canCorrect ? (
              <button
                type="button"
                className={`button button-secondary ${styles.fullWidth}`}
                onClick={() => {
                  setCorrecting(true);
                }}
              >
                <ExternalLinkIcon size={20} />
                Correct operation
              </button>
            ) : null}
          </section>
        </div>
      </div>

      <section className={styles.versionsSection} aria-labelledby={ids.versions}>
        <h2 id={ids.versions} className={styles.panelTitle}>
          Versions
        </h2>
        <ScrollArea className={styles.tableScroll}>
          <table className="data-table">
            <caption className="visually-hidden">
              Versions of operation {operation.fileNumber}
            </caption>
            <thead>
              <tr>
                <th scope="col">Version</th>
                <th scope="col">Supplier reference</th>
                <th scope="col">Paid to</th>
                <th scope="col" className={styles.amountCell}>
                  Quantity
                </th>
                <th scope="col" className={styles.amountCell}>
                  Unit cost
                </th>
                <th scope="col" className={styles.amountCell}>
                  Amount
                </th>
                <th scope="col" className={styles.amountCell}>
                  Converted USD
                </th>
                <th scope="col">Free Time</th>
                <th scope="col">Remarks</th>
                <th scope="col">Reason</th>
                <th scope="col">Saved</th>
              </tr>
            </thead>
            <tbody>
              {[...operation.versions].reverse().map((version) => (
                <tr
                  key={version.version}
                  className={version.version === operation.version ? 'is-selected' : undefined}
                >
                  <td>
                    v{version.version}
                    {version.version === operation.version ? ' (current)' : ''}
                  </td>
                  <td className={styles.longText}>{version.supplierReference ?? '—'}</td>
                  <td className={styles.longText}>{version.paidTo ?? '—'}</td>
                  <td className={styles.amountCell}>{formatDecimal(version.quantity, 0)}</td>
                  <td className={styles.amountCell}>{formatDjf(version.unitCostDjf)}</td>
                  <td className={styles.amountCell}>{formatDjf(version.amountDjf)}</td>
                  <td className={styles.amountCell}>{formatUsdCents(version.amountUsd)}</td>
                  <td>
                    {version.freeTimeDays === null ? '—' : `${String(version.freeTimeDays)} days`}
                  </td>
                  <td>{version.remarks ?? '—'}</td>
                  <td>{version.reason ?? 'Posted'}</td>
                  <td>
                    {formatDateTime(version.createdAt)} · {version.createdBy.displayName}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollArea>
      </section>

      {operation.documentHistory.length > 0 ? (
        <section className={styles.versionsSection} aria-labelledby={ids.replaced}>
          <h2 id={ids.replaced} className={styles.panelTitle}>
            Replaced documents
          </h2>
          <ScrollArea className={styles.tableScroll}>
            <table className={`data-table ${styles.replacedTable}`}>
              <caption className="visually-hidden">Documents replaced by corrections</caption>
              <thead>
                <tr>
                  <th scope="col">Document</th>
                  <th scope="col">File</th>
                  <th scope="col">Uploaded</th>
                  <th scope="col">Replaced</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {operation.documentHistory.map((document) => (
                  <tr key={document.id}>
                    <td>{DOCUMENT_CATEGORY_LABELS[document.category]}</td>
                    <td className={styles.docFile}>
                      <span className={styles.fileLine}>
                        <span className={styles.fileName} title={document.fileName}>
                          {document.fileName}
                        </span>
                        <span className={styles.secondary}>
                          ({formatFileSize(document.sizeBytes)})
                        </span>
                      </span>
                    </td>
                    <td>
                      {formatDateTime(document.uploadedAt)} · {document.uploadedBy.displayName}
                    </td>
                    <td>
                      <ClockIcon size={16} /> {formatDateTime(document.replacedAt)}
                    </td>
                    <td>
                      <a
                        className={`button button-secondary ${styles.smallButton}`}
                        href={documentContentUrl(operation.id, document.id)}
                        download={document.fileName}
                      >
                        Download
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollArea>
        </section>
      ) : null}

      {canCorrect ? (
        <CorrectionDialog
          operation={operation}
          open={correcting}
          onClose={() => {
            setCorrecting(false);
          }}
          onCorrected={(updated) => {
            setCorrecting(false);
            showToast({
              tone: 'success',
              text: `Correction v${String(updated.version)} was saved.`,
            });
          }}
        />
      ) : null}
    </div>
  );
}

/** Operation date, expense, cost details, amounts, rate, people and remarks. */
export function OperationSummaryList({ operation }: { readonly operation: OperationDetail }) {
  return (
    <dl className={styles.summary}>
      <SummaryRow label="Operation date" value={formatDate(operation.operationDate)} />
      <SummaryRow label="Expense Type" value={operation.expenseType.name} />
      {operation.freeTimeDays !== null ? (
        <SummaryRow label="Free Time" value={`${String(operation.freeTimeDays)} days`} />
      ) : null}
      <SummaryRow label="Supplier reference" value={operation.supplierReference ?? '—'} />
      <SummaryRow label="Paid to" value={operation.paidTo ?? '—'} />
      <SummaryRow label="Quantity" value={formatDecimal(operation.quantity, 0)} />
      <SummaryRow label="Unit cost" value={formatDjf(operation.unitCostDjf)} />
      <SummaryRow label="Amount" value={formatDjf(operation.amountDjf)} />
      <SummaryRow
        label="Saved rate"
        value={`${rateText('DJF', operation.unitsPerUsd)} (from ${formatDate(operation.rateEffectiveDate)})`}
      />
      <SummaryRow label="Converted USD" value={formatUsdCents(operation.amountUsd)} />
      <SummaryRow label="Paid by" value={operation.paidBy.fullName} />
      <SummaryRow label="Created by" value={operation.createdBy.displayName} />
      <SummaryRow label="Remarks" value={operation.remarks ?? '—'} />
    </dl>
  );
}

function SummaryRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div>
      <dt>{label}:</dt>
      <dd>{value}</dd>
    </div>
  );
}
