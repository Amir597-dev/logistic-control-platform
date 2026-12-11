'use client';

import {
  AmountDjfSchema,
  CORRECTION_FORM_FIELD,
  CorrectionPreviewSchema,
  CorrectOperationRequestSchema,
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  DOCUMENT_UPLOAD_FIELDS,
  type DocumentCategory,
  documentCategoryForField,
  OPERATION_TYPE_LABELS,
  type OperationDetail,
  OperationDetailSchema,
  ORDER_STATUS_LABELS,
} from '@lcs/contracts';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';

import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CheckCircleSolidIcon,
  CloseIcon,
  InfoIcon,
} from '../../../components/icons';
import { Notice, type NoticeMessage } from '../../../components/records/notice';
import { OrderStatusBadge } from '../../../components/status-badge';
import { apiRequest, queryString } from '../../../lib/api/client';
import { ApiError } from '../../../lib/api/errors';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate, toInputDecimal } from '../../../lib/format';
import orderStyles from '../orders/orders.module.css';
import {
  formatDjf,
  formatFileSize,
  formatUsdCents,
  OPERATIONS_PATH,
  rateText,
  signedAmount,
} from './operation-display';
import {
  checkPdfFile,
  maxUploadBytes,
  operationQueryKey,
  useFormDefaults,
} from './operation-parts';
import styles from './operations.module.css';

interface CorrectionValues {
  reason: string;
  amountDjf: string;
  freeTimeDays: string;
  remarks: string;
}

type Errors = Partial<Record<keyof CorrectionValues | 'confirmed', string>>;

function useDebounced<T>(value: T, delay = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delay]);
  return debounced;
}

/**
 * "Correct operation" dialog (approved Correction template; spec OPS 08,
 * ADR 0007): a reason and the next version of the amount, Free Time and
 * remarks, optional replacement documents. The original version, the File
 * Number and replaced files stay in history.
 */
