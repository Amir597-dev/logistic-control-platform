'use client';

import {
  costDetailText,
  type InvoicedCost,
  type InvoiceDraftLine,
  InvoiceDraftSchema,
  type InvoiceLine,
  sumMoney,
} from '@lcs/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useId } from 'react';

import { PlusIcon } from '../../../components/icons';
import { Notice } from '../../../components/records/notice';
import { ScrollArea } from '../../../components/records/scroll-area';
import { apiRequest } from '../../../lib/api/client';
import { describeApiError } from '../../../lib/api/form-errors';
import { useHasPermission, useSession } from '../../../lib/session/session-provider';
import styles from './finance.module.css';
import {
  formatCents,
  formatUsd,
  invoicedCostWarning,
  INVOICES_PATH,
  INVOICES_ROUTE,
  LEDGER_ROUTE,
} from './finance-display';
import { InfoNote } from './finance-parts';

/** The order's costs, always asked again: another user may have posted or invoiced one. */
export function fetchOrderCosts(orderId: string, signal?: AbortSignal) {
  return apiRequest(`${INVOICES_PATH}/draft?orderId=${orderId}`, {
    schema: InvoiceDraftSchema,
    ...(signal ? { signal } : {}),
  });
}

type CostLine = Pick<
  InvoiceLine | InvoiceDraftLine,
  | 'source'
  | 'supplierReference'
  | 'costQuantity'
  | 'unitCostDjf'
  | 'orderChargeId'
  | 'operation'
  | 'ledgerEntry'
>;

/** Where a cost comes from; its number is a link when the user may open it. */
export function CostSource({
  cost,
  newTab = false,
}: {
  readonly cost: Pick<CostLine, 'operation' | 'ledgerEntry'> & {
    readonly orderChargeId?: string | null;
  };
  /** Keeps a form with unsaved lines open. */
  readonly newTab?: boolean;
}) {
  const canSeeOperations = useHasPermission('operations.view');
  const canSeeLedger = useHasPermission('finance.view');
  const target = newTab ? { target: '_blank', rel: 'noopener' } : {};
  if (cost.operation) {
    return (
      <>
        Operation{' '}
        {canSeeOperations ? (
          <Link href={`/operations/${cost.operation.id}`} {...target}>
            {cost.operation.fileNumber}
          </Link>
        ) : (
          cost.operation.fileNumber
        )}
      </>
    );
  }
  if (cost.ledgerEntry) {
    return (
      <>
        Finance expense{' '}
        {canSeeLedger ? (
          <Link href={`${LEDGER_ROUTE}/${cost.ledgerEntry.id}`} {...target}>
            {cost.ledgerEntry.number}
          </Link>
        ) : (
          cost.ledgerEntry.number
        )}
      </>
    );
  }
  return cost.orderChargeId ? <>Order charge</> : null;
}

/** The two small lines under a cost: how it was paid, and where it comes from. */
export function CostNotes({
  cost,
  newTab = false,
}: {
  readonly cost: CostLine;
  readonly newTab?: boolean;
}) {
  const details = costDetailText(cost);
  return (
    <>
      {details ? <span className={styles.lineSource}>{details}</span> : null}
      {cost.source === 'OTHER' ? null : (
        <span className={styles.lineSource}>
          <CostSource cost={cost} newTab={newTab} />
        </span>
      )}
    </>
  );
}

