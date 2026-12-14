'use client';

import {
  CancelInvoiceRequestSchema,
  CURRENCIES,
  CURRENCY_LABELS,
  type Currency,
  FINANCE_FORM_FIELDS,
  HEADERS,
  INVOICE_LINE_SOURCE_LABELS,
  INVOICE_STATUS_LABELS,
  type InvoiceDetail,
  InvoiceDetailSchema,
  invoiceRemainder,
  invoiceStatusFor,
  LEDGER_ATTACHMENT_FIELD,
  moneyUnits,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  type PaymentMethod,
  RecordPaymentRequestSchema,
  sumMoney,
} from '@lcs/contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useId, useRef, useState } from 'react';

import {
  AlertTriangleIcon,
  CalendarIcon,
  CheckCircleSolidIcon,
  ClockIcon,
  CloseIcon,
  CoinsIcon,
  DownloadIcon,
  FileIcon,
  LayersIcon,
  LockIcon,
  PrinterIcon,
  ShieldCheckIcon,
  UsersIcon,
} from '../../../components/icons';
import { FieldFrame } from '../../../components/records/fields';
import { Notice, type NoticeMessage } from '../../../components/records/notice';
import { apiRequest } from '../../../lib/api/client';
import { describeApiError } from '../../../lib/api/form-errors';
import { businessToday, formatDate, formatDateTime, formatDecimal } from '../../../lib/format';
import { useHasPermission } from '../../../lib/session/session-provider';
import styles from './finance.module.css';
import {
  FINANCE_PATH,
  formatCents,
  formatMoney,
  formatUsd,
  INVOICES_PATH,
  INVOICES_ROUTE,
  LEDGER_PATH,
  LEDGER_ROUTE,
  paidPercent,
  rateText,
} from './finance-display';
import {
  apiFields,
  AttachmentField,
  Breadcrumb,
  type FieldErrors,
  InfoNote,
  InvoiceStatusBadge,
  invoiceKey,
  issuesToFields,
  LedgerStatusBadge,
  useConversion,
  useInvoice,
  useInvoicePdf,
} from './finance-parts';

/** Brand shown on the on-screen invoice (the PDF prints the company profile). */
const BRAND = 'Sora General';

/** Invoice detail with payments (approved "Invoice payment" templates). */
export function InvoiceDetailScreen({ invoiceId }: { readonly invoiceId: string }) {
  const invoice = useInvoice(invoiceId);
  if (invoice.isPending) {
    return (
      <div className="page-container" aria-busy="true">
        <p className="helper-text">Loading the invoice…</p>
      </div>
    );
  }
  if (invoice.isError) {
    return (
      <div className="page-container">
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(invoice.error, 'The invoice could not be loaded'),
          }}
        />
      </div>
    );
  }
  return <InvoiceDetailView invoice={invoice.data} />;
}

