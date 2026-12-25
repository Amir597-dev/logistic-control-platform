'use client';

import {
  type Currency,
  type FinanceAccount,
  FinanceAccountSchema,
  FinanceConversionSchema,
  InvoiceDetailSchema,
  type InvoiceStatus,
  type LedgerAccountType,
  LedgerEntryDetailSchema,
  type LedgerEntryStatus,
} from '@lcs/contracts';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';

import { CloseIcon, FileIcon, InfoIcon, LockIcon, PlusIcon } from '../../../components/icons';
import { describeApiError } from '../../../lib/api/form-errors';
import { clearErrorToasts, showToast } from '../../../components/toast/toast-store';
import { FINANCE_TABS } from '../../../components/records/section-tab-model';
import { SectionTabs } from '../../../components/records/section-tabs';
import { apiRequest, apiRequestFile, queryString } from '../../../lib/api/client';
import { ApiError } from '../../../lib/api/errors';
import { formatDate } from '../../../lib/format';
import orderStyles from '../orders/orders.module.css';
import { PartyCombobox } from '../orders/party-combobox';
import styles from './finance.module.css';
import {
  FINANCE_PATH,
  formatFileSize,
  formatUsd,
  INVOICE_STATUS_CLASS,
  INVOICES_PATH,
  invoiceStatusLabel,
  LEDGER_PATH,
  LEDGER_STATUS_CLASS,
  ledgerStatusLabel,
  rateText,
} from './finance-display';

// ---------------------------------------------------------------------------
// Data hooks
// ---------------------------------------------------------------------------

export function ledgerEntryKey(id: string) {
  return [LEDGER_PATH, 'detail', id] as const;
}

export function useLedgerEntry(id: string | null) {
  return useQuery({
    queryKey: ledgerEntryKey(id ?? ''),
    queryFn: ({ signal }) =>
      apiRequest(`${LEDGER_PATH}/${id ?? ''}`, { schema: LedgerEntryDetailSchema, signal }),
    enabled: id !== null,
  });
}

export function invoiceKey(id: string) {
  return [INVOICES_PATH, 'detail', id] as const;
}

export function useInvoice(id: string | null) {
  return useQuery({
    queryKey: invoiceKey(id ?? ''),
    queryFn: ({ signal }) =>
      apiRequest(`${INVOICES_PATH}/${id ?? ''}`, { schema: InvoiceDetailSchema, signal }),
    enabled: id !== null,
  });
}

/** One account with its current balance (archived accounts included). */
export function useAccount(accountType: LedgerAccountType, id: string) {
  return useQuery({
    queryKey: [FINANCE_PATH, 'accounts', accountType, id],
    queryFn: ({ signal }) =>
      apiRequest(`${FINANCE_PATH}/accounts/${accountType}/${id}`, {
        schema: FinanceAccountSchema,
        signal,
      }),
    enabled: id !== '',
  });
}

function useDebounced<T>(value: T, delay = 350): T {
  const [debounced, setDebounced] = useState(value);
  const serialized = JSON.stringify(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(JSON.parse(serialized) as T);
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  }, [serialized, delay]);
  return debounced;
}

/**
 * The rate in force on the date and the USD value, calculated by the API
 * exactly as posting will (the screens never convert money themselves).
 */
export function useConversion(input: {
  readonly currency: Currency;
  readonly date: string;
  readonly amount: string | undefined;
  readonly enabled: boolean;
}) {
  const params = useDebounced({ currency: input.currency, date: input.date, amount: input.amount });
  return useQuery({
    queryKey: [FINANCE_PATH, 'conversion', params],
    queryFn: ({ signal }) =>
      apiRequest(`${FINANCE_PATH}/conversion${queryString(params)}`, {
        schema: FinanceConversionSchema,
        signal,
      }),
    enabled: input.enabled && /^\d{4}-\d{2}-\d{2}$/.test(params.date),
    placeholderData: keepPreviousData,
  });
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

export type FieldErrors = Readonly<Record<string, string>>;

/** First message of each field of a failed contract parse (path joined with dots). */
export function issuesToFields(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.map(String).join('.');
    if (key) fields[key] ??= issue.message;
  }
  return fields;
}

/** The field messages of an API failure (VALIDATION_ERROR, CONFLICT with fields). */
export function apiFields(error: unknown): Record<string, string> {
  return error instanceof ApiError ? { ...error.fields } : {};
}

// ---------------------------------------------------------------------------
// Header, badges and small blocks
// ---------------------------------------------------------------------------