/** Costs on invoices that are not cancelled, with what changed since (ADR 0015). */
export function InvoicedCostsTable({
  costs,
  newTab = false,
}: {
  readonly costs: readonly InvoicedCost[];
  readonly newTab?: boolean;
}) {
  const target = newTab ? { target: '_blank', rel: 'noopener' } : {};
  return (
    <ScrollArea className={styles.tableScroll} label="Already invoiced">
      <table className="data-table">
        <caption className="visually-hidden">Costs already invoiced</caption>
        <thead>
          <tr>
            <th scope="col">Cost</th>
            <th scope="col">Invoice</th>
            <th scope="col" className={styles.numeric}>
              Invoiced (USD)
            </th>
          </tr>
        </thead>
        <tbody>
          {costs.map((cost, index) => (
            <tr key={`${cost.invoice.id}-${String(index)}`}>
              <td>
                {cost.description}
                {cost.operation || cost.ledgerEntry ? (
                  <span className={styles.lineSource}>
                    <CostSource cost={cost} newTab={newTab} />
                  </span>
                ) : null}
                {cost.issue ? (
                  <span className={styles.costWarning}>{invoicedCostWarning(cost)}</span>
                ) : null}
              </td>
              <td>
                <Link href={`${INVOICES_ROUTE}/${cost.invoice.id}`} {...target}>
                  {cost.invoice.number}
                </Link>
              </td>
              <td className={styles.numeric}>{formatCents(cost.invoicedUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollArea>
  );
}

/**
 * Costs of an order that no invoice bills yet, on the order's page, so a late
 * cost is noticed (ADR 0015). Shown when the finance module is on and the user
 * may read invoices.
 */
export function OrderCostsSection({
  orderId,
  orderNumber,
}: {
  readonly orderId: string;
  readonly orderNumber: string;
}) {
  const session = useSession();
  const canView =
    session.modules.includes('finance') && session.permissions.includes('invoices.view');
  if (!canView) return null;
  return <OrderCosts orderId={orderId} orderNumber={orderNumber} />;
}

function OrderCosts({
  orderId,
  orderNumber,
}: {
  readonly orderId: string;
  readonly orderNumber: string;
}) {
  const headingId = useId();
  const canManage = useHasPermission('invoices.manage');
  const costs = useQuery({
    queryKey: [INVOICES_PATH, 'draft', orderId],
    queryFn: ({ signal }) => fetchOrderCosts(orderId, signal),
    staleTime: 0,
  });
  const open = costs.data?.lines ?? [];
  const invoiced = costs.data?.alreadyInvoiced ?? [];
  const warnings = invoiced.filter((cost) => cost.issue !== null);
  const invoices = [...new Map(invoiced.map((cost) => [cost.invoice.id, cost.invoice])).values()];

  return (
    <section aria-labelledby={headingId}>
      <div className={styles.costsHead}>
        <h2 id={headingId}>Costs not yet invoiced ({costs.data ? String(open.length) : '…'})</h2>
        {canManage && costs.data && open.length > 0 ? (
          <Link
            href={`${INVOICES_ROUTE}/new?customerId=${costs.data.order.customer.id}&orderId=${orderId}`}
            className="button button-secondary"
          >
            <PlusIcon size={18} />
            New invoice
          </Link>
        ) : null}
      </div>
      <Notice
        message={
          costs.error
            ? {
                tone: 'error',
                text: describeApiError(costs.error, "The order's costs could not be loaded"),
              }
            : null
        }
      />
      {costs.isPending ? <p className={styles.secondary}>Loading…</p> : null}
      {costs.data && open.length === 0 ? (
        <p className={styles.secondary}>Every cost of order {orderNumber} is invoiced.</p>
      ) : null}
      {open.length > 0 ? (
        <ScrollArea className={styles.tableScroll} label="Costs not yet invoiced">
          <table className={`data-table ${styles.costsTable}`}>
            <caption className="visually-hidden">
              Costs of order {orderNumber} not yet invoiced
            </caption>
            <thead>
              <tr>
                <th scope="col">Cost</th>
                <th scope="col" className={styles.numeric}>
                  Amount (USD)
                </th>
              </tr>
            </thead>
            <tbody>
              {open.map((cost) => (
                <tr key={cost.orderChargeId ?? cost.operation?.id ?? cost.ledgerEntry?.id}>
                  <td>
                    {cost.description}
                    <CostNotes cost={cost} />
                  </td>
                  <td className={styles.numeric}>{formatCents(cost.amountUsd)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td className={styles.numeric}>
                  <strong>{formatUsd(sumMoney(open.map((cost) => cost.amountUsd)))}</strong>
                </td>
              </tr>
            </tfoot>
          </table>
        </ScrollArea>
      ) : null}
      {warnings.map((cost, index) => (
        <InfoNote key={`${cost.invoice.id}-${String(index)}`} tone="warning">
          <strong>{cost.description}:</strong> {invoicedCostWarning(cost)}
        </InfoNote>
      ))}
      {invoices.length > 0 ? (
        <p className={styles.costsInvoiced}>
          Already invoiced: {invoiced.length} cost{invoiced.length === 1 ? '' : 's'} on{' '}
          {invoices.map((invoice, index) => (
            <span key={invoice.id}>
              {index > 0 ? ', ' : ''}
              <Link href={`${INVOICES_ROUTE}/${invoice.id}`}>{invoice.number}</Link>
            </span>
          ))}
        </p>
      ) : null}
    </section>
  );
}
