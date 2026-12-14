'use client';

import {
  EXPENSE_SCOPE_LABELS,
  type LedgerEntryDetail,
  OPERATION_TYPE_LABELS,
  ORDER_CHARGE_LABELS,
  PAYMENT_METHOD_LABELS,
  REVERSAL_REASON_LABELS,
} from '@lcs/contracts';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import {
  CheckCircleSolidIcon,
  ClockIcon,
  CoinsIcon,
  DownloadIcon,
  FileIcon,
  InfoIcon,
  LayersIcon,
  UndoIcon,
} from '../../../components/icons';
import { Notice } from '../../../components/records/notice';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate, formatDateTime, formatDecimal } from '../../../lib/format';
import { useSession } from '../../../lib/session/session-provider';
import styles from './finance.module.css';
import {
  formatMoney,
  formatSignedUsd,
  formatUsd,
  isNegative,
  isNegativeBalance,
  LEDGER_PATH,
  LEDGER_ROUTE,
  rateText,
} from './finance-display';
import { Breadcrumb, InfoNote, LedgerStatusBadge, Pairs, useLedgerEntry } from './finance-parts';

/** Transaction detail (approved "Transaction detail" templates). */
export function EntryDetailScreen({ entryId }: { readonly entryId: string }) {
  const entry = useLedgerEntry(entryId);
  if (entry.isPending) {
    return (
      <div className="page-container" aria-busy="true">
        <p className="helper-text">Loading the transaction…</p>
      </div>
    );
  }
  if (entry.isError) {
    return (
      <div className="page-container">
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(entry.error, 'The transaction could not be loaded'),
          }}
        />
      </div>
    );
  }
  return <EntryDetail entry={entry.data} />;
}