/** Finance page header (approved templates): title, subtitle, actions and the section tabs. */
export function FinanceHeader({
  title,
  subtitle,
  actions,
  tabs = true,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly actions?: ReactNode;
  readonly tabs?: boolean;
}) {
  return (
    <>
      <header className={styles.pageHeader}>
        <div className={styles.titleBlock}>
          <h1>{title}</h1>
          <p className={styles.subtitle}>{subtitle}</p>
        </div>
        {actions ? <div className={styles.headerActions}>{actions}</div> : null}
      </header>
      {tabs ? <SectionTabs label="Finance pages" tabs={FINANCE_TABS} /> : null}
    </>
  );
}

export function Breadcrumb({
  items,
}: {
  readonly items: readonly { label: string; href?: string }[];
}) {
  return (
    <nav aria-label="Breadcrumb" className={orderStyles.breadcrumb}>
      <ol>
        {items.map((item) =>
          item.href ? (
            <li key={item.label}>
              <a href={item.href}>{item.label}</a>
            </li>
          ) : (
            <li key={item.label} aria-current="page">
              {item.label}
            </li>
          ),
        )}
      </ol>
    </nav>
  );
}

export function LedgerStatusBadge({ status }: { readonly status: LedgerEntryStatus }) {
  return (
    <span className={`status ${LEDGER_STATUS_CLASS[status]}`}>{ledgerStatusLabel(status)}</span>
  );
}

export function InvoiceStatusBadge({ status }: { readonly status: InvoiceStatus }) {
  return (
    <span className={`status ${INVOICE_STATUS_CLASS[status]}`}>{invoiceStatusLabel(status)}</span>
  );
}

export function InfoNote({
  children,
  tone = 'info',
}: {
  readonly children: ReactNode;
  readonly tone?: 'info' | 'success' | 'warning' | 'danger';
}) {
  return (
    <p className={`${styles.note} ${styles[`note_${tone}`] ?? ''}`}>
      <InfoIcon size={20} />
      <span>{children}</span>
    </p>
  );
}

