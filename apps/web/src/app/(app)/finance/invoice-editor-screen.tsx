'use client';

import {
  CreateInvoiceRequestSchema,
  type FinanceAccount,
  FinanceAccountSchema,
  type FinanceOrderOption,
  FinanceOrderMatchSchema,
  HEADERS,
  costDetailText,
  INVOICE_STATUS_LABELS,
  InvoiceDetailSchema,
  type InvoiceDraft,
  type InvoiceDraftLine,
  lineAmount,
  MAX_INVOICE_LINES,
  sumMoney,
} from '@lcs/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import {
  AlertCircleIcon,
  CheckCircleSolidIcon,
  CloseIcon,
  CoinsIcon,
  FileIcon,
  InfoIcon,
  LayersIcon,
  PlusIcon,
} from '../../../components/icons';
import { ConfirmDialog } from '../../../components/records/confirm-dialog';
import { FieldFrame } from '../../../components/records/fields';
import {
  clearErrorToasts,
  showInvalidFormToast,
  showToast,
} from '../../../components/toast/toast-store';
import { apiRequest } from '../../../lib/api/client';
import { ApiError } from '../../../lib/api/errors';
import { describeApiError } from '../../../lib/api/form-errors';
import { businessToday, formatDate, formatDecimal } from '../../../lib/format';
import { containerMatchText } from '../orders/order-display';
import { PartyCombobox } from '../orders/party-combobox';
import styles from './finance.module.css';
import { FINANCE_PATH, formatUsd, INVOICES_PATH, INVOICES_ROUTE } from './finance-display';
import {
  apiFields,
  Breadcrumb,
  type FieldErrors,
  InfoNote,
  invoiceKey,
  issuesToFields,
  useAccount,
} from './finance-parts';
import { CostNotes, fetchOrderCosts, InvoicedCostsTable } from './order-costs';
import { ScrollArea } from '../../../components/records/scroll-area';

/** The company the invoice is issued by (the system owner's brand; never the template's sample name). */
const BRAND = 'Sora General Logistics Control System';

interface LineState {
  readonly key: string;
  description: string;
  quantity: string;
  unitPriceUsd: string;
  /** The order's cost it bills, whose quantity and price are fixed; null when typed by hand. */
  readonly cost: InvoiceDraftLine | null;
}

/** Quantities: at most 4 decimals (e.g. tons). */
const QUANTITY = /^(0|[1-9]\d{0,14})(\.\d{1,4})?$/;
/** Unit prices: whole cents (ADR 0013). */
const PRICE = /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/;

function amountOf(line: LineState): string | null {
  const quantity = line.quantity.replace(/,/g, '').trim();
  const price = line.unitPriceUsd.replace(/,/g, '').trim();
  if (!QUANTITY.test(quantity) || !PRICE.test(price)) return null;
  return lineAmount(quantity, price);
}

/** Line keys are a counter, so the first render is the same on the server and in the browser. */
let lineCounter = 0;

function newLine(
  partial: Partial<LineState> = {},
  key = `line-${String((lineCounter += 1))}`,
): LineState {
  return {
    key,
    description: '',
    quantity: '1',
    unitPriceUsd: '',
    cost: null,
    ...partial,
  };
}

/** The id of the charge, operation or ledger entry behind a cost. */
function costId(cost: InvoiceDraftLine): string {
  return cost.orderChargeId ?? cost.operation?.id ?? cost.ledgerEntry?.id ?? '';
}

function costLine(cost: InvoiceDraftLine, description = cost.description): LineState {
  return newLine({
    description,
    quantity: formatDecimal(cost.quantity, 0).replace(/,/g, ''),
    unitPriceUsd: toInput(cost.unitPriceUsd),
    cost,
  });
}

/** Lines typed by hand, without the blank one a new invoice starts with. */
function typedLines(lines: readonly LineState[]): LineState[] {
  return lines.filter(
    (line) => !line.cost && (line.description.trim() !== '' || line.unitPriceUsd.trim() !== ''),
  );
}

