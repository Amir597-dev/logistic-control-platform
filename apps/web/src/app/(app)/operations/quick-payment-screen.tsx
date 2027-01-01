'use client';

import {
  OPERATION_TYPE_LABELS,
  type OperationDetail,
  ORDER_STATUS_LABELS,
  REQUIRED_DOCUMENT_CATEGORY,
} from '@lcs/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';

import { UploadIcon } from '../../../components/icons';
import { ConfirmDialog } from '../../../components/records/confirm-dialog';
import { showToast } from '../../../components/toast/toast-store';
import { formatDate, rateText } from '../../../lib/format';
import orderStyles from '../orders/orders.module.css';
import {
  ExpenseTypeFields,
  OperationDateField,
  OperationOrderField,
  OperationTypeField,
  PaidByField,
  PaidToField,
  QuantityField,
  SupplierReferenceField,
  UnitCostField,
  useNewOperationForm,
} from './new-operation-form';
import { formatDjf, formatFileSize, formatUsdCents, postingPath } from './operation-display';
import styles from './operations.module.css';

type SaveAction = 'save' | 'another';

/**
 * Quick payment: one cost on one order, short enough to enter at the moment of
 * payment. What is already filled in waits under "More details". It posts an
 * ordinary operation; Remarks and the optional documents are on the full form.
 */
export function QuickPaymentScreen() {
  const router = useRouter();
  const operation = useNewOperationForm();
  const { order, closedOrder, submitting } = operation;
  const [action, setAction] = useState<SaveAction>('save');
  const [savedAny, setSavedAny] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const save = (chosen: SaveAction) => {
    setAction(chosen);
    void operation.submit((created: OperationDetail) => {
      showToast({ tone: 'success', text: `Payment saved on B/L ${created.order.orderNumber}.` });
      setSavedAny(true);
      window.scrollTo(0, 0);
      if (chosen === 'another') {
        operation.startNext(created);
        document.getElementById('field-expenseTypeId')?.focus({ preventScroll: true });
      } else {
        operation.startOver();
        // Not the order search, which would open its list and, on a phone, the keyboard.
        heading.current?.focus({ preventScroll: true });
      }
    });
  };

  const leave = () => {
    operation.leaving.current = true;
    router.push(order ? `/operations?orderId=${order.id}` : '/operations');
  };

  return (
    <div className="page-container">
      <nav aria-label="Breadcrumb" className={orderStyles.breadcrumb}>
        <ol>
          <li>
            <Link href="/operations">Operations</Link>
          </li>
          <li aria-current="page">Quick payment</li>
        </ol>
      </nav>
      <header className={`${orderStyles.listHeader} ${orderStyles.formPageHeader}`}>
        <div className={orderStyles.listTitleBlock}>
          <h1 ref={heading} tabIndex={-1}>
            Quick payment
          </h1>
          <p className={orderStyles.subtitle}>Record a cost paid for an order</p>
        </div>
      </header>

      <form
        noValidate
        aria-label="Quick payment"
        className={styles.quickForm}
        onSubmit={(event) => {
          event.preventDefault();
          save('save');
        }}
      >
        <div className={styles.quickFields}>
          <div className={styles.quickWide}>
            <OperationOrderField operation={operation} />
          </div>
          <ExpenseTypeFields operation={operation} />
          <PaidToField operation={operation} />
          <div className={styles.formRows}>
            <SupplierReferenceField operation={operation} />
          </div>
          <UnitCostField
            operation={operation}
            label={isSingle(operation.values.quantity) ? 'Amount (DJF)' : 'Unit cost (DJF)'}
          />
          <InvoiceField operation={operation} />
          <MoreDetails operation={operation} />
        </div>

        <div className={styles.quickSide}>
          <PaymentTotal operation={operation} />
          <div className={styles.quickActions}>
            <button
              type="submit"
              className="button button-primary"
              disabled={submitting || closedOrder}
              aria-busy={submitting && action === 'save'}
            >
              {submitting && action === 'save' ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={submitting || closedOrder}
              aria-busy={submitting && action === 'another'}
              onClick={() => {
                save('another');
              }}
            >
              {submitting && action === 'another' ? 'Saving…' : 'Save and add another'}
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                if (operation.dirty) setConfirmLeave(true);
                else leave();
              }}
            >
              {savedAny && !operation.dirty ? 'Close' : 'Cancel'}
            </button>
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={confirmLeave}
        title="Discard this cost?"
        message={
          savedAny
            ? 'The details entered since the last save will be lost. Costs already saved are kept.'
            : 'The details and the PDF you entered will be lost.'
        }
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

interface PartProps {
  readonly operation: ReturnType<typeof useNewOperationForm>;
}

/** A quantity of 1: the unit cost is the whole amount. */
const isSingle = (quantity: string) => Number(quantity) === 1;

/**
 * Quantity, date, type and Paid by, already filled in. Closed, it shows their
 * values; it opens by itself when one of them needs attention.
 */
function MoreDetails({ operation }: PartProps) {
  const { values, errors, paidByNotFilledIn } = operation;
  const [open, setOpen] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  const problem = Boolean(
    errors.quantity ?? errors.operationDate ?? errors.operationType ?? errors.paidByEmployeeId,
  );

  useEffect(() => {
    if (paidByNotFilledIn) setOpen(true);
  }, [paidByNotFilledIn]);

  useEffect(() => {
    if (problem) setOpen(true);
  }, [problem]);

  // A closed field cannot take the focus, so it is given here, unless a field above has it.
  useEffect(() => {
    if (!problem || !open) return;
    if (document.activeElement?.getAttribute('aria-invalid') === 'true') return;
    details.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problem, open]);

  return (
    <details ref={details} open={open} className={`${styles.quickWide} ${styles.quickMore}`}>
      <summary
        onClick={(event) => {
          // React holds the state; the fields stay in view while one of them has an error.
          event.preventDefault();
          setOpen(!open || problem);
        }}
      >
        <span className={styles.quickMoreTitle}>More details</span>
        {open ? null : (
          <span className={styles.quickMoreValues}>
            Quantity {values.quantity} · {formatDate(values.operationDate)} ·{' '}
            {OPERATION_TYPE_LABELS[values.operationType]} · Paid by{' '}
            {operation.paidByLabel || 'not chosen'}
          </span>
        )}
      </summary>
      <div className={styles.quickMoreFields}>
        <QuantityField operation={operation} />
        <OperationDateField operation={operation} />
        <OperationTypeField operation={operation} />
        <PaidByField operation={operation} />
      </div>
    </details>
  );
}

/** The supplier's PDF, the one document an operation needs (ADR 0007). */
function InvoiceField({ operation }: PartProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const file = operation.files[REQUIRED_DOCUMENT_CATEGORY];
  const problem = operation.fileErrors[REQUIRED_DOCUMENT_CATEGORY];
  return (
    <div role="group" aria-labelledby={`${id}-label`}>
      <span id={`${id}-label`} className="form-label">
        Supplier&apos;s invoice (PDF)
        <span className={orderStyles.required} aria-hidden="true">
          *
        </span>
      </span>
      <div className={styles.quickFile}>
        <button
          type="button"
          className={`button button-secondary ${styles.quickFileButton}`}
          aria-describedby={problem ? `${id}-error` : `${id}-hint`}
          onClick={() => input.current?.click()}
        >
          <UploadIcon size={20} />
          {file ? 'Replace PDF' : 'Choose PDF'}
        </button>
        {file ? (
          <span className={styles.fileLine}>
            <span className={styles.fileName} title={file.name}>
              {file.name}
            </span>
            <span className={styles.secondary}>· {formatFileSize(file.size)}</span>
          </span>
        ) : null}
      </div>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = '';
          if (chosen) operation.attach(REQUIRED_DOCUMENT_CATEGORY, chosen);
        }}
      />
      <div role="alert">
        {problem ? (
          <p id={`${id}-error`} className="field-error">
            {problem}
          </p>
        ) : null}
      </div>
      {problem ? null : (
        <p id={`${id}-hint`} className={styles.mutedText}>
          At most {formatFileSize(operation.uploadLimit)}
        </p>
      )}
    </div>
  );
}