/** Label / value rows. */
export function Pairs({
  rows,
}: {
  readonly rows: readonly (readonly [string, ReactNode] | null | false)[];
}) {
  return (
    <dl className={styles.pairs}>
      {rows.map((row) =>
        row ? (
          <div key={row[0]}>
            <dt>{row[0]}</dt>
            <dd>{row[1]}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}

/** "Exchange-rate snapshot" block of the posting forms (approved templates). */
export function RateSnapshot({
  currency,
  conversion,
  pending,
}: {
  readonly currency: Currency;
  readonly conversion: z.infer<typeof FinanceConversionSchema> | undefined;
  readonly pending: boolean;
}) {
  const rate = conversion?.rate;
  return (
    <section className={styles.snapshot} aria-label="Exchange-rate snapshot">
      <div>
        <h3 className={styles.blockTitle}>
          <LockIcon size={22} />
          Exchange-rate snapshot
        </h3>
        <p className={styles.snapshotRate} aria-live="polite">
          {rate
            ? rateText(currency, rate.unitsPerUsd)
            : conversion
              ? `No ${currency} rate is in force on this date`
              : pending
                ? 'Loading…'
                : '—'}
        </p>
        {rate && currency !== 'USD' ? (
          <dl className={styles.snapshotMeta}>
            <div>
              <dt>Effective date:</dt>
              <dd>{formatDate(rate.effectiveDate)}</dd>
            </div>
            <div>
              <dt>Rate source:</dt>
              <dd>Finance rate history</dd>
            </div>
            <div>
              <dt>Set by:</dt>
              <dd>{rate.recordedBy}</dd>
            </div>
          </dl>
        ) : null}
        <p className={styles.snapshotNote}>
          <InfoIcon size={18} />
          This rate is saved with the transaction and will not change later.
        </p>
      </div>
      <div className={styles.convertedBox}>
        <span>Converted value</span>
        <strong aria-live="polite">{formatUsd(conversion?.amountUsd ?? null)}</strong>
      </div>
    </section>
  );
}

/** The account box of the posting forms: picker, current balance and status. */
export function AccountPicker({
  accountType,
  account,
  onSelect,
  error,
}: {
  readonly accountType: LedgerAccountType;
  readonly account: FinanceAccount | null;
  readonly onSelect: (account: FinanceAccount) => void;
  readonly error?: string | undefined;
}) {
  const found = useRef(new Map<string, FinanceAccount>());
  const noun = accountType === 'CUSTOMER' ? 'Customer' : 'Employee';
  return (
    <div className={styles.accountRow}>
      <div className={styles.accountPicker}>
        <PartyCombobox
          id="field-accountId"
          label={noun}
          required
          placeholder={`Search ${noun.toLowerCase()}s by name or code`}
          path={`${FINANCE_PATH}/accounts`}
          params={{ accountType }}
          emptyText={`No active ${noun.toLowerCase()} matches`}
          schema={FinanceAccountSchema}
          toOption={(item) => {
            found.current.set(item.id, item);
            return { id: item.id, label: `${item.name} — ${item.code}` };
          }}
          value={account?.id ?? ''}
          selectedLabel={account ? `${account.name} — ${account.code}` : ''}
          error={error}
          onSelect={(option) => {
            const chosen = found.current.get(option.id);
            if (chosen) onSelect(chosen);
          }}
        />
      </div>
      <div className={styles.accountFact}>
        <span>Current balance</span>
        <strong className={account && account.balanceUsd.startsWith('-') ? styles.negative : ''}>
          {account ? formatUsd(account.balanceUsd) : '—'}
        </strong>
      </div>
      <div className={styles.accountFact}>
        <span>Account status</span>
        {account ? (
          <span className={`status ${account.archived ? 'status-danger' : 'status-completed'}`}>
            {account.archived ? 'Archived' : 'Active'}
          </span>
        ) : (
          <strong>—</strong>
        )}
      </div>
    </div>
  );
}

const PDF_TYPES = ['application/pdf'];
const RECEIPT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

/** Client check of a chosen file (the API checks the signature bytes again). */
export function checkAttachment(file: File, pdfOnly: boolean): string | undefined {
  if (file.size === 0) return 'The file is empty';
  const types = pdfOnly ? PDF_TYPES : RECEIPT_TYPES;
  const byName = pdfOnly ? /\.pdf$/i : /\.(pdf|jpe?g|png)$/i;
  if (!types.includes(file.type) && !byName.test(file.name)) {
    return pdfOnly ? 'Upload a PDF file' : 'Upload a PDF, JPG or PNG file';
  }
  return undefined;
}

/** "Supporting receipt" / "Invoice attachment" block with one file. */
export function AttachmentField({
  title,
  required,
  pdfOnly,
  file,
  error,
  hint,
  onChange,
}: {
  readonly title: string;
  readonly required: boolean;
  readonly pdfOnly: boolean;
  readonly file: File | null;
  readonly error: string | undefined;
  readonly hint?: string;
  readonly onChange: (file: File | null, error?: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <section className={`panel ${styles.attachment}`} aria-label={title}>
      <h3 className={styles.blockTitle}>
        <FileIcon size={22} />
        {title}
        {required ? (
          <span className={orderStyles.required} aria-hidden="true">
            *
          </span>
        ) : (
          <span className={styles.optional}>(optional)</span>
        )}
      </h3>
      {file ? (
        <div className={styles.fileRow}>
          <FileIcon size={22} />
          <span className={styles.fileName} title={file.name}>
            {file.name}
          </span>
          <span className={styles.fileSize}>{formatFileSize(file.size)}</span>
          <span className="status status-completed">Ready</span>
          <button
            type="button"
            className={styles.iconButton}
            aria-label={`Remove ${file.name}`}
            onClick={() => {
              onChange(null);
            }}
          >
            <CloseIcon size={20} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          className={`button button-secondary ${styles.chooseButton}`}
          aria-describedby={error ? 'field-attachment-error' : undefined}
          onClick={() => input.current?.click()}
        >
          <PlusIcon size={20} />
          Choose file…
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept={
          pdfOnly
            ? 'application/pdf,.pdf'
            : 'application/pdf,.pdf,image/jpeg,.jpg,.jpeg,image/png,.png'
        }
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = '';
          if (!chosen) return;
          const problem = checkAttachment(chosen, pdfOnly);
          onChange(problem ? null : chosen, problem);
        }}
      />
      {error ? (
        <p id="field-attachment-error" className="field-error">
          {error}
        </p>
      ) : (
        <p className={styles.mutedLine}>
          <InfoIcon size={16} />
          {hint ?? (pdfOnly ? 'PDF only.' : 'PDF, JPG or PNG.')}
        </p>
      )}
    </section>
  );
}

/** Opens a PDF blob in the browser's print dialog (hidden frame; a new tab if that fails). */
function printBlob(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.title = 'Invoice print';
  frame.src = url;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(url, '_blank', 'noopener');
    }
    // Leave time for the print dialog to read the document.
    window.setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };
  document.body.append(frame);
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

/** Print or download an invoice PDF rendered by the API (the download is audited there). */
export function useInvoicePdf(invoice: { readonly id: string; readonly number: string }) {
  return useMutation({
    mutationFn: async (mode: 'print' | 'download') => {
      const file = await apiRequestFile(`${INVOICES_PATH}/${invoice.id}/pdf`, { method: 'GET' });
      if (mode === 'print') printBlob(file.blob);
      else downloadBlob(file.blob, file.fileName ?? `${invoice.number}.pdf`);
    },
    onMutate: clearErrorToasts,
    onSuccess: (_result, mode) => {
      if (mode === 'download') {
        showToast({ tone: 'success', text: `The PDF of ${invoice.number} was downloaded.` });
      }
    },
    onError: (error) => {
      showToast({ tone: 'error', text: describeApiError(error, 'The PDF was not created') });
    },
  });
}