/**
 * The lines once the order's costs are loaded (again): every cost not yet
 * invoiced, as far as one invoice has room, then the lines typed by hand. A
 * cost the user removed stays off, and a description they changed is kept.
 */
function linesWithCosts(
  current: readonly LineState[],
  previous: InvoiceDraft | null,
  draft: InvoiceDraft,
): LineState[] {
  const typed = typedLines(current);
  const onInvoice = new Map(
    current.flatMap((line) => (line.cost ? [[costId(line.cost), line] as const] : [])),
  );
  const offered = new Set(previous?.lines.map(costId));
  // Costs left out only because the invoice was full are not the user's choice.
  const wasFull = current.length >= MAX_INVOICE_LINES;
  const costs = draft.lines
    .filter((cost) => wasFull || onInvoice.has(costId(cost)) || !offered.has(costId(cost)))
    .slice(0, MAX_INVOICE_LINES - typed.length)
    .map((cost) => {
      const line = onInvoice.get(costId(cost));
      const changed = line?.cost && line.description !== line.cost.description;
      return costLine(cost, changed ? line.description : undefined);
    });
  const next = [...costs, ...typed];
  return next.length > 0 ? next : [newLine()];
}

/** "250.0000" → "250.00" for the price input boxes (prices are whole cents). */
function toInput(value: string): string {
  const [whole = '0', fraction = ''] = value.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  return trimmed.length <= 2 ? `${whole}.${trimmed.padEnd(2, '0')}` : `${whole}.${trimmed}`;
}

/**
 * New internal invoice (approved "Invoice editor" templates). Issued at once
 * (ADR 0009: no drafts); the number is allocated by the API. Lines are USD;
 * a linked order prefills its costs not yet invoiced, at their ledger amounts (ADR 0015).
 */