export function CorrectionDialog({
  operation,
  open,
  onClose,
  onCorrected,
}: {
  readonly operation: OperationDetail;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onCorrected: (updated: OperationDetail) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const queryClient = useQueryClient();
  const ids = { title: useId(), description: useId(), file: useId() };
  const defaults = useFormDefaults(open);
  const deliveryOrder = operation.expenseType.systemKey === 'DELIVERY_ORDER';

  const initial = (): CorrectionValues => ({
    reason: '',
    amountDjf: toInputDecimal(operation.amountDjf),
    freeTimeDays: operation.freeTimeDays === null ? '' : String(operation.freeTimeDays),
    remarks: operation.remarks ?? '',
  });
  const [values, setValues] = useState<CorrectionValues>(initial);
  const [confirmed, setConfirmed] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [files, setFiles] = useState<Partial<Record<DocumentCategory, File>>>({});
  const [fileErrors, setFileErrors] = useState<Partial<Record<DocumentCategory, string>>>({});
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileTarget, setFileTarget] = useState<DocumentCategory | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setValues(initial());
      setConfirmed(false);
      setErrors({});
      setFiles({});
      setFileErrors({});
      setNotice(null);
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
    // Reset only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const amountValid = AmountDjfSchema.safeParse(values.amountDjf).success;
  const amountToPreview = useDebounced(amountValid ? values.amountDjf.replace(/,/g, '') : '');
  const preview = useQuery({
    queryKey: [
      OPERATIONS_PATH,
      'correction-preview',
      operation.id,
      operation.version,
      amountToPreview,
    ],
    queryFn: ({ signal }) =>
      apiRequest(
        `${OPERATIONS_PATH}/${operation.id}/correction-preview${queryString({ amountDjf: amountToPreview })}`,
        { schema: CorrectionPreviewSchema, signal },
      ),
    enabled: open && amountToPreview !== '',
    placeholderData: keepPreviousData,
  });

  const set = (field: keyof CorrectionValues, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors(({ [field]: _cleared, ...rest }) => rest);
  };

  const submit = async () => {
    setNotice(null);
    const freeTime = values.freeTimeDays.trim();
    const body = {
      version: operation.version,
      reason: values.reason,
      amountDjf: values.amountDjf,
      freeTimeDays: deliveryOrder
        ? /^\d+$/.test(freeTime)
          ? Number(freeTime)
          : freeTime === ''
            ? null
            : NaN
        : null,
      remarks: values.remarks,
    };
    const next: Errors = {};
    const parsed = CorrectOperationRequestSchema.safeParse(body);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? '') as keyof CorrectionValues;
        next[field] ??= issue.message;
      }
    }
    if (deliveryOrder && freeTime === '')
      next.freeTimeDays = 'Enter the Free Time for a Delivery Order';
    if (!confirmed) next.confirmed = 'Confirm the reason and the adjustment';
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    const form = new FormData();
    form.append(CORRECTION_FORM_FIELD, JSON.stringify(body));
    for (const category of DOCUMENT_CATEGORIES) {
      const file = files[category];
      if (file) form.append(DOCUMENT_UPLOAD_FIELDS[category], file, file.name);
    }
    setBusy(true);
    try {
      const updated = await apiRequest(`${OPERATIONS_PATH}/${operation.id}/corrections`, {
        method: 'POST',
        body: form,
        schema: OperationDetailSchema,
      });
      queryClient.setQueryData(operationQueryKey(updated.id), updated);
      await queryClient.invalidateQueries({ queryKey: [OPERATIONS_PATH, 'list'] });
      onCorrected(updated);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
        await queryClient.invalidateQueries({ queryKey: operationQueryKey(operation.id) });
        setNotice({
          tone: 'error',
          text: 'Someone corrected this operation after you opened it. The latest version is loaded: review it and correct again.',
        });
        return;
      }
      let marked = false;
      if (error instanceof ApiError) {
        const fieldErrors: Errors = {};
        const documentErrors: Partial<Record<DocumentCategory, string>> = {};
        for (const [field, message] of Object.entries(error.fields)) {
          const category = documentCategoryForField(field);
          if (category) documentErrors[category] = message;
          else if (['reason', 'amountDjf', 'freeTimeDays', 'remarks'].includes(field)) {
            fieldErrors[field as keyof CorrectionValues] = message;
          } else continue;
          marked = true;
        }
        setErrors(fieldErrors);
        setFileErrors(documentErrors);
      }
      setNotice({
        tone: 'error',
        text: marked
          ? 'Check the highlighted fields.'
          : describeApiError(error, 'The correction was not saved'),
      });
    } finally {
      setBusy(false);
    }
  };

  const nextVersion = operation.version + 1;
  const replaced = DOCUMENT_CATEGORIES.filter((category) => files[category]);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={ids.title}
      aria-describedby={ids.description}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form
        className={styles.dialogForm}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className={styles.dialogHeader}>
          <div>
            <h2 id={ids.title}>Correct operation {operation.fileNumber}</h2>
            <p id={ids.description} className="helper-text">
              Create an audited correction without changing the original record
            </p>
          </div>
          <button
            type="button"
            className={styles.closeButton}
            aria-label="Close"
            disabled={busy}
            onClick={onClose}
          >
            <CloseIcon size={24} />
          </button>
        </div>

        <p className={styles.warningBanner}>
          <AlertTriangleIcon size={22} />
          Original values, File Number and documents will remain available in history.
        </p>
        <Notice message={notice} />

        <div className={orderStyles.formMain}>
          <label className="form-label" htmlFor="correction-reason">
            Correction reason
            <span className={orderStyles.required} aria-hidden="true">
              *
            </span>
          </label>
          <input
            id="correction-reason"
            className="form-control"
            maxLength={500}
            autoComplete="off"
            aria-required
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={errors.reason ? 'correction-reason-error' : undefined}
            value={values.reason}
            onChange={(event) => {
              set('reason', event.target.value);
            }}
          />
          {errors.reason ? (
            <p id="correction-reason-error" className="field-error">
              {errors.reason}
            </p>
          ) : null}
        </div>

        <div className={styles.versionColumns}>
          <section
            className={styles.versionCard}
            aria-label={`Current version v${String(operation.version)}`}
          >
            <h3>
              {operation.version === 1 ? 'Original' : 'Current'} version (v{operation.version})
            </h3>
            <dl className={styles.versionFields}>
              <VersionRow label="File Number" value={operation.fileNumber} />
              <VersionRow
                label="Operation type"
                value={OPERATION_TYPE_LABELS[operation.operationType]}
              />
              <VersionRow label="Operation date" value={formatDate(operation.operationDate)} />
              <VersionRow label="Expense Type" value={operation.expenseType.name} />
              {deliveryOrder ? (
                <VersionRow
                  label="Free Time"
                  value={`${String(operation.freeTimeDays ?? '—')} days`}
                />
              ) : null}
              <VersionRow label="Amount" value={formatDjf(operation.amountDjf)} />
              <VersionRow label="Saved rate" value={rateText(operation.unitsPerUsd)} />
              <VersionRow label="Converted USD" value={formatUsdCents(operation.amountUsd)} />
              <VersionRow label="Remarks" value={operation.remarks ?? '—'} />
            </dl>
          </section>

          <section
            className={styles.versionCard}
            aria-label={`Correction version v${String(nextVersion)}`}
          >
            <h3>
              Correction version (v{nextVersion})
              <span className={styles.versionTag}>Version {nextVersion}</span>
            </h3>
            <dl className={styles.versionFields}>
              <VersionRow label="File Number" value={operation.fileNumber} />
              <VersionRow
                label="Operation type"
                value={OPERATION_TYPE_LABELS[operation.operationType]}
              />
              <VersionRow label="Operation date" value={formatDate(operation.operationDate)} />
              <VersionRow label="Expense Type" value={operation.expenseType.name} />
              {deliveryOrder ? (
                <div>
                  <dt>
                    <label htmlFor="correction-free-time">Free Time *</label>
                  </dt>
                  <dd className={styles.editable}>
                    <input
                      id="correction-free-time"
                      className="form-control"
                      inputMode="numeric"
                      aria-invalid={errors.freeTimeDays ? true : undefined}
                      aria-describedby={
                        errors.freeTimeDays ? 'correction-free-time-error' : undefined
                      }
                      value={values.freeTimeDays}
                      onChange={(event) => {
                        set('freeTimeDays', event.target.value);
                      }}
                    />
                    {errors.freeTimeDays ? (
                      <p id="correction-free-time-error" className="field-error">
                        {errors.freeTimeDays}
                      </p>
                    ) : null}
                  </dd>
                </div>
              ) : null}
              <div>
                <dt>
                  <label htmlFor="correction-amount">Amount (DJF) *</label>
                </dt>
                <dd className={styles.editable}>
                  <input
                    id="correction-amount"
                    className="form-control"
                    inputMode="decimal"
                    autoComplete="off"
                    aria-invalid={errors.amountDjf ? true : undefined}
                    aria-describedby={errors.amountDjf ? 'correction-amount-error' : undefined}
                    value={values.amountDjf}
                    onChange={(event) => {
                      set('amountDjf', event.target.value);
                    }}
                  />
                  {errors.amountDjf ? (
                    <p id="correction-amount-error" className="field-error">
                      {errors.amountDjf}
                    </p>
                  ) : null}
                </dd>
              </div>
              <VersionRow label="Saved rate" value={rateText(operation.unitsPerUsd)} />
              <VersionRow
                label="Converted USD"
                value={preview.data && amountValid ? formatUsdCents(preview.data.amountUsd) : '—'}
              />
              <div>
                <dt>
                  <label htmlFor="correction-remarks">Remarks</label>
                </dt>
                <dd className={styles.editable}>
                  <textarea
                    id="correction-remarks"
                    className="form-control"
                    rows={2}
                    maxLength={1000}
                    aria-invalid={errors.remarks ? true : undefined}
                    value={values.remarks}
                    onChange={(event) => {
                      set('remarks', event.target.value);
                    }}
                  />
                </dd>
              </div>
            </dl>
          </section>
        </div>

        <div className={styles.versionColumns}>
          <section className={styles.versionCard} aria-label="Adjustment summary">
            <h3>Adjustment summary</h3>
            <dl className={styles.adjustment}>
              <div>
                <dt>Change (DJF):</dt>
                <dd aria-live="polite">
                  {preview.data && amountValid
                    ? signedAmount(preview.data.differenceDjf, 'DJF')
                    : '—'}
                </dd>
              </div>
              <div>
                <dt>Change (USD):</dt>
                <dd aria-live="polite">
                  {preview.data && amountValid
                    ? signedAmount(preview.data.differenceUsd, 'USD')
                    : '—'}
                </dd>
              </div>
            </dl>
            <p className={styles.mutedText}>
              <InfoIcon size={18} />
              <span>
                Order remains <OrderStatusBadge status={operation.order.status} /> because the
                Expense Type cannot change in a correction.
              </span>
            </p>
          </section>

          <section className={styles.versionCard} aria-label="Replacement documents">
            <h3>Replace documents</h3>
            <ul className={styles.replaceRows}>
              {DOCUMENT_CATEGORIES.map((category) => {
                const current = operation.documents.find(
                  (document) => document.category === category,
                );
                const file = files[category];
                return (
                  <li key={category}>
                    <span>
                      <strong>{DOCUMENT_CATEGORY_LABELS[category]}</strong>
                      <br />
                      <span
                        className={`${styles.secondary} ${styles.fileName}`}
                        title={file ? file.name : current?.fileName}
                      >
                        {file
                          ? `New: ${file.name} (${formatFileSize(file.size)})`
                          : current
                            ? current.fileName
                            : 'Not uploaded'}
                      </span>
                      {fileErrors[category] ? (
                        <span className={styles.fileRowError} role="alert">
                          <br />
                          {fileErrors[category]}
                        </span>
                      ) : null}
                    </span>
                    <span className={styles.docSummary}>
                      <button
                        type="button"
                        className={`button button-secondary ${styles.smallButton}`}
                        onClick={() => {
                          setFileTarget(category);
                          fileInput.current?.click();
                        }}
                      >
                        {current || file ? 'Replace' : 'Add'}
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
                            setFiles(({ [category]: _removed, ...rest }) => rest);
                          }}
                        >
                          Undo
                        </button>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
            <input
              ref={fileInput}
              id={ids.file}
              type="file"
              accept="application/pdf,.pdf"
              className="visually-hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file || !fileTarget) return;
                const problem = checkPdfFile(file, maxUploadBytes(defaults.data));
                if (problem) {
                  setFileErrors((current) => ({ ...current, [fileTarget]: problem }));
                  return;
                }
                setFiles((current) => ({ ...current, [fileTarget]: file }));
                setFileErrors(({ [fileTarget]: _cleared, ...rest }) => rest);
              }}
            />
          </section>
        </div>

        <section className={styles.versionCard} aria-label="Preservation checklist">
          <h3>Preservation checklist</h3>
          <ul className={styles.policy}>
            <li>
              <CheckCircleSolidIcon size={20} />
              Original operation values are preserved (version {operation.version}).
            </li>
            <li>
              <CheckCircleSolidIcon size={20} />
              {replaced.length > 0
                ? `Replaced documents (${replaced.map((category) => DOCUMENT_CATEGORY_LABELS[category]).join(', ')}) stay downloadable in history.`
                : 'Existing documents are preserved.'}
            </li>
            <li>
              <CheckCircleSolidIcon size={20} />
              File Number {operation.fileNumber} is preserved.
            </li>
            <li>
              <CheckCircleSolidIcon size={20} />
              Version v{nextVersion} will be linked in the operation history and audit trail.
            </li>
            <li>
              <CheckCircleSolidIcon size={20} />
              The order status stays {ORDER_STATUS_LABELS[operation.order.status]}.
            </li>
          </ul>
        </section>

        <label className={styles.confirmRow}>
          <input
            type="checkbox"
            checked={confirmed}
            aria-invalid={errors.confirmed ? true : undefined}
            onChange={(event) => {
              setConfirmed(event.target.checked);
              setErrors(({ confirmed: _cleared, ...rest }) => rest);
            }}
          />
          I confirm the correction reason and financial adjustment are accurate.
        </label>
        {errors.confirmed ? (
          <p className={styles.inlineError} role="alert">
            <AlertCircleIcon size={18} />
            {errors.confirmed}
          </p>
        ) : null}

        <div className={styles.dialogActions}>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button type="submit" className="button button-primary" disabled={busy} aria-busy={busy}>
            {busy ? 'Saving…' : 'Create correction'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function VersionRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div>
      <dt>{label}:</dt>
      <dd>{value}</dd>
    </div>
  );
}