function EntryDetail({ entry }: { readonly entry: LedgerEntryDetail }) {
  const params = useSearchParams();
  const session = useSession();
  const canReverse = session.permissions.includes('finance.reverse');
  const canAudit = session.permissions.includes('audit.view');
  const documentUrl = `/api/v1${LEDGER_PATH}/${entry.id}/document/content`;
  const accountLink = `${LEDGER_ROUTE}?${entry.account.accountType === 'CUSTOMER' ? 'customerId' : 'employeeId'}=${entry.account.id}`;

  return (
    <div className="page-container">
      <Breadcrumb
        items={[
          { label: 'Finance', href: LEDGER_ROUTE },
          { label: 'Ledger', href: LEDGER_ROUTE },
          { label: entry.number },
        ]}
      />
      <header className={styles.pageHeader}>
        <div className={styles.titleLine}>
          <h1>Transaction {entry.number}</h1>
          <LedgerStatusBadge status={entry.status} />
          <span className={styles.titleNote}>Immutable ledger entry.</span>
        </div>
        <div className={styles.headerActions}>
          {entry.document ? (
            <a href={documentUrl} className="button button-secondary">
              <DownloadIcon size={22} />
              Download document
            </a>
          ) : null}
          {canAudit ? (
            <Link
              href={`/admin/audit?entityType=ledger-transaction&entityId=${entry.id}`}
              className="button button-secondary"
            >
              <ClockIcon size={22} />
              View audit
            </Link>
          ) : null}
          {canReverse && entry.reversible ? (
            <Link
              href={`${LEDGER_ROUTE}/${entry.id}/reverse`}
              className={`button ${styles.dangerOutline}`}
            >
              <UndoIcon size={22} />
              Reverse transaction
            </Link>
          ) : null}
        </div>
      </header>

      {params.get('posted') === '1' ? (
        <Notice message={{ tone: 'success', text: `${entry.number} was posted to the ledger.` }} />
      ) : null}
      {params.get('reversed') === '1' && entry.reversal ? (
        <Notice
          message={{
            tone: 'success',
            text: `${entry.number} was reversed by ${entry.reversal.number}.`,
          }}
        />
      ) : null}

      <p className={styles.banner}>
        <InfoIcon size={24} />
        Posted transactions cannot be edited or deleted; corrections create a linked reversal and
        both records remain visible.
      </p>

      <div className={styles.detailLayout}>
        <div className={styles.detailMain}>
          <section className={`panel ${styles.formSection}`} aria-label="Transaction detail">
            <h2 className={styles.blockTitle}>
              <FileIcon size={24} />
              Transaction detail
            </h2>
            <div className={styles.twoColumns}>
              <Pairs
                rows={[
                  [
                    'Account:',
                    <Link key="account" href={accountLink}>
                      {entry.account.name} — {entry.account.code}
                    </Link>,
                  ],
                  ['Transaction:', entry.typeLabel],
                  ['Transaction date:', formatDate(entry.transactionDate)],
                  entry.paymentMethod
                    ? ['Payment method:', PAYMENT_METHOD_LABELS[entry.paymentMethod]]
                    : null,
                  entry.bankReference ? ['Bank reference:', entry.bankReference] : null,
                ]}
              />
              <Pairs
                rows={[
                  ['Posted by:', entry.postedBy.displayName],
                  ['Posted date:', formatDateTime(entry.postedAt)],
                  [
                    'Origin:',
                    entry.automatic ? 'Posted automatically by its source' : 'Finance screen',
                  ],
                ]}
              />
            </div>
          </section>

          <section className={`panel ${styles.formSection}`} aria-label="Context">
            <h2 className={styles.blockTitle}>
              <LayersIcon size={24} />
              Context
            </h2>
            <Pairs
              rows={[
                entry.order
                  ? [
                      'Order:',
                      <Link key="order" href={`/orders/${entry.order.id}`}>
                        {entry.order.orderNumber}
                      </Link>,
                    ]
                  : null,
                entry.operation
                  ? [
                      'Operation:',
                      <Link key="operation" href={`/operations/${entry.operation.id}`}>
                        {entry.operation.fileNumber} —{' '}
                        {OPERATION_TYPE_LABELS[entry.operation.operationType]}
                        {entry.operation.version
                          ? ` (version ${String(entry.operation.version)})`
                          : ''}
                      </Link>,
                    ]
                  : null,
                entry.orderCharge
                  ? [
                      'Charge:',
                      `${ORDER_CHARGE_LABELS[entry.orderCharge.kind].name}: ${formatDecimal(entry.orderCharge.quantity, 0)} × ${formatUsd(entry.orderCharge.rateUsd)}`,
                    ]
                  : null,
                entry.expenseScope ? ['Scope:', EXPENSE_SCOPE_LABELS[entry.expenseScope]] : null,
                entry.expenseType ? ['Expense type:', entry.expenseType.name] : null,
                entry.remarks
                  ? [entry.kind === 'EXPENSE' ? 'Reason:' : 'Remarks:', entry.remarks]
                  : null,
                entry.invoicePayment
                  ? [
                      'Invoice payment:',
                      <Link
                        key="invoice"
                        href={`/finance/invoices/${entry.invoicePayment.invoiceId}`}
                      >
                        {entry.invoicePayment.number} on {entry.invoicePayment.invoiceNumber}
                      </Link>,
                    ]
                  : null,
                entry.reverses
                  ? [
                      'Reverses:',
                      <Link key="reverses" href={`${LEDGER_ROUTE}/${entry.reverses.id}`}>
                        {entry.reverses.number} ({entry.reverses.typeLabel})
                      </Link>,
                    ]
                  : null,
                entry.reversalReason
                  ? ['Reversal reason:', REVERSAL_REASON_LABELS[entry.reversalReason]]
                  : null,
                entry.reversalExplanation ? ['Explanation:', entry.reversalExplanation] : null,
              ]}
            />
          </section>

          <section className={`panel ${styles.formSection}`} aria-label="Currency and amount">
            <h2 className={styles.blockTitle}>
              <CoinsIcon size={24} />
              Currency and amount
            </h2>
            <div className={styles.amountRow}>
              <div>
                <span className={styles.factLabel}>Original amount</span>
                <strong className={styles.bigValue}>
                  {formatMoney(entry.currency, entry.amount)}
                </strong>
              </div>
              <div>
                <span className={styles.factLabel}>Exchange-rate snapshot (locked)</span>
                <strong>{rateText(entry.currency, entry.unitsPerUsd)}</strong>
                {entry.rate.effectiveDate ? (
                  <span className={styles.secondary}>
                    Effective date: {formatDate(entry.rate.effectiveDate)} · Set by{' '}
                    {entry.rate.recordedBy}
                  </span>
                ) : null}
              </div>
              <div
                className={`${styles.convertedTile} ${isNegative(entry.signedUsd) ? styles.tileNegative : styles.tilePositive}`}
              >
                <span className={styles.factLabel}>Converted value</span>
                <strong>{formatSignedUsd(entry.signedUsd)}</strong>
              </div>
            </div>
          </section>

          <section className={`panel ${styles.formSection}`} aria-label="Supporting document">
            <div className={styles.docHeader}>
              <h2 className={styles.blockTitle}>
                <FileIcon size={24} />
                Supporting document
              </h2>
              {entry.document ? (
                <>
                  <a href={`${documentUrl}?disposition=inline`} target="_blank" rel="noopener">
                    {entry.document.fileName}
                  </a>
                  <span className="status status-completed">Validated</span>
                </>
              ) : null}
            </div>
            {entry.document ? (
              entry.document.contentType === 'application/pdf' ? (
                <div className={styles.docCard}>
                  <FileIcon size={36} />
                  <div>
                    <p className={styles.docName}>{entry.document.fileName}</p>
                    <p className={styles.secondary}>
                      PDF · uploaded {formatDateTime(entry.document.uploadedAt)}
                    </p>
                  </div>
                  <a
                    href={`${documentUrl}?disposition=inline`}
                    target="_blank"
                    rel="noopener"
                    className="button button-secondary"
                  >
                    Open
                  </a>
                  <a href={documentUrl} className="button button-secondary">
                    <DownloadIcon size={20} />
                    Download
                  </a>
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- a private file streamed by the API
                <img
                  className={styles.docImage}
                  src={`${documentUrl}?disposition=inline`}
                  alt={entry.document.fileName}
                />
              )
            ) : (
              <p className={styles.secondary}>
                {entry.automatic
                  ? 'Posted automatically: the documents are on its order or operation.'
                  : 'No document was attached.'}
              </p>
            )}
          </section>
        </div>

        <aside className={styles.detailSide}>
          <section className={`panel ${styles.formSection}`} aria-label="Balance impact">
            <h2 className={styles.blockTitle}>
              <LayersIcon size={24} />
              Balance impact
            </h2>
            <dl className={styles.resultRows}>
              <div>
                <dt>Balance before:</dt>
                <dd>{formatUsd(entry.balance.before)}</dd>
              </div>
              <div>
                <dt>Change:</dt>
                <dd className={isNegative(entry.signedUsd) ? styles.negative : styles.positive}>
                  {formatSignedUsd(entry.signedUsd)}
                </dd>
              </div>
              <div>
                <dt>Balance after:</dt>
                <dd>
                  <span
                    className={
                      isNegativeBalance(entry.balance.after)
                        ? `${styles.valueChip} ${styles.chipNegative}`
                        : styles.afterChip
                    }
                  >
                    {formatUsd(entry.balance.after)}
                  </span>
                </dd>
              </div>
            </dl>
            <p className={styles.secondary}>
              Current balance: {formatUsd(entry.accountBalanceUsd)}
            </p>
          </section>

          <section className={`panel ${styles.formSection}`} aria-label="Audit trail">
            <h2 className={styles.blockTitle}>
              <ClockIcon size={24} />
              Audit trail
            </h2>
            <ol className={styles.timeline}>
              <li>
                <CheckCircleSolidIcon size={22} />
                <div>
                  <p className={styles.timelineTitle}>
                    Posted <span>{formatDateTime(entry.postedAt)}</span>
                  </p>
                  <p>
                    Transaction {entry.number} was posted to the ledger by{' '}
                    {entry.postedBy.displayName}.
                  </p>
                </div>
              </li>
              <li>
                <CheckCircleSolidIcon size={22} />
                <div>
                  <p className={styles.timelineTitle}>Rate snapshot locked</p>
                  <p>
                    {entry.currency === 'USD'
                      ? 'US dollars: rate 1.'
                      : `Exchange rate ${rateText(entry.currency, entry.unitsPerUsd)} was locked${entry.rate.effectiveDate ? ` (effective ${formatDate(entry.rate.effectiveDate)}, set by ${entry.rate.recordedBy ?? ''})` : ''}.`}
                  </p>
                </div>
              </li>
              <li>
                <CheckCircleSolidIcon size={22} />
                <div>
                  <p className={styles.timelineTitle}>Balance recalculated</p>
                  <p>
                    {entry.account.accountType === 'CUSTOMER' ? 'Customer' : 'Employee'} balance:{' '}
                    {formatUsd(entry.balance.before)} → {formatUsd(entry.balance.after)} (change{' '}
                    {formatSignedUsd(entry.signedUsd)}).
                  </p>
                </div>
              </li>
              {entry.reversal ? (
                <li>
                  <UndoIcon size={22} />
                  <div>
                    <p className={styles.timelineTitle}>
                      Reversed <span>{formatDateTime(entry.reversal.postedAt)}</span>
                    </p>
                    <p>
                      <Link href={`${LEDGER_ROUTE}/${entry.reversal.id}`}>
                        {entry.reversal.number}
                      </Link>{' '}
                      by {entry.reversal.postedBy.displayName}:{' '}
                      {REVERSAL_REASON_LABELS[entry.reversal.reason]}. {entry.reversal.explanation}
                    </p>
                  </div>
                </li>
              ) : null}
            </ol>
          </section>

          {!entry.reversible && entry.notReversibleReason && entry.status === 'POSTED' ? (
            <InfoNote>{entry.notReversibleReason}</InfoNote>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
