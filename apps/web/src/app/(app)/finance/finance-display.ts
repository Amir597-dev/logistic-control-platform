import {
  type Currency,
  moneyUnits,
  INVOICE_STATUS_LABELS,
  type InvoiceStatus,
  LEDGER_ENTRY_STATUS_LABELS,
  type LedgerEntryStatus,
} from '@lcs/contracts';

import { formatDecimal } from '../../../lib/format';

/** API paths of the finance screens. */
export const FINANCE_PATH = '/finance';
export const LEDGER_PATH = '/finance/ledger';
export const INVOICES_PATH = '/invoices';

/** Screen routes. */
export const LEDGER_ROUTE = '/finance/ledger';
export const INVOICES_ROUTE = '/finance/invoices';

/**
 * A money amount rounded half up to cents for display (spec 6.3: stored at
 * database precision, rounded for display), grouped: "1,250.50". Works on the
 * decimal string with integers only, never floating point.
 */
export function formatCents(value: string): string {
  const units = moneyUnits(value); // ten-thousandths
  const negative = units < 0n;
  const absolute = negative ? -units : units;
  const cents = (absolute + 50n) / 100n;
  const text = `${String(cents / 100n)}.${String(cents % 100n).padStart(2, '0')}`;
  return `${negative && cents > 0n ? '-' : ''}${formatDecimal(text, 2)}`;
}

/** "USD 1,250.50"; "—" for no value. */
export function formatUsd(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const text = formatCents(value);
  return text.startsWith('-') ? `-USD ${text.slice(1)}` : `USD ${text}`;
}

/** "+USD 1,000.00" / "-USD 500.00": the balance effect of an entry. */
export function formatSignedUsd(value: string): string {
  const text = formatCents(value);
  if (text.startsWith('-')) return `-USD ${text.slice(1)}`;
  return text === '0.00' ? 'USD 0.00' : `+USD ${text}`;
}

/** "ETB 154,250.00". */
export function formatMoney(currency: Currency, value: string): string {
  return `${currency} ${formatCents(value)}`;
}

/** "154.25 ETB = USD 1.00" for a rate stated as units per 1 USD (templates). */
export function rateText(currency: Currency, unitsPerUsd: string): string {
  if (currency === 'USD') return 'USD 1.00 = USD 1.00';
  return `${formatDecimal(unitsPerUsd, 2)} ${currency} = USD 1.00`;
}

/** The list's short rate: "154.25 ETB = USD 1", or "1.00" for USD (templates). */
export function rateShort(currency: Currency, unitsPerUsd: string): string {
  if (currency === 'USD') return '1.00';
  return `${formatDecimal(unitsPerUsd, 2)} ${currency} = USD 1`;
}

export function isNegative(value: string): boolean {
  return value.startsWith('-') && !/^-0(\.0+)?$/.test(value);
}

/**
 * A balance below zero as shown, at cent precision: a sub-cent remainder
 * (-0.0048, left by amounts converted at 4 decimals) shows as USD 0.00 and
 * is not flagged as negative.
 */
export function isNegativeBalance(value: string): boolean {
  return formatCents(value).startsWith('-');
}

export const LEDGER_STATUS_CLASS: Readonly<Record<LedgerEntryStatus, string>> = {
  POSTED: 'status-completed',
  REVERSED: 'status-danger',
};

export function ledgerStatusLabel(status: LedgerEntryStatus): string {
  return LEDGER_ENTRY_STATUS_LABELS[status];
}

export const INVOICE_STATUS_CLASS: Readonly<Record<InvoiceStatus, string>> = {
  ISSUED: 'status-processing',
  PARTIALLY_PAID: 'status-partial',
  PAID: 'status-completed',
  CANCELLED: 'status-danger',
};

export function invoiceStatusLabel(status: InvoiceStatus): string {
  return INVOICE_STATUS_LABELS[status];
}

/** Paid share of an invoice in percent with one decimal, capped at 100 ("35.8"). */
export function paidPercent(totalUsd: string, paidUsd: string): string {
  const total = Number(totalUsd);
  if (!(total > 0)) return '0.0';
  return Math.min(100, (Number(paidUsd) / total) * 100).toFixed(1);
}

/** "1.2 MB" / "240 KB". */
export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
}

/** The current month as "December 2026" for card captions ("YYYY-MM" input). */
export function monthLabel(month: string): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  return new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}
