'use client';

import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  type DocumentCategory,
  type OperationDetail,
  ORDER_STATUS_LABELS,
  REQUIRED_DOCUMENT_CATEGORY,
} from '@lcs/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';

import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckCircleSolidIcon,
  InfoIcon,
} from '../../../components/icons';
import { ConfirmDialog } from '../../../components/records/confirm-dialog';
import { TextAreaField } from '../../../components/records/fields';
import { showToast } from '../../../components/toast/toast-store';
import { OrderStatusBadge } from '../../../components/status-badge';
import { rateText } from '../../../lib/format';
import { useSession } from '../../../lib/session/session-provider';
import orderStyles from '../orders/orders.module.css';
import {
  CostDetailFields,
  ExpenseTypeFields,
  OperationDateField,
  OperationOrderField,
  OperationTypeField,
  PaidByField,
  useNewOperationForm,
} from './new-operation-form';
import { formatDjf, formatFileSize, formatUsdCents, postingPath } from './operation-display';
import { RequirementTag } from './operation-parts';
import styles from './operations.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

/** New operation (approved "Operation form" templates; ADR 0007: created and posted at once). */
export function OperationFormScreen() {
  const router = useRouter();
  const session = useSession();
  const ids = {
    form: useId(),
    details: useId(),
    documents: useId(),
    fileInput: useId(),
  };

  const operation = useNewOperationForm();
  const { form, order, closedOrder, selectedType, cost, conversion, files, fileErrors } = operation;
  const [confirmLeave, setConfirmLeave] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileTarget, setFileTarget] = useState<DocumentCategory | null>(null);

  const pickFile = (category: DocumentCategory) => {
    setFileTarget(category);
    fileInput.current?.click();
  };

  const invoiceMissing = operation.submitted && !files[REQUIRED_DOCUMENT_CATEGORY];

  const onPosted = (created: OperationDetail) => {
    operation.leaving.current = true;
    showToast({
      tone: 'success',
      text: `Operation ${created.fileNumber} was posted with its documents.`,
    });
    router.push(`/operations/${created.id}`);
  };

  const leave = () => {
    operation.leaving.current = true;
    router.push(order ? `/operations?orderId=${order.id}` : '/operations');
  };

  const path = order ? postingPath(order.status, selectedType?.systemKey) : [];
  const ready = Boolean(files[REQUIRED_DOCUMENT_CATEGORY]);

  return (
    <div className="page-container">
      <nav aria-label="Breadcrumb" className={orderStyles.breadcrumb}>
        <ol>
          <li>
            <Link href="/operations">Operations</Link>
          </li>
          <li aria-current="page">New operation</li>
        </ol>
      </nav>
      <header className={`${orderStyles.listHeader} ${orderStyles.formPageHeader}`}>
        <div className={orderStyles.listTitleBlock}>
          <h1>New operation</h1>
          <p className={orderStyles.subtitle}>Create an operation and post its document package</p>
        </div>
      </header>

      <OperationOrderField operation={operation} />

      <p className={`${styles.infoBanner} ${styles.formInfo}`}>
        <InfoIcon size={24} />
        <span>
          <strong>File Number:</strong> generated automatically from the customer&apos;s initials
          when the operation is posted; it never changes afterwards.
        </span>
      </p>

      <form
        id={ids.form}
        noValidate
        aria-label="New operation"
        onSubmit={(event) => {
          event.preventDefault();
          void operation.submit(onPosted);
        }}
      >
        <div className={styles.formColumns}>
          <section aria-labelledby={ids.details}>
            <h2 id={ids.details} className={styles.panelTitle}>
              Operation details
            </h2>
            <div className={styles.formRows}>
              <OperationTypeField operation={operation} />
              <OperationDateField operation={operation} />
              <ExpenseTypeFields operation={operation} />
              <CostDetailFields operation={operation} />

              <div>
                <span className="form-label">Amount (quantity × unit cost)</span>
                <p className={styles.readonlyValue} aria-live="polite">
                  {cost && conversion?.amountDjf ? formatDjf(conversion.amountDjf) : '—'}
                </p>
              </div>

              <div>
                <span className="form-label">Saved rate</span>
                <p className={styles.readonlyValue} aria-live="polite">
                  {conversion?.rate
                    ? rateText('DJF', conversion.rate.unitsPerUsd)
                    : conversion
                      ? 'No DJF rate is in force on this date'
                      : '—'}
                </p>
              </div>
              <div>
                <span className="form-label">Converted USD</span>
                <p className={styles.readonlyValue} aria-live="polite">
                  {cost && conversion?.amountUsd ? formatUsdCents(conversion.amountUsd) : '—'}
                </p>
              </div>

              <PaidByField operation={operation} />

              <TextAreaField form={form} name="remarks" label="Remarks" maxLength={1000} rows={3} />

              <div>
                <span className="form-label">Created by</span>
                <p className={styles.readonlyValue}>{session.user.displayName}</p>
              </div>
            </div>
          </section>

          <section aria-labelledby={ids.documents}>
            <div className={styles.packageHeader}>
              <h2 id={ids.documents}>Document package</h2>
              {ready ? (
                <span className={styles.packageReady}>
                  <CheckCircleSolidIcon size={20} />
                  Required document ready
                </span>
              ) : (
                <span className={styles.packageMissing}>
                  <AlertCircleIcon size={20} />
                  Invoice PDF missing
                </span>
              )}
            </div>
            <ScrollArea className={styles.tableScroll}>
              <table className={`data-table ${styles.docTable}`}>
                <caption className="visually-hidden">Documents to post with the operation</caption>
                <thead>
                  <tr>
                    <th scope="col">Document</th>
                    <th scope="col">File</th>
                    <th scope="col">Status</th>
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {DOCUMENT_CATEGORIES.map((category) => {
                    const file = files[category];
                    const problem = fileErrors[category];
                    return (
                      <tr key={category}>
                        <th scope="row" className={styles.docName}>
                          <span className={styles.docNameStack}>
                            {DOCUMENT_CATEGORY_LABELS[category]}
                            <RequirementTag category={category} />
                          </span>
                        </th>
                        <td className={styles.docFile}>
                          {file ? (
                            <span className={styles.fileLine}>
                              <span className={styles.fileName} title={file.name}>
                                {file.name}
                              </span>
                              <span className={styles.secondary}>
                                · {formatFileSize(file.size)}
                              </span>
                            </span>
                          ) : (
                            <span className={styles.docMissingText}>Not attached</span>
                          )}
                          {problem ? (
                            <p className={styles.fileRowError} id={`${ids.fileInput}-${category}`}>
                              {problem}
                            </p>
                          ) : null}
                        </td>
                        <td>
                          {problem ? (
                            <span className={styles.docInvalid}>
                              <AlertCircleIcon size={18} />
                              {file ? 'Not accepted' : 'Missing'}
                            </span>
                          ) : file ? (
                            <span className={styles.docChosen}>
                              <CheckCircleSolidIcon size={18} />
                              Ready
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>
                          <span className={styles.docSummary}>
                            <button
                              type="button"
                              className={`button button-secondary ${styles.smallButton}`}
                              aria-describedby={
                                problem ? `${ids.fileInput}-${category}` : undefined
                              }
                              onClick={() => {
                                pickFile(category);
                              }}
                            >
                              {file ? 'Replace' : 'Choose'}
                              <span className="visually-hidden">
                                {' '}
                                {DOCUMENT_CATEGORY_LABELS[category]}
                              </span>
                            </button>
                            {file ? (
                              <button
                                type="button"
                                className={orderStyles.linkButton}
                                onClick={() => {
                                  operation.detach(category);
                                }}
                              >
                                Remove
                                <span className="visually-hidden">
                                  {' '}
                                  {DOCUMENT_CATEGORY_LABELS[category]}
                                </span>
                              </button>
                            ) : null}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollArea>
            <input
              ref={fileInput}
              type="file"
              accept="application/pdf,.pdf"
              className="visually-hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file && fileTarget) operation.attach(fileTarget, file);
              }}
            />
            <p className={styles.mutedText}>
              <InfoIcon size={18} />
              PDF only, at most {formatFileSize(operation.uploadLimit)} per file. Each file is
              checked when the operation is posted.
            </p>
            {invoiceMissing ? (
              <p className={styles.inlineError} role="alert">
                <AlertCircleIcon size={18} />
                The Invoice Attachment is required to post the operation.
              </p>
            ) : null}

            {order && !closedOrder ? (
              <div className={`${styles.effectBox} ${styles.effectNote}`}>
                <InfoIcon size={22} />
                <div>
                  <p className={styles.effectTitle}>Posting effect</p>
                  {path.length > 0 ? (
                    <p className={styles.effectStatuses}>
                      <OrderStatusBadge status={order.status} />
                      <ArrowRightIcon size={20} />
                      <span className="visually-hidden">to</span>
                      <OrderStatusBadge status={path[path.length - 1] ?? order.status} />
                    </p>
                  ) : null}
                  <p>
                    {path.length > 0
                      ? `Posting this operation moves order ${order.orderNumber} from ${ORDER_STATUS_LABELS[order.status]} to ${ORDER_STATUS_LABELS[path[path.length - 1] ?? order.status]}.`
                      : `The order stays ${ORDER_STATUS_LABELS[order.status]}: the first operation moves a Pending order to Processing, and a No9 Approved operation moves it to Goods in Freezone.`}
                  </p>
                </div>
              </div>
            ) : null}
          </section>
        </div>

        <div className={styles.formFooter}>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              if (operation.dirty) setConfirmLeave(true);
              else leave();
            }}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={operation.submitting || closedOrder}
            aria-busy={operation.submitting}
          >
            {operation.submitting ? 'Posting…' : 'Create & post operation'}
          </button>
        </div>
      </form>

      <ConfirmDialog
        open={confirmLeave}
        title="Discard this operation?"
        message="The details and documents you entered will be lost."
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
