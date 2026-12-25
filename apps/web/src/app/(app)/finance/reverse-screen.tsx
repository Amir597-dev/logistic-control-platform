'use client';

import {
  FINANCE_FORM_FIELDS,
  LEDGER_ATTACHMENT_FIELD,
  type LedgerEntryDetail,
  LedgerEntryDetailSchema,
  MANUAL_REVERSAL_REASONS,
  REVERSAL_REASON_LABELS,
  ReverseLedgerEntryRequestSchema,
  subtractMoney,
  sumMoney,
} from '@lcs/contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';

import {
  AlertTriangleIcon,
  ArrowRightIcon,
  ClockIcon,
  FileIcon,
  LayersIcon,
  PencilIcon,
  ShieldCheckIcon,
  UndoIcon,
} from '../../../components/icons';
import { FieldFrame } from '../../../components/records/fields';
import { Notice } from '../../../components/records/notice';
import {
  clearErrorToasts,
  showInvalidFormToast,
  showToast,
} from '../../../components/toast/toast-store';
import { apiRequest } from '../../../lib/api/client';
import { describeApiError } from '../../../lib/api/form-errors';
import { businessToday, formatDate, formatDateTime } from '../../../lib/format';
import { useSession } from '../../../lib/session/session-provider';
import styles from './finance.module.css';
import {
  FINANCE_PATH,
  formatMoney,
  formatSignedUsd,
  formatUsd,
  INVOICES_PATH,
  isNegative,
  isNegativeBalance,
  LEDGER_PATH,
  LEDGER_ROUTE,
  rateText,
} from './finance-display';
import {
  apiFields,
  AttachmentField,
  Breadcrumb,
  type FieldErrors,
  InfoNote,
  issuesToFields,
  LedgerStatusBadge,
  ledgerEntryKey,
  Pairs,
  useLedgerEntry,
} from './finance-parts';

/** Reverse transaction (approved "Reverse transaction" templates; spec FIN 08). */
export function ReverseScreen({ entryId }: { readonly entryId: string }) {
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
  return <ReverseForm entry={entry.data} />;
}