/** What saving records: the total in DJF and USD, and the order's new status if it moves. */
function PaymentTotal({ operation }: PartProps) {
  const { order, closedOrder, selectedType, cost, conversion, conversionCurrent } = operation;
  // Never the total of values typed earlier, which would look like the final one.
  const shown = cost && conversionCurrent ? conversion : undefined;
  const path = order && selectedType ? postingPath(order.status, selectedType.systemKey) : [];
  const nextStatus = path[path.length - 1];
  return (
    <section className={styles.quickTotal} aria-label="Total">
      <span className={styles.quickTotalLabel}>
        {isSingle(operation.values.quantity) ? 'Total' : 'Total (quantity × unit cost)'}
      </span>
      <div aria-live="polite">
        <p className={styles.quickTotalAmount}>
          {shown?.amountDjf ? formatDjf(shown.amountDjf) : '—'}
        </p>
        {shown ? (
          <p>
            {shown.rate && shown.amountUsd
              ? `${formatUsdCents(shown.amountUsd)} at ${rateText('DJF', shown.rate.unitsPerUsd)}`
              : 'No DJF rate is in force on this date'}
          </p>
        ) : null}
      </div>
      {order && !closedOrder && nextStatus ? (
        <p>
          Saving moves order {order.orderNumber} from {ORDER_STATUS_LABELS[order.status]} to{' '}
          {ORDER_STATUS_LABELS[nextStatus]}.
        </p>
      ) : null}
    </section>
  );
}