export function InvoiceEditorScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const today = businessToday();
  const ids = {
    lines: useId(),
    leftOut: useId(),
    invoiced: useId(),
    totals: useId(),
    readiness: useId(),
  };

  const [customer, setCustomer] = useState<FinanceAccount | null>(null);
  const [order, setOrder] = useState<FinanceOrderOption | null>(null);
  const [issueDate, setIssueDate] = useState(today);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<LineState[]>(() => [newLine({}, 'line-0')]);
  const [draft, setDraft] = useState<InvoiceDraft | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [loadingLines, setLoadingLines] = useState(false);
  const [confirmIssue, setConfirmIssue] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKey = useRef(crypto.randomUUID());
  const latestLoad = useRef(0);
  const customers = useRef(new Map<string, FinanceAccount>());
  const orders = useRef(new Map<string, FinanceOrderOption>());

  const linked = useAccount('CUSTOMER', customer ? '' : (params.get('customerId') ?? ''));
  useEffect(() => {
    if (linked.data && !customer) setCustomer(linked.data);
  }, [linked.data, customer]);

  const amounts = lines.map(amountOf);
  const total = sumMoney(amounts.map((amount) => amount ?? '0'));
  const validLines = lines.filter(
    (line, index) => amounts[index] && line.description.trim() !== '',
  );
  const allLinesValid = validLines.length === lines.length && lines.length > 0;

  const loadCosts = async (orderId: string, previous: InvoiceDraft | null) => {
    const load = (latestLoad.current += 1);
    setLoadingLines(true);
    try {
      const loaded = await fetchOrderCosts(orderId);
      // The user chose another order, or none, meanwhile.
      if (load !== latestLoad.current) return;
      setOrder(loaded.order);
      setDraft(loaded);
      setErrors({});
      setLines((current) => linesWithCosts(current, previous, loaded));
    } catch (error) {
      showToast({
        tone: 'error',
        text: describeApiError(error, "The order's costs could not be loaded"),
      });
    } finally {
      if (load === latestLoad.current) setLoadingLines(false);
    }
  };

  const chooseOrder = (chosen: FinanceOrderOption | null) => {
    setOrder(chosen);
    setErrors(({ orderId: _cleared, ...rest }) => rest);
    // Costs of the order chosen before no longer apply.
    latestLoad.current += 1;
    setLoadingLines(false);
    setDraft(null);
    setLines((current) => {
      const typed = typedLines(current);
      return typed.length > 0 ? typed : [newLine()];
    });
    if (chosen) void loadCosts(chosen.id, null);
  };

  // Opened from an order's page: its customer first, then its costs.
  const linkedOrder = useRef(params.get('orderId'));
  useEffect(() => {
    const orderId = linkedOrder.current;
    if (!customer || !orderId) return;
    linkedOrder.current = null;
    void loadCosts(orderId, null);
    // Runs once, when the linked customer is known.
  }, [customer]);

  const billed = new Set(lines.flatMap((line) => (line.cost ? [costId(line.cost)] : [])));
  const leftOut = draft?.lines.filter((cost) => !billed.has(costId(cost))) ?? [];
  const existing = draft?.existingInvoices ?? [];

  const updateLine = (key: string, patch: Partial<LineState>) => {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
    setErrors({});
  };

  const body = () => ({
    customerId: customer?.id ?? '',
    orderId: order?.id ?? null,
    issueDate,
    notes: notes.trim() === '' ? null : notes,
    lines: lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitPriceUsd: line.unitPriceUsd,
      orderChargeId: line.cost?.orderChargeId ?? null,
      operationId: line.cost?.operation?.id ?? null,
      ledgerTransactionId: line.cost?.ledgerEntry?.id ?? null,
    })),
  });

  const validate = (): boolean => {
    const result = CreateInvoiceRequestSchema.safeParse(body());
    const fields = result.success ? {} : issuesToFields(result.error);
    if (!customer) fields.customerId = 'Select a customer';
    if (issueDate > today) fields.issueDate = 'The issue date cannot be in the future';
    setErrors(fields);
    if (Object.keys(fields).length > 0) {
      showInvalidFormToast();
      return false;
    }
    return true;
  };

  const issue = async () => {
    setConfirmIssue(false);
    setSubmitting(true);
    clearErrorToasts();
    try {
      const created = await apiRequest(INVOICES_PATH, {
        method: 'POST',
        body: body(),
        headers: { [HEADERS.idempotencyKey]: idempotencyKey.current },
        schema: InvoiceDetailSchema,
      });
      queryClient.setQueryData(invoiceKey(created.id), created);
      await queryClient.invalidateQueries({ queryKey: [INVOICES_PATH] });
      showToast({ tone: 'success', text: `${created.number} was issued.` });
      router.push(`${INVOICES_ROUTE}/${created.id}`);
    } catch (error) {
      const fields = apiFields(error);
      setErrors(fields);
      showToast({
        tone: 'error',
        text:
          Object.keys(fields).length > 0 &&
          !(error instanceof ApiError && error.code === 'CONFLICT')
            ? 'Check the highlighted fields.'
            : describeApiError(error, 'The invoice was not issued'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const dirty = customer !== null || lines.some((line) => line.description.trim() !== '');
  const leave = () => {
    router.push(INVOICES_ROUTE);
  };
  const actions = (
    <>
      <button
        type="button"
        className="button button-secondary"
        onClick={() => {
          if (dirty) setConfirmLeave(true);
          else leave();
        }}
      >
        Cancel
      </button>
      <button
        type="button"
        className="button button-primary"
        disabled={submitting || loadingLines}
        aria-busy={submitting}
        onClick={() => {
          clearErrorToasts();
          if (validate()) setConfirmIssue(true);
        }}
      >
        <FileIcon size={22} />
        {submitting ? 'Issuing…' : 'Issue invoice'}
      </button>
    </>
  );

  return (
    <div className="page-container">
      <Breadcrumb
        items={[
          { label: 'Finance', href: '/finance/ledger' },
          { label: 'Invoices', href: INVOICES_ROUTE },
          { label: 'New invoice' },
        ]}
      />
      <header className={styles.pageHeader}>
        <div className={styles.titleLine}>
          <h1>New internal invoice</h1>
        </div>
        <div className={`${styles.headerActions} ${styles.notMobile}`}>{actions}</div>
      </header>

      <div className={styles.formLayout}>
        <div className={styles.formMain}>
          <section className={`panel ${styles.formSection}`} aria-label="Invoice details">
            <h2 className={styles.blockTitle}>
              <FileIcon size={24} />
              Invoice details
            </h2>
            <div className={styles.invoiceGrid}>
              <PartyCombobox
                id="field-customerId"
                label="Customer"
                required
                placeholder="Search customers by name or code"
                path={`${FINANCE_PATH}/accounts`}
                params={{ accountType: 'CUSTOMER' }}
                emptyText="No active customer matches"
                schema={FinanceAccountSchema}
                toOption={(item) => {
                  customers.current.set(item.id, item);
                  return { id: item.id, label: `${item.name} — ${item.code}` };
                }}
                value={customer?.id ?? ''}
                selectedLabel={customer ? `${customer.name} — ${customer.code}` : ''}
                error={errors.customerId}
                onSelect={(option) => {
                  const chosen = customers.current.get(option.id) ?? null;
                  setCustomer(chosen);
                  setErrors(({ customerId: _cleared, ...rest }) => rest);
                  if (order && chosen && order.customer.id !== chosen.id) chooseOrder(null);
                }}
              />
              <FieldFrame id="field-issueDate" label="Issue date" required error={errors.issueDate}>
                <input
                  id="field-issueDate"
                  type="date"
                  className="form-control"
                  max={today}
                  value={issueDate}
                  onChange={(event) => {
                    setIssueDate(event.target.value);
                    setErrors(({ issueDate: _cleared, ...rest }) => rest);
                  }}
                />
              </FieldFrame>
              <div>
                <span className="form-label">Invoice number</span>
                <p className={styles.readonlyBox}>Generated when issued</p>
              </div>
              <div className={styles.orderField}>
                <PartyCombobox
                  id="field-orderId"
                  label="Linked order (optional)"
                  placeholder={customer ? 'Search B/L or container' : 'Select the customer first'}
                  path={`${FINANCE_PATH}/order-options`}
                  params={customer ? { customerId: customer.id } : {}}
                  emptyText="No order of this customer matches"
                  schema={FinanceOrderMatchSchema}
                  toOption={(item) => {
                    orders.current.set(item.id, item);
                    return {
                      id: item.id,
                      label: item.orderNumber,
                      detail: containerMatchText(item),
                    };
                  }}
                  value={order?.id ?? ''}
                  selectedLabel={order?.orderNumber ?? ''}
                  disabled={!customer}
                  hint="Adds every cost of the order that is not invoiced yet"
                  error={errors.orderId}
                  onSelect={(option) => {
                    chooseOrder(orders.current.get(option.id) ?? null);
                  }}
                />
                {order ? (
                  <button
                    type="button"
                    className={styles.iconButton}
                    aria-label="Remove the linked order"
                    onClick={() => {
                      chooseOrder(null);
                    }}
                  >
                    <CloseIcon size={20} />
                  </button>
                ) : null}
              </div>
              <FieldFrame id="field-notes" label="Notes" error={errors.notes} wide>
                <textarea
                  id="field-notes"
                  className="form-control"
                  rows={2}
                  maxLength={1000}
                  placeholder="Add notes (optional)"
                  value={notes}
                  onChange={(event) => {
                    setNotes(event.target.value);
                  }}
                />
              </FieldFrame>
            </div>
            {existing.length > 0 ? (
              <InfoNote>
                Order {order?.orderNumber} already has{' '}
                {existing
                  .map(
                    (item) =>
                      `${item.number} (${INVOICE_STATUS_LABELS[item.status]}, ${formatUsd(item.totalUsd)})`,
                  )
                  .join(', ')}
                . The costs they bill are not added again.
              </InfoNote>
            ) : null}
          </section>

          <section className={`panel ${styles.formSection}`} aria-labelledby={ids.lines}>
            <div className={styles.costsHead}>
              <h2 id={ids.lines} className={styles.blockTitle}>
                <LayersIcon size={24} />
                Line items
              </h2>
              {order && draft ? (
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={loadingLines || submitting}
                  aria-busy={loadingLines}
                  onClick={() => void loadCosts(order.id, draft)}
                >
                  Refresh costs
                </button>
              ) : null}
            </div>
            {errors.lines ? <p className="field-error">{errors.lines}</p> : null}
            <ScrollArea className={styles.tableScroll}>
              <table className={`data-table ${styles.linesTable}`}>
                <thead>
                  <tr>
                    <th scope="col">Description</th>
                    <th scope="col">Quantity</th>
                    <th scope="col">Unit price</th>
                    <th scope="col" className={styles.numeric}>
                      Amount
                    </th>
                    <th scope="col">
                      <span className="visually-hidden">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => {
                    const prefix = `lines.${String(index)}`;
                    const lineError =
                      errors[`${prefix}.description`] ??
                      errors[`${prefix}.quantity`] ??
                      errors[`${prefix}.unitPriceUsd`];
                    return (
                      <tr key={line.key}>
                        <td>
                          <label className="visually-hidden" htmlFor={`${line.key}-description`}>
                            Description of line {index + 1}
                          </label>
                          <input
                            id={`${line.key}-description`}
                            className="form-control"
                            maxLength={200}
                            value={line.description}
                            aria-invalid={errors[`${prefix}.description`] ? true : undefined}
                            onChange={(event) => {
                              updateLine(line.key, { description: event.target.value });
                            }}
                          />
                          {line.cost ? <CostNotes cost={line.cost} newTab /> : null}
                          {lineError ? <p className="field-error">{lineError}</p> : null}
                        </td>
                        {line.cost ? (
                          <>
                            <td>
                              <span className={styles.lockedCell}>{line.quantity}</span>
                            </td>
                            <td>
                              <span className={styles.lockedCell}>
                                {formatUsd(line.unitPriceUsd)}
                              </span>
                            </td>
                          </>
                        ) : (
                          <>
                            <td>
                              <label className="visually-hidden" htmlFor={`${line.key}-quantity`}>
                                Quantity of line {index + 1}
                              </label>
                              <input
                                id={`${line.key}-quantity`}
                                className={`form-control ${styles.qtyInput}`}
                                inputMode="decimal"
                                value={line.quantity}
                                aria-invalid={errors[`${prefix}.quantity`] ? true : undefined}
                                onChange={(event) => {
                                  updateLine(line.key, { quantity: event.target.value });
                                }}
                              />
                            </td>
                            <td>
                              <div className={styles.prefixInput}>
                                <span aria-hidden="true">USD</span>
                                <label className="visually-hidden" htmlFor={`${line.key}-price`}>
                                  Unit price in USD of line {index + 1}
                                </label>
                                <input
                                  id={`${line.key}-price`}
                                  className="form-control"
                                  inputMode="decimal"
                                  value={line.unitPriceUsd}
                                  aria-invalid={errors[`${prefix}.unitPriceUsd`] ? true : undefined}
                                  onChange={(event) => {
                                    updateLine(line.key, { unitPriceUsd: event.target.value });
                                  }}
                                />
                              </div>
                            </td>
                          </>
                        )}
                        <td className={styles.numeric}>
                          <span className={styles.amountBox}>
                            {formatUsd(amounts[index] ?? null)}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className={`${styles.iconButton} ${styles.removeLine}`}
                            aria-label={`Remove line ${String(index + 1)}`}
                            disabled={lines.length === 1 && !line.cost}
                            onClick={() => {
                              setErrors({});
                              setLines((current) => {
                                const next = current.filter((item) => item.key !== line.key);
                                return next.length > 0 ? next : [newLine()];
                              });
                            }}
                          >
                            <CloseIcon size={20} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollArea>
            <button
              type="button"
              className="button button-secondary"
              disabled={lines.length >= MAX_INVOICE_LINES}
              onClick={() => {
                setLines((current) => [...current, newLine()]);
              }}
            >
              <PlusIcon size={20} />
              Add line item
            </button>
            {leftOut.length > 0 ? (
              <section className={styles.costsBlock} aria-labelledby={ids.leftOut}>
                <div className={styles.costsHead}>
                  <h3 id={ids.leftOut}>Not yet invoiced, not on this invoice ({leftOut.length})</h3>
                </div>
                {lines.length >= MAX_INVOICE_LINES ? (
                  <InfoNote>
                    An invoice takes at most {MAX_INVOICE_LINES} lines. Bill these costs on another
                    invoice.
                  </InfoNote>
                ) : null}
                <ScrollArea className={styles.tableScroll} label="Costs left out">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">Cost</th>
                        <th scope="col" className={styles.numeric}>
                          Amount
                        </th>
                        <th scope="col">
                          <span className="visually-hidden">Add</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {leftOut.map((cost) => (
                        <tr key={costId(cost)}>
                          <td>
                            {cost.description}
                            <CostNotes cost={cost} newTab />
                          </td>
                          <td className={styles.numeric}>{formatUsd(cost.amountUsd)}</td>
                          <td>
                            <button
                              type="button"
                              className="button button-secondary"
                              aria-label={`Add ${cost.description}, ${formatUsd(cost.amountUsd)}`}
                              disabled={typedLines(lines).length + billed.size >= MAX_INVOICE_LINES}
                              onClick={() => {
                                setErrors({});
                                setLines((current) => [
                                  ...current.filter((line) => line.cost),
                                  costLine(cost),
                                  ...typedLines(current),
                                ]);
                              }}
                            >
                              Add
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollArea>
              </section>
            ) : null}
            {draft && draft.alreadyInvoiced.length > 0 ? (
              <section className={styles.costsBlock} aria-labelledby={ids.invoiced}>
                <div className={styles.costsHead}>
                  <h3 id={ids.invoiced}>Already invoiced ({draft.alreadyInvoiced.length})</h3>
                </div>
                <InvoicedCostsTable costs={draft.alreadyInvoiced} newTab />
              </section>
            ) : null}
          </section>

          <section className={`panel ${styles.formSection}`} aria-label="Invoice preview">
            <h2 className={styles.blockTitle}>
              <FileIcon size={24} />
              Invoice preview
            </h2>
            <div className={styles.paper}>
              <div className={styles.paperHead}>
                <div>
                  <p className={styles.paperBrand}>{BRAND}</p>
                  <p className={styles.secondary}>Internal invoice</p>
                </div>
                <span className={styles.paperStamp}>NOT ISSUED</span>
              </div>
              <dl className={styles.paperPairs}>
                <div>
                  <dt>Customer:</dt>
                  <dd>{customer ? `${customer.name} (${customer.code})` : '—'}</dd>
                </div>
                <div>
                  <dt>Issue date:</dt>
                  <dd>{formatDate(issueDate)}</dd>
                </div>
                <div>
                  <dt>Invoice number:</dt>
                  <dd>Generated when issued</dd>
                </div>
                <div>
                  <dt>Linked order:</dt>
                  <dd>{order?.orderNumber ?? '—'}</dd>
                </div>
              </dl>
              <table className={styles.paperTable}>
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Description</th>
                    <th scope="col">Quantity</th>
                    <th scope="col">Unit price</th>
                    <th scope="col">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => (
                    <tr key={line.key}>
                      <td>{index + 1}</td>
                      <td>
                        {line.description || '—'}
                        {line.cost && costDetailText(line.cost) ? (
                          <span className={styles.lineSource}>{costDetailText(line.cost)}</span>
                        ) : null}
                      </td>
                      <td>{line.quantity}</td>
                      <td>{line.unitPriceUsd ? formatUsd(line.unitPriceUsd) : '—'}</td>
                      <td>{formatUsd(amounts[index] ?? null)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={4}>Total</td>
                    <td>{formatUsd(total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
        </div>

        <aside className={styles.detailSide}>
          <section className={`panel ${styles.formSection}`} aria-labelledby={ids.totals}>
            <h2 id={ids.totals} className={styles.blockTitle}>
              <CoinsIcon size={24} />
              Totals
            </h2>
            <dl className={styles.resultRows}>
              <div>
                <dt>Subtotal:</dt>
                <dd>{formatUsd(total)}</dd>
              </div>
              <div className={styles.rowBand}>
                <dt>Total:</dt>
                <dd>{formatUsd(total)}</dd>
              </div>
              <div>
                <dt>Paid:</dt>
                <dd>USD 0.00</dd>
              </div>
              <div className={styles.rowGood}>
                <dt>Balance:</dt>
                <dd>{formatUsd(total)}</dd>
              </div>
            </dl>
          </section>

          <section className={`panel ${styles.formSection}`} aria-labelledby={ids.readiness}>
            <h2 id={ids.readiness} className={styles.blockTitle}>
              <CheckCircleSolidIcon size={24} />
              Issue readiness
            </h2>
            <ul className={styles.readiness}>
              <ReadyItem ok={customer !== null}>
                {customer ? (
                  <>
                    <strong>Customer selected:</strong> {customer.name} ({customer.code})
                  </>
                ) : (
                  'Select the customer'
                )}
              </ReadyItem>
              <ReadyItem ok={issueDate !== '' && issueDate <= today}>
                <strong>Issue date set:</strong> {formatDate(issueDate)}
              </ReadyItem>
              <ReadyItem ok={allLinesValid}>
                <strong>
                  {String(validLines.length)} valid line item{validLines.length === 1 ? '' : 's'}:
                </strong>{' '}
                all amounts are positive decimals (USD).
              </ReadyItem>
              <li className={styles.readyInfo}>
                <InfoIcon size={20} />
                The PDF is generated when the invoice is issued.
              </li>
            </ul>
          </section>
          <InfoNote>
            Issuing the invoice does not change the customer&apos;s balance: its charges and
            expenses are already on the ledger. Payments recorded against it credit the customer.
          </InfoNote>
          <div className={styles.asideActions}>{actions}</div>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmIssue}
        title="Issue this invoice?"
        message={`The invoice for ${customer?.name ?? 'the customer'} (${formatUsd(total)}) will be numbered and issued. An issued invoice cannot be edited; it can only be cancelled while it has no payments.`}
        confirmLabel="Issue invoice"
        busy={submitting}
        onConfirm={() => void issue()}
        onCancel={() => {
          setConfirmIssue(false);
        }}
      />
      <ConfirmDialog
        open={confirmLeave}
        title="Discard this invoice?"
        message="The details and lines you entered will be lost."
        confirmLabel="Discard"
        danger
        onConfirm={leave}
        onCancel={() => {
          setConfirmLeave(false);
        }}
      />
    </div>
  );
}

function ReadyItem({ ok, children }: { readonly ok: boolean; readonly children: ReactNode }) {
  return (
    <li className={ok ? styles.readyOk : styles.readyTodo}>
      {ok ? <CheckCircleSolidIcon size={22} /> : <AlertCircleIcon size={22} />}
      <span>{children}</span>
    </li>
  );
}