function ReverseForm({ entry }: { readonly entry: LedgerEntryDetail }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const session = useSession();
  const today = businessToday();
  const ids = { reason: useId(), understand: useId() };
  const [reason, setReason] = useState('');
  const [explanation, setExplanation] = useState('');
  const [reversalDate, setReversalDate] = useState(today);
  const [confirmation, setConfirmation] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const reversalSigned = isNegative(entry.signedUsd) ? entry.amountUsd : `-${entry.amountUsd}`;
  const balanceAfter = isNegative(entry.signedUsd)
    ? sumMoney([entry.accountBalanceUsd, entry.amountUsd])
    : subtractMoney(entry.accountBalanceUsd, entry.amountUsd);
  const entryUrl = `${LEDGER_ROUTE}/${entry.id}`;

  if (!entry.reversible) {
    return (
      <div className="page-container">
        <Breadcrumb
          items={[
            { label: 'Finance', href: LEDGER_ROUTE },
            { label: 'Ledger', href: LEDGER_ROUTE },
            { label: entry.number, href: entryUrl },
            { label: 'Reverse' },
          ]}
        />
        <h1>Reverse transaction</h1>
        <InfoNote tone="warning">
          {entry.notReversibleReason ?? 'This transaction cannot be reversed.'}
        </InfoNote>
        <p>
          <Link href={entryUrl}>Back to {entry.number}</Link>
        </p>
      </div>
    );
  }

  const submit = async () => {
    clearErrorToasts();
    const body = { reason, explanation, reversalDate, confirmation };
    const result = ReverseLedgerEntryRequestSchema.safeParse(body);
    const fields = result.success ? {} : issuesToFields(result.error);
    if (result.success && result.data.confirmation !== entry.number) {
      fields.confirmation = `Type ${entry.number} to confirm the reversal`;
    }
    if (reversalDate < entry.transactionDate) {
      fields.reversalDate = 'The reversal date cannot be before the transaction date';
    }
    if (!understood) fields.understood = 'Confirm that you understand what the reversal does';
    setErrors(fields);
    if (Object.keys(fields).length > 0) {
      showInvalidFormToast();
      return;
    }
    const form = new FormData();
    form.append(FINANCE_FORM_FIELDS.reversal, JSON.stringify(body));
    if (file) form.append(LEDGER_ATTACHMENT_FIELD, file, file.name);
    setSubmitting(true);
    try {
      const updated = await apiRequest(`${LEDGER_PATH}/${entry.id}/reversal`, {
        method: 'POST',
        body: form,
        schema: LedgerEntryDetailSchema,
      });
      queryClient.setQueryData(ledgerEntryKey(entry.id), updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [LEDGER_PATH] }),
        queryClient.invalidateQueries({ queryKey: [FINANCE_PATH] }),
        queryClient.invalidateQueries({ queryKey: [INVOICES_PATH] }),
      ]);
      showToast({
        tone: 'success',
        text: updated.reversal
          ? `${updated.number} was reversed by ${updated.reversal.number}.`
          : `${updated.number} was reversed.`,
      });
      router.push(entryUrl);
    } catch (error) {
      const serverFields = apiFields(error);
      setErrors(serverFields);
      showToast({
        tone: 'error',
        text:
          Object.keys(serverFields).length > 0
            ? 'Check the highlighted fields.'
            : describeApiError(error, 'The transaction was not reversed'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const reverseButton = (
    <button
      type="button"
      className={`button ${styles.dangerSolid}`}
      disabled={submitting}
      aria-busy={submitting}
      onClick={() => void submit()}
    >
      <UndoIcon size={22} />
      {submitting ? 'Reversing…' : 'Reverse transaction'}
    </button>
  );

  return (
    <div className="page-container">
      <Breadcrumb
        items={[
          { label: 'Finance', href: LEDGER_ROUTE },
          { label: 'Ledger', href: LEDGER_ROUTE },
          { label: entry.number, href: entryUrl },
          { label: 'Reverse' },
        ]}
      />
      <header className={styles.pageHeader}>
        <div className={styles.titleLine}>
          <UndoIcon size={34} />
          <h1>Reverse transaction</h1>
          <span className={styles.titleNote}>
            Create a linked reversal for a posted transaction
          </span>
        </div>
        <div className={`${styles.headerActions} ${styles.notMobile}`}>
          <Link href={entryUrl} className="button button-secondary">
            Cancel
          </Link>
          {reverseButton}
        </div>
      </header>

      <p className={`${styles.banner} ${styles.bannerWarning}`}>
        <AlertTriangleIcon size={24} />
        This does not delete the posted entry; a linked reversal is created and both records remain
        visible.
      </p>

      <div className={styles.detailLayout}>
        <div className={styles.detailMain}>
          <section className={`panel ${styles.formSection}`} aria-label="Original transaction">
            <h2 className={styles.blockTitle}>
              <FileIcon size={24} />
              Original transaction (to be reversed)
            </h2>
            <div className={styles.titleLine}>
              <strong className={styles.entryNumber}>{entry.number}</strong>
              <LedgerStatusBadge status={entry.status} />
            </div>
            <div className={styles.twoColumns}>
              <Pairs
                rows={[
                  ['Account:', `${entry.account.name} — ${entry.account.code}`],
                  ['Transaction:', entry.typeLabel],
                  ['Transaction date:', formatDate(entry.transactionDate)],
                ]}
              />
              <Pairs
                rows={[
                  ['Original amount:', formatMoney(entry.currency, entry.amount)],
                  ['Locked rate snapshot:', rateText(entry.currency, entry.unitsPerUsd)],
                  [
                    'Converted value:',
                    <span
                      key="v"
                      className={`${styles.valueChip} ${isNegative(entry.signedUsd) ? styles.chipNegative : styles.chipPositive}`}
                    >
                      {formatSignedUsd(entry.signedUsd)}
                    </span>,
                  ],
                  [
                    'Current balance:',
                    <span
                      key="b"
                      className={`${styles.valueChip} ${isNegativeBalance(entry.accountBalanceUsd) ? styles.chipNegative : styles.chipPositive}`}
                    >
                      {formatUsd(entry.accountBalanceUsd)}
                    </span>,
                  ],
                ]}
              />
            </div>
          </section>

          <section className={`panel ${styles.formSection}`} aria-label="Reversal details">
            <h2 className={styles.blockTitle}>
              <PencilIcon size={24} />
              Reversal details
            </h2>
            <div className={styles.formRows}>
              <FieldFrame id="field-reason" label="Reversal reason" required error={errors.reason}>
                <select
                  id="field-reason"
                  className="form-control"
                  value={reason}
                  aria-required
                  aria-invalid={errors.reason ? true : undefined}
                  onChange={(event) => {
                    setReason(event.target.value);
                    setErrors(({ reason: _cleared, ...rest }) => rest);
                  }}
                >
                  <option value="">Select a reason</option>
                  {MANUAL_REVERSAL_REASONS.map((code) => (
                    <option key={code} value={code}>
                      {REVERSAL_REASON_LABELS[code]}
                    </option>
                  ))}
                </select>
              </FieldFrame>
              <FieldFrame
                id="field-explanation"
                label="Explanation"
                required
                error={errors.explanation}
              >
                <textarea
                  id="field-explanation"
                  className="form-control"
                  rows={3}
                  maxLength={500}
                  value={explanation}
                  aria-required
                  onChange={(event) => {
                    setExplanation(event.target.value);
                    setErrors(({ explanation: _cleared, ...rest }) => rest);
                  }}
                />
              </FieldFrame>
              <FieldFrame
                id="field-reversalDate"
                label="Reversal date"
                required
                hint={`Not before ${formatDate(entry.transactionDate)}`}
                error={errors.reversalDate}
              >
                <input
                  id="field-reversalDate"
                  type="date"
                  className="form-control"
                  min={entry.transactionDate}
                  max={today}
                  value={reversalDate}
                  onChange={(event) => {
                    setReversalDate(event.target.value);
                    setErrors(({ reversalDate: _cleared, ...rest }) => rest);
                  }}
                />
              </FieldFrame>
            </div>
          </section>

          <AttachmentField
            title="Supporting attachment"
            required={false}
            pdfOnly={false}
            file={file}
            error={errors[LEDGER_ATTACHMENT_FIELD]}
            onChange={(chosen, problem) => {
              setFile(chosen);
              setErrors(({ [LEDGER_ATTACHMENT_FIELD]: _cleared, ...rest }) =>
                problem ? { ...rest, [LEDGER_ATTACHMENT_FIELD]: problem } : rest,
              );
            }}
          />

          <section className={`panel ${styles.formSection}`} aria-label="Confirmation">
            <h2 className={styles.blockTitle}>
              <ShieldCheckIcon size={24} />
              Confirmation
            </h2>
            <FieldFrame
              id="field-confirmation"
              label={`Type ${entry.number} to confirm`}
              required
              error={errors.confirmation}
            >
              <input
                id="field-confirmation"
                className="form-control"
                autoComplete="off"
                value={confirmation}
                onChange={(event) => {
                  setConfirmation(event.target.value);
                  setErrors(({ confirmation: _cleared, ...rest }) => rest);
                }}
              />
            </FieldFrame>
            <label className={styles.checkRow} htmlFor={ids.understand}>
              <input
                id={ids.understand}
                type="checkbox"
                checked={understood}
                onChange={(event) => {
                  setUnderstood(event.target.checked);
                  setErrors(({ understood: _cleared, ...rest }) => rest);
                }}
              />
              I understand that this action will create a linked reversal (immutable audit record)
              and will not delete or edit the original transaction.
            </label>
            {errors.understood ? <p className="field-error">{errors.understood}</p> : null}
          </section>
        </div>

        <aside className={styles.detailSide}>
          <section className={`panel ${styles.formSection}`} aria-label="Reversal result preview">
            <h2 className={styles.blockTitle}>
              <LayersIcon size={24} />
              Reversal result preview
            </h2>
            <dl className={styles.resultRows}>
              <div>
                <dt>Generated on posting:</dt>
                <dd>New FTX- reference</dd>
              </div>
              <div>
                <dt>Linked to:</dt>
                <dd>{entry.number}</dd>
              </div>
              <div>
                <dt>Exchange-rate snapshot (copied):</dt>
                <dd>{rateText(entry.currency, entry.unitsPerUsd)}</dd>
              </div>
              <div>
                <dt>Reversal amount:</dt>
                <dd className={isNegative(reversalSigned) ? styles.negative : styles.positive}>
                  {formatSignedUsd(reversalSigned)}
                </dd>
              </div>
              <div>
                <dt>Balance after reversal:</dt>
                <dd>
                  {formatUsd(entry.accountBalanceUsd)} → {formatUsd(balanceAfter)}
                </dd>
              </div>
              <div>
                <dt>Resulting status:</dt>
                <dd>
                  <span className="status status-completed">Posted</span> (the original becomes
                  Reversed)
                </dd>
              </div>
            </dl>
            {entry.invoicePayment ? (
              <InfoNote tone="warning">
                This is payment {entry.invoicePayment.number} of invoice{' '}
                {entry.invoicePayment.invoiceNumber}: the invoice&apos;s paid amount and status are
                recalculated.
              </InfoNote>
            ) : null}
          </section>

          <section className={`panel ${styles.formSection}`} aria-label="Relationship">
            <h2 className={styles.blockTitle}>
              <LayersIcon size={24} />
              Relationship (ledger entries)
            </h2>
            <div className={styles.relation}>
              <div className={styles.relationBox}>
                <span>Original</span>
                <strong>{entry.number}</strong>
                <span className="status status-completed">Posted</span>
              </div>
              <span className={styles.relationArrow}>
                Linked reversal <ArrowRightIcon size={18} />
              </span>
              <div className={`${styles.relationBox} ${styles.relationNew}`}>
                <span>Reversal</span>
                <strong>(new)</strong>
                <span className="status status-completed">Posted</span>
              </div>
            </div>
          </section>

          <p className={styles.permissionStrip}>
            <ShieldCheckIcon size={22} />
            Finance reversal permission:
            <span className="status status-completed">Authorized</span>
          </p>

          <section className={`panel ${styles.formSection}`} aria-label="Audit preview">
            <h2 className={styles.blockTitle}>
              <ClockIcon size={24} />
              Audit preview
            </h2>
            <Pairs
              rows={[
                ['User:', session.user.displayName],
                ['Date / time:', formatDateTime(new Date().toISOString())],
              ]}
            />
          </section>
          <div className={styles.asideActions}>{reverseButton}</div>
        </aside>
      </div>
    </div>
  );
}