function InvoiceDetailView({ invoice }: { readonly invoice: InvoiceDetail }) {
  const params = useSearchParams();
  const router = useRouter();
  const canPay = useHasPermission('invoices.pay');
  const canManage = useHasPermission('invoices.manage');
  const canSeeLedger = useHasPermission('finance.view');
  const open = invoice.status === 'ISSUED' || invoice.status === 'PARTIALLY_PAID';
  const [paying, setPaying] = useState(params.get('pay') === '1' && canPay && open);
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<NoticeMessage | null>(
    params.get('issued') === '1'
      ? { tone: 'success', text: `${invoice.number} was issued.` }
      : null,
  );
  const pdf = useInvoicePdf(invoice);
  const percent = paidPercent(invoice.totalUsd, invoice.paidUsd);
  const hasPostedPayments = invoice.payments.some((payment) => payment.status === 'POSTED');

  return (
    <div className="page-container">
      <Breadcrumb
        items={[
          { label: 'Finance', href: LEDGER_ROUTE },
          { label: 'Invoices', href: INVOICES_ROUTE },
          { label: invoice.number },
        ]}
      />
      <header className={styles.pageHeader}>
        <div className={styles.titleLine}>
          <h1>{invoice.number}</h1>
          <InvoiceStatusBadge status={invoice.status} />
          <span className={styles.headerFact}>
            <UsersIcon size={22} />
            Customer: <strong>{invoice.customer.companyName}</strong>
          </span>
          <span className={styles.headerFact}>
            <CalendarIcon size={22} />
            Issued: {formatDate(invoice.issueDate)}
          </span>
          {invoice.order ? (
            <span className={styles.headerFact}>
              <CalendarIcon size={22} />
              Order: <Link href={`/orders/${invoice.order.id}`}>{invoice.order.orderNumber}</Link>
            </span>
          ) : null}
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className="button button-secondary"
            disabled={pdf.isPending}
            onClick={() => {
              pdf.mutate('print');
            }}
          >
            <PrinterIcon size={22} />
            Print
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={pdf.isPending}
            onClick={() => {
              pdf.mutate('download');
            }}
          >
            <DownloadIcon size={22} />
            Download PDF
          </button>
          {canManage && invoice.status !== 'CANCELLED' && !hasPostedPayments ? (
            <button
              type="button"
              className={`button ${styles.dangerOutline}`}
              onClick={() => {
                setCancelling(true);
                setPaying(false);
              }}
            >
              <CloseIcon size={22} />
              Cancel invoice
            </button>
          ) : null}
          {canPay && open ? (
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                setPaying(true);
                setCancelling(false);
              }}
            >
              <CoinsIcon size={22} />
              Record payment
            </button>
          ) : null}
        </div>
      </header>

      <Notice message={notice} />
      {pdf.isError ? (
        <Notice
          message={{ tone: 'error', text: describeApiError(pdf.error, 'The PDF was not created') }}
        />
      ) : null}
      {invoice.cancellation ? (
        <p className={`${styles.banner} ${styles.bannerDanger}`}>
          <AlertTriangleIcon size={24} />
          Cancelled {formatDateTime(invoice.cancellation.cancelledAt)} by{' '}
          {invoice.cancellation.cancelledBy.displayName}: {invoice.cancellation.reason}
        </p>
      ) : null}

      <div className={paying || cancelling ? styles.invoiceColumns3 : styles.invoiceColumns2}>
        <div className={styles.columnStack}>
          <section className={`panel ${styles.formSection}`} aria-label="Invoice document">
            <h2 className={styles.blockTitle}>
              <FileIcon size={24} />
              Invoice document
            </h2>
            <InvoicePaper invoice={invoice} />
          </section>
          <section className={`panel ${styles.formSection}`} aria-label="Invoice line summary">
            <h2 className={styles.blockTitle}>
              <LayersIcon size={24} />
              Invoice line summary
            </h2>
            <table className={styles.summaryTable}>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Description</th>
                  <th scope="col" className={styles.numeric}>
                    Amount (USD)
                  </th>
                </tr>
              </thead>
              <tbody>
                {invoice.costSummary.map((item, index) => (
                  <tr key={item.source}>
                    <td>{index + 1}</td>
                    <td>{INVOICE_LINE_SOURCE_LABELS[item.source]}</td>
                    <td className={styles.numeric}>{formatCents(item.amountUsd)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={2}>Total</td>
                  <td className={styles.numeric}>{formatUsd(invoice.totalUsd)}</td>
                </tr>
              </tfoot>
            </table>
          </section>
        </div>

        <div className={styles.columnStack}>
          <section className={`panel ${styles.formSection}`} aria-label="Payment summary">
            <h2 className={styles.blockTitle}>
              <CoinsIcon size={24} />
              Payment summary
            </h2>
            <dl className={styles.resultRows}>
              <div>
                <dt>Total amount:</dt>
                <dd>{formatUsd(invoice.totalUsd)}</dd>
              </div>
              <div>
                <dt>Paid amount:</dt>
                <dd>{formatUsd(invoice.paidUsd)}</dd>
              </div>
              <div className={styles.rowGood}>
                <dt>{invoice.creditUsd !== '0.0000' ? 'Credit to customer:' : 'Outstanding:'}</dt>
                <dd>
                  {formatUsd(
                    invoice.creditUsd !== '0.0000' ? invoice.creditUsd : invoice.outstandingUsd,
                  )}
                </dd>
              </div>
            </dl>
            <p className={styles.progressText}>
              <span>Payment progress:</span>
              <span>{percent}%</span>
            </p>
            <div
              className={styles.progressBar}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Number(percent)}
              aria-label="Paid share"
            >
              <span style={{ width: `${percent}%` }} />
            </div>
          </section>

          <section className={`panel ${styles.formSection}`} aria-label="Payment history">
            <h2 className={styles.blockTitle}>
              <ClockIcon size={24} />
              Payment history
            </h2>
            {invoice.payments.length === 0 ? (
              <p className={styles.secondary}>No payment recorded yet.</p>
            ) : (
              <ul className={styles.paymentList}>
                {invoice.payments.map((payment) => (
                  <li key={payment.id}>
                    <div className={styles.paymentHead}>
                      <strong>{payment.number}</strong>
                      <LedgerStatusBadge status={payment.status} />
                    </div>
                    <p>
                      {formatDate(payment.paymentDate)} ·{' '}
                      {PAYMENT_METHOD_LABELS[payment.paymentMethod]}
                      {payment.bankReference ? ` · ${payment.bankReference}` : ''}
                    </p>
                    <p>
                      <strong>{formatUsd(payment.amountUsd)}</strong>
                      {payment.currency !== 'USD'
                        ? ` (${formatMoney(payment.currency, payment.amount)} at ${rateText(payment.currency, payment.unitsPerUsd)})`
                        : ''}
                    </p>
                    <p className={styles.secondary}>
                      Ledger entry:{' '}
                      {canSeeLedger ? (
                        <Link href={`${LEDGER_ROUTE}/${payment.ledgerEntry.id}`}>
                          {payment.ledgerEntry.number}
                        </Link>
                      ) : (
                        payment.ledgerEntry.number
                      )}
                      {payment.receipt ? (
                        <>
                          {' · '}
                          <a
                            href={`/api/v1${LEDGER_PATH}/${payment.ledgerEntry.id}/document/content`}
                          >
                            Receipt
                          </a>
                        </>
                      ) : null}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {hasPostedPayments ? (
              <p className={styles.mutedLine}>
                A wrong payment is reversed from its ledger entry (Reverse transaction); the invoice
                is recalculated.
              </p>
            ) : null}
          </section>
        </div>

        {paying ? (
          <PaymentPanel
            invoice={invoice}
            onClose={() => {
              setPaying(false);
              router.replace(`${INVOICES_ROUTE}/${invoice.id}`);
            }}
            onRecorded={(message) => {
              setPaying(false);
              setNotice({ tone: 'success', text: message });
              router.replace(`${INVOICES_ROUTE}/${invoice.id}`);
            }}
          />
        ) : null}
        {cancelling ? (
          <CancelPanel
            invoice={invoice}
            onClose={() => {
              setCancelling(false);
            }}
            onCancelled={() => {
              setCancelling(false);
              setNotice({ tone: 'success', text: `${invoice.number} was cancelled.` });
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

/** The invoice as the PDF prints it, on screen (viewing is not a download). */
function InvoicePaper({ invoice }: { readonly invoice: InvoiceDetail }) {
  return (
    <div className={styles.paper}>
      {invoice.status === 'CANCELLED' ? (
        <span className={styles.paperWatermark} aria-hidden="true">
          CANCELLED
        </span>
      ) : null}
      <div className={styles.paperHead}>
        <p className={styles.paperBrand}>{BRAND}</p>
        <p className={styles.paperTitle}>INVOICE</p>
      </div>
      <dl className={styles.paperPairs}>
        <div>
          <dt>Invoice No:</dt>
          <dd>{invoice.number}</dd>
        </div>
        <div>
          <dt>Date:</dt>
          <dd>{formatDate(invoice.issueDate)}</dd>
        </div>
        <div>
          <dt>Order:</dt>
          <dd>{invoice.order?.orderNumber ?? '—'}</dd>
        </div>
        <div>
          <dt>Bill to:</dt>
          <dd>
            {invoice.customer.companyName} · Customer No: {invoice.customer.code}
          </dd>
        </div>
      </dl>
      <table className={styles.paperTable}>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Description</th>
            <th scope="col">Qty</th>
            <th scope="col">Unit price</th>
            <th scope="col">Amount (USD)</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((line) => (
            <tr key={line.lineNumber}>
              <td>{line.lineNumber}</td>
              <td>{line.description}</td>
              <td>{formatDecimal(line.quantity, 0)}</td>
              <td>{formatDecimal(line.unitPriceUsd, 2)}</td>
              <td>{formatCents(line.amountUsd)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={4}>Total (USD)</td>
            <td>{formatCents(invoice.totalUsd)}</td>
          </tr>
        </tfoot>
      </table>
      {invoice.notes ? <p className={styles.paperNotes}>{invoice.notes}</p> : null}
    </div>
  );
}

/** "Record payment" panel (approved template); overpayment becomes customer credit (ADR 0009). */
function PaymentPanel({
  invoice,
  onClose,
  onRecorded,
}: {
  readonly invoice: InvoiceDetail;
  readonly onClose: () => void;
  readonly onRecorded: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const today = businessToday();
  const ids = { title: useId() };
  const [paymentDate, setPaymentDate] = useState(
    today < invoice.issueDate ? invoice.issueDate : today,
  );
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('BANK');
  const [currency, setCurrency] = useState<Currency>('USD');
  const [bankReference, setBankReference] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKey = useRef(crypto.randomUUID());

  const cleanAmount = amount.replace(/,/g, '').trim();
  const amountValid =
    /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/.test(cleanAmount) && /[1-9]/.test(cleanAmount);
  const conversion = useConversion({
    currency,
    date: paymentDate,
    amount: amountValid ? cleanAmount : undefined,
    enabled: paymentDate <= today,
  });
  const usd = conversion.data?.amountUsd ?? null;
  const paidAfter = usd ? sumMoney([invoice.paidUsd, usd]) : null;
  const remaining = paidAfter ? invoiceRemainder(invoice.totalUsd, paidAfter) : null;
  const overpaid = remaining !== null && moneyUnits(remaining) < 0n;

  const submit = async () => {
    setNotice(null);
    const body = {
      paymentDate,
      paymentMethod,
      currency,
      amount: cleanAmount,
      bankReference: bankReference.trim() === '' ? null : bankReference,
    };
    const result = RecordPaymentRequestSchema.safeParse(body);
    const fields = result.success ? {} : issuesToFields(result.error);
    if (paymentDate < invoice.issueDate) {
      fields.paymentDate = 'The payment date cannot be before the invoice date';
    }
    setErrors(fields);
    if (Object.keys(fields).length > 0) return;
    const form = new FormData();
    form.append(FINANCE_FORM_FIELDS.payment, JSON.stringify(body));
    if (file) form.append(LEDGER_ATTACHMENT_FIELD, file, file.name);
    setSubmitting(true);
    try {
      const updated = await apiRequest(`${INVOICES_PATH}/${invoice.id}/payments`, {
        method: 'POST',
        body: form,
        headers: { [HEADERS.idempotencyKey]: idempotencyKey.current },
        schema: InvoiceDetailSchema,
      });
      queryClient.setQueryData(invoiceKey(invoice.id), updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [INVOICES_PATH] }),
        queryClient.invalidateQueries({ queryKey: [LEDGER_PATH] }),
        queryClient.invalidateQueries({ queryKey: [FINANCE_PATH] }),
      ]);
      const recorded = updated.payments[updated.payments.length - 1];
      onRecorded(
        `${recorded?.number ?? 'The payment'} was recorded; the invoice is ${INVOICE_STATUS_LABELS[updated.status]}.`,
      );
    } catch (error) {
      const serverFields = apiFields(error);
      setErrors(serverFields);
      setNotice({
        tone: 'error',
        text:
          Object.keys(serverFields).length > 0
            ? 'Check the highlighted fields.'
            : describeApiError(error, 'The payment was not recorded'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside
      className={`panel ${styles.formSection} ${styles.sidePanel}`}
      aria-labelledby={ids.title}
    >
      <div className={styles.sidePanelHead}>
        <h2 id={ids.title} className={styles.blockTitle}>
          <CoinsIcon size={24} />
          Record payment
        </h2>
        <button type="button" className={styles.iconButton} aria-label="Close" onClick={onClose}>
          <CloseIcon size={22} />
        </button>
      </div>
      <Notice message={notice} />
      <div className={styles.formRows}>
        <FieldFrame id="field-paymentDate" label="Payment date" required error={errors.paymentDate}>
          <input
            id="field-paymentDate"
            type="date"
            className="form-control"
            min={invoice.issueDate}
            max={today}
            value={paymentDate}
            onChange={(event) => {
              setPaymentDate(event.target.value);
              setErrors(({ paymentDate: _cleared, ...rest }) => rest);
            }}
          />
        </FieldFrame>
        <FieldFrame id="field-paymentAmount" label="Amount" required error={errors.amount}>
          <div className={styles.prefixInput}>
            <span aria-hidden="true">{currency}</span>
            <input
              id="field-paymentAmount"
              className="form-control"
              inputMode="decimal"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                setErrors(({ amount: _cleared, ...rest }) => rest);
              }}
            />
          </div>
        </FieldFrame>
        <FieldFrame
          id="field-paymentMethod"
          label="Payment method"
          required
          error={errors.paymentMethod}
        >
          <select
            id="field-paymentMethod"
            className="form-control"
            value={paymentMethod}
            onChange={(event) => {
              setPaymentMethod(event.target.value as PaymentMethod);
            }}
          >
            {PAYMENT_METHODS.map((method) => (
              <option key={method} value={method}>
                {PAYMENT_METHOD_LABELS[method]}
              </option>
            ))}
          </select>
        </FieldFrame>
        <FieldFrame
          id="field-paymentReference"
          label="Reference"
          required={paymentMethod === 'BANK'}
          error={errors.bankReference}
        >
          <input
            id="field-paymentReference"
            className="form-control"
            maxLength={100}
            value={bankReference}
            onChange={(event) => {
              setBankReference(event.target.value);
              setErrors(({ bankReference: _cleared, ...rest }) => rest);
            }}
          />
        </FieldFrame>
        <FieldFrame id="field-paymentCurrency" label="Currency" required error={errors.currency}>
          <select
            id="field-paymentCurrency"
            className="form-control"
            value={currency}
            onChange={(event) => {
              setCurrency(event.target.value as Currency);
            }}
          >
            {CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code} — {CURRENCY_LABELS[code]}
              </option>
            ))}
          </select>
        </FieldFrame>
        <div>
          <span className="form-label">Exchange rate</span>
          <p className={styles.lockedValue}>
            {conversion.data?.rate
              ? rateText(currency, conversion.data.rate.unitsPerUsd)
              : conversion.data
                ? `No ${currency} rate on this date`
                : '—'}
            <LockIcon size={18} />
            <span className="status status-processing">Locked</span>
          </p>
        </div>
      </div>
      <AttachmentField
        title="Receipt attachment"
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
      {usd ? (
        overpaid && remaining ? (
          <InfoNote tone="warning">
            The payment exceeds the outstanding amount by {formatUsd(remaining.slice(1))}: the
            invoice becomes Paid and the excess stays on the customer&apos;s balance as credit.
          </InfoNote>
        ) : (
          <p className={styles.effectGood}>
            <CheckCircleSolidIcon size={22} />
            Payment is within outstanding balance.
          </p>
        )
      ) : null}
      <section className={styles.outcome} aria-label="Payment outcome">
        <h3 className={styles.blockTitle}>
          <LayersIcon size={22} />
          Payment outcome (preview)
        </h3>
        <dl className={styles.resultRows}>
          <div>
            <dt>USD value:</dt>
            <dd>{formatUsd(usd)}</dd>
          </div>
          <div>
            <dt>Paid amount (after payment):</dt>
            <dd>{formatUsd(paidAfter)}</dd>
          </div>
          <div>
            <dt>Outstanding (after payment):</dt>
            <dd>{remaining ? formatUsd(overpaid ? '0' : remaining) : '—'}</dd>
          </div>
          <div>
            <dt>Invoice status (after payment):</dt>
            <dd>
              {paidAfter ? (
                <InvoiceStatusBadge status={invoiceStatusFor(invoice.totalUsd, paidAfter)} />
              ) : (
                '—'
              )}
            </dd>
          </div>
        </dl>
      </section>
      <p className={styles.permissionStrip}>
        <ShieldCheckIcon size={22} />
        Finance posting permission
        <span className="status status-completed">Authorized</span>
      </p>
      <InfoNote>
        The payment is posted to the customer&apos;s ledger as a credit with its rate snapshot. A
        wrong payment is corrected by reversing it.
      </InfoNote>
      <button
        type="button"
        className="button button-primary"
        disabled={submitting}
        aria-busy={submitting}
        onClick={() => void submit()}
      >
        <CoinsIcon size={22} />
        {submitting ? 'Recording…' : 'Record payment'}
      </button>
    </aside>
  );
}

/** Cancellation of an invoice without posted payments (ADR 0009): reason and typed number. */
function CancelPanel({
  invoice,
  onClose,
  onCancelled,
}: {
  readonly invoice: InvoiceDetail;
  readonly onClose: () => void;
  readonly onCancelled: () => void;
}) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    const body = { version: invoice.version, reason, confirmation };
    const result = CancelInvoiceRequestSchema.safeParse(body);
    const fields = result.success ? {} : issuesToFields(result.error);
    if (result.success && result.data.confirmation !== invoice.number) {
      fields.confirmation = `Type ${invoice.number} to confirm`;
    }
    setErrors(fields);
    if (Object.keys(fields).length > 0) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const updated = await apiRequest(`${INVOICES_PATH}/${invoice.id}/cancellation`, {
        method: 'POST',
        body,
        schema: InvoiceDetailSchema,
      });
      queryClient.setQueryData(invoiceKey(invoice.id), updated);
      await queryClient.invalidateQueries({ queryKey: [INVOICES_PATH] });
      onCancelled();
    } catch (error) {
      const serverFields = apiFields(error);
      setErrors(serverFields);
      setNotice({ tone: 'error', text: describeApiError(error, 'The invoice was not cancelled') });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside
      className={`panel ${styles.formSection} ${styles.sidePanel} ${styles.dangerPanel}`}
      aria-label="Cancel invoice"
    >
      <div className={styles.sidePanelHead}>
        <h2 className={styles.blockTitle}>
          <AlertTriangleIcon size={24} />
          Cancel invoice
        </h2>
        <button type="button" className={styles.iconButton} aria-label="Close" onClick={onClose}>
          <CloseIcon size={22} />
        </button>
      </div>
      <p>
        Cancelling marks {invoice.number} as Cancelled; it stays in the records with a CANCELLED
        marking and takes no payments. This cannot be undone.
      </p>
      <Notice message={notice} />
      <FieldFrame id="field-cancelReason" label="Reason" required error={errors.reason}>
        <textarea
          id="field-cancelReason"
          className="form-control"
          rows={3}
          maxLength={500}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </FieldFrame>
      <FieldFrame
        id="field-cancelConfirmation"
        label={`Type ${invoice.number} to confirm`}
        required
        error={errors.confirmation}
      >
        <input
          id="field-cancelConfirmation"
          className="form-control"
          autoComplete="off"
          value={confirmation}
          onChange={(event) => {
            setConfirmation(event.target.value);
          }}
        />
      </FieldFrame>
      <button
        type="button"
        className={`button ${styles.dangerSolid}`}
        disabled={submitting}
        aria-busy={submitting}
        onClick={() => void submit()}
      >
        {submitting ? 'Cancelling…' : 'Cancel invoice'}
      </button>
    </aside>
  );
}
