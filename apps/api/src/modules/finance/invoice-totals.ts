import { type InvoiceStatus, invoiceStatusFor as statusForAmounts } from '@lcs/contracts';

import { errors } from '../../lib/errors.js';
import { type DbClient, Prisma } from '../../lib/prisma.js';

/**
 * The status the posted payments call for (ADR 0009: overpayment leaves it
 * Paid), settled at cent precision: a remainder under half a cent, left by
 * amounts converted to USD at four decimals, does not keep it open.
 */
export function invoiceStatusFor(totalUsd: Prisma.Decimal, paidUsd: Prisma.Decimal): InvoiceStatus {
  return statusForAmounts(totalUsd.toFixed(4), paidUsd.toFixed(4));
}

/** Locks an invoice row until the transaction ends; payments and cancellation are serialised by it. */
export async function lockInvoice(tx: DbClient, id: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id"::text AS "id" FROM "invoices" WHERE "id" = ${id}::uuid FOR UPDATE`;
  if (rows.length === 0) throw errors.notFound();
  return tx.invoice.findUniqueOrThrow({ where: { id } });
}

/** USD sum of the invoice's payments whose ledger entry is not reversed. */
export async function paidAmount(tx: DbClient, invoiceId: string): Promise<Prisma.Decimal> {
  const result = await tx.ledgerTransaction.aggregate({
    where: { payment: { is: { invoiceId } }, reversedBy: { is: null } },
    _sum: { amountUsd: true },
  });
  return result._sum.amountUsd ?? new Prisma.Decimal(0);
}

/**
 * Brings an invoice's paid amount and status in line with its payments after
 * a payment or a payment reversal (the deferred invoices_check_totals trigger
 * checks the same at commit). The invoice must be locked.
 */
export async function refreshInvoicePaid(
  tx: DbClient,
  invoice: { readonly id: string; readonly totalUsd: Prisma.Decimal; readonly version: number },
): Promise<{ readonly paidUsd: Prisma.Decimal; readonly status: InvoiceStatus }> {
  const paidUsd = await paidAmount(tx, invoice.id);
  const status = invoiceStatusFor(invoice.totalUsd, paidUsd);
  await tx.invoice.update({
    where: { id: invoice.id, version: invoice.version },
    data: { paidUsd, status, version: { increment: 1 } },
  });
  return { paidUsd, status };
}
