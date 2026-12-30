'use client';

import {
  type CreateOperationRequest,
  CreateOperationRequestSchema,
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  DOCUMENT_UPLOAD_FIELDS,
  type DocumentCategory,
  documentCategoryForField,
  HEADERS,
  MAX_PAID_TO_LENGTH,
  MAX_SUPPLIER_REFERENCE_LENGTH,
  OPERATION_FORM_FIELD,
  OPERATION_TYPE_LABELS,
  OPERATION_TYPES,
  OperationConversionSchema,
  OperationDetailSchema,
  OperationEmployeeRefSchema,
  type OperationExpenseTypeOption,
  OperationExpenseTypeOptionSchema,
  type OperationOrder,
  type OperationType,
  ORDER_STATUS_LABELS,
  REQUIRED_DOCUMENT_CATEGORY,
} from '@lcs/contracts';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { type FieldErrors, type Resolver, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';

import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckCircleSolidIcon,
  InfoIcon,
  LockIcon,
} from '../../../components/icons';
import { ConfirmDialog } from '../../../components/records/confirm-dialog';
import { FieldFrame, TextAreaField, TextField } from '../../../components/records/fields';
import {
  clearErrorToasts,
  showInvalidFormToast,
  showToast,
} from '../../../components/toast/toast-store';
import { OrderStatusBadge } from '../../../components/status-badge';
import { apiRequest, queryString } from '../../../lib/api/client';
import { ApiError } from '../../../lib/api/errors';
import { describeApiError } from '../../../lib/api/form-errors';
import { businessToday, rateText } from '../../../lib/format';
import { useSession } from '../../../lib/session/session-provider';
import orderStyles from '../orders/orders.module.css';
import { PartyCombobox } from '../orders/party-combobox';
import { costToCalculate, PaidToOptions, ReferenceWarning } from './cost-detail-parts';
import {
  formatDjf,
  formatFileSize,
  formatUsdCents,
  OPERATIONS_PATH,
  postingPath,
} from './operation-display';
import {
  checkPdfFile,
  maxUploadBytes,
  OrderBar,
  OrderPicker,
  operationQueryKey,
  orderOptionLabel,
  RequirementTag,
  useFormDefaults,
  useOperationOrder,
} from './operation-parts';
import styles from './operations.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

const DEBOUNCE_MS = 350;

interface OperationFormValues {
  orderId: string;
  operationType: OperationType;
  operationDate: string;
  expenseTypeId: string;
  /** Whole days as typed; sent only for Delivery Order. */
  freeTimeDays: string;
  supplierReference: string;
  paidTo: string;
  quantity: string;
  unitCostDjf: string;
  paidByEmployeeId: string;
  remarks: string;
}

type FormField = keyof OperationFormValues;
const FORM_FIELDS: readonly FormField[] = [
  'orderId',
  'operationType',
  'operationDate',
  'expenseTypeId',
  'freeTimeDays',
  'supplierReference',
  'paidTo',
  'quantity',
  'unitCostDjf',
  'paidByEmployeeId',
  'remarks',
];

type DocumentFiles = Partial<Record<DocumentCategory, File>>;
type DocumentErrors = Partial<Record<DocumentCategory, string>>;

function useDebounced<T>(value: T): T {
  const [debounced, setDebounced] = useState(value);
  const serialized = JSON.stringify(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(JSON.parse(serialized) as T);
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [serialized]);
  return debounced;
}

/** The request body; Free Time only for a Delivery Order expense. */
function buildRequest(values: OperationFormValues, deliveryOrder: boolean): CreateOperationRequest {
  const freeTime = values.freeTimeDays.trim();
  return {
    orderId: values.orderId,
    operationType: values.operationType,
    operationDate: values.operationDate,
    expenseTypeId: values.expenseTypeId,
    paidByEmployeeId: values.paidByEmployeeId,
    freeTimeDays:
      deliveryOrder && freeTime !== '' ? (/^\d+$/.test(freeTime) ? Number(freeTime) : NaN) : null,
    supplierReference: values.supplierReference,
    paidTo: values.paidTo,
    quantity: values.quantity,
    unitCostDjf: values.unitCostDjf,
    remarks: values.remarks,
  };
}

/**
 * Client checks with the shared contract (the API checks again, with the
 * rules that need the database: rate on the date, active records, order).
 */
function operationResolver(isDeliveryOrder: () => boolean): Resolver<OperationFormValues> {
  return (values) => {
    const deliveryOrder = isDeliveryOrder();
    const result = CreateOperationRequestSchema.safeParse(buildRequest(values, deliveryOrder));
    const errors: Record<string, { type: string; message: string }> = {};
    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = String(issue.path[0] ?? '');
        if ((FORM_FIELDS as readonly string[]).includes(field)) {
          errors[field] ??= { type: 'validate', message: issue.message };
        }
      }
    }
    if (deliveryOrder && values.freeTimeDays.trim() === '') {
      errors.freeTimeDays = {
        type: 'required',
        message: 'Enter the Free Time for a Delivery Order',
      };
    }
    return Object.keys(errors).length > 0
      ? { values: {}, errors: errors as FieldErrors<OperationFormValues> }
      : { values, errors: {} };
  };
}

/** New operation (approved "Operation form" templates; ADR 0007: created and posted at once). */
export function OperationFormScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const session = useSession();
  const today = businessToday();
  const ids = {
    form: useId(),
    details: useId(),
    documents: useId(),
    fileInput: useId(),
    paidTo: useId(),
  };

  const [order, setOrder] = useState<OperationOrder | null>(null);
  const [changingOrder, setChangingOrder] = useState(false);
  const [paidByLabel, setPaidByLabel] = useState('');
  const [files, setFiles] = useState<DocumentFiles>({});
  const [fileErrors, setFileErrors] = useState<DocumentErrors>({});
  const [confirmLeave, setConfirmLeave] = useState(false);
  const leaving = useRef(false);
  // One key per form: a retry after a lost response returns the operation already posted.
  const idempotencyKey = useRef(crypto.randomUUID());
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileTarget, setFileTarget] = useState<DocumentCategory | null>(null);

  const expenseTypes = useQuery({
    queryKey: [OPERATIONS_PATH, 'expense-type-options'],
    queryFn: ({ signal }) =>
      apiRequest(`${OPERATIONS_PATH}/expense-type-options`, {
        schema: z.array(OperationExpenseTypeOptionSchema),
        signal,
      }),
    staleTime: 60_000,
  });
  const defaults = useFormDefaults(true);
  const uploadLimit = maxUploadBytes(defaults.data);

  const selectedTypeRef = useRef<OperationExpenseTypeOption | undefined>(undefined);
  const form = useForm<OperationFormValues>({
    defaultValues: {
      orderId: params.get('orderId') ?? '',
      operationType: 'DIRECT_SHIPMENT',
      operationDate: today,
      expenseTypeId: '',
      freeTimeDays: '',
      supplierReference: '',
      paidTo: '',
      quantity: '1',
      unitCostDjf: '',
      paidByEmployeeId: '',
      remarks: '',
    },
    resolver: operationResolver(() => selectedTypeRef.current?.systemKey === 'DELIVERY_ORDER'),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
  });
  const { control, formState, setValue, register } = form;
  const values = useWatch({ control }) as OperationFormValues;
  const submitted = formState.isSubmitted;
  const errors = formState.errors;

  const selectedType = (expenseTypes.data ?? []).find((type) => type.id === values.expenseTypeId);
  selectedTypeRef.current = selectedType;
  const deliveryOrder = selectedType?.systemKey === 'DELIVERY_ORDER';

  // The order from the link (?orderId=) or chosen in the picker.
  const linkedOrder = useOperationOrder(
    order === null && values.orderId !== '' ? values.orderId : null,
  );
  useEffect(() => {
    if (linkedOrder.data && order === null) setOrder(linkedOrder.data);
  }, [linkedOrder.data, order]);

  // "Paid by" starts as the signed-in user's employee.
  useEffect(() => {
    const paidBy = defaults.data?.paidBy;
    if (paidBy && form.getValues('paidByEmployeeId') === '') {
      setValue('paidByEmployeeId', paidBy.id);
      setPaidByLabel(`${paidBy.code} · ${paidBy.fullName}`);
    }
  }, [defaults.data, form, setValue]);

  // Rate, amount and USD value, calculated by the API exactly as posting will.
  const cost = costToCalculate(values.quantity, values.unitCostDjf);
  const conversionParams = useDebounced({
    operationDate: values.operationDate,
    ...cost,
  });
  const conversion = useQuery({
    queryKey: [OPERATIONS_PATH, 'conversion', conversionParams],
    queryFn: ({ signal }) =>
      apiRequest(`${OPERATIONS_PATH}/conversion${queryString(conversionParams)}`, {
        schema: OperationConversionSchema,
        signal,
      }),
    enabled:
      /^\d{4}-\d{2}-\d{2}$/.test(conversionParams.operationDate) &&
      conversionParams.operationDate <= today,
    placeholderData: keepPreviousData,
  });

  const dirty = formState.isDirty || Object.keys(files).length > 0;
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty && !leaving.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [dirty]);

  const chooseOrder = (chosen: OperationOrder) => {
    setOrder(chosen);
    setChangingOrder(false);
    setValue('orderId', chosen.id, { shouldDirty: true, shouldValidate: submitted });
  };

  const pickFile = (category: DocumentCategory) => {
    setFileTarget(category);
    fileInput.current?.click();
  };

  const invoiceMissing = submitted && !files[REQUIRED_DOCUMENT_CATEGORY];

  const onSubmit = form.handleSubmit(
    async (submittedValues) => {
      clearErrorToasts();
      if (!files[REQUIRED_DOCUMENT_CATEGORY]) {
        setFileErrors((current) => ({
          ...current,
          [REQUIRED_DOCUMENT_CATEGORY]:
            'Attach the PDF invoice. It is required to post the operation',
        }));
        showToast({ tone: 'error', text: 'Attach the PDF Invoice Attachment.' });
        return;
      }
      const body = new FormData();
      body.append(
        OPERATION_FORM_FIELD,
        JSON.stringify(buildRequest(submittedValues, deliveryOrder)),
      );
      for (const category of DOCUMENT_CATEGORIES) {
        const file = files[category];
        if (file) body.append(DOCUMENT_UPLOAD_FIELDS[category], file, file.name);
      }
      try {
        const created = await apiRequest(OPERATIONS_PATH, {
          method: 'POST',
          body,
          headers: { [HEADERS.idempotencyKey]: idempotencyKey.current },
          schema: OperationDetailSchema,
        });
        queryClient.setQueryData(operationQueryKey(created.id), created);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: [OPERATIONS_PATH, 'list'] }),
          // The order's status may have moved.
          queryClient.invalidateQueries({ queryKey: ['/orders'] }),
          queryClient.invalidateQueries({ queryKey: [OPERATIONS_PATH, 'order'] }),
        ]);
        leaving.current = true;
        showToast({
          tone: 'success',
          text: `Operation ${created.fileNumber} was posted with its documents.`,
        });
        router.push(`/operations/${created.id}`);
      } catch (error) {
        let marked = false;
        if (error instanceof ApiError) {
          const documentErrors: DocumentErrors = {};
          for (const [field, message] of Object.entries(error.fields)) {
            const category = documentCategoryForField(field);
            if (category) {
              documentErrors[category] = message;
              marked = true;
            } else if ((FORM_FIELDS as readonly string[]).includes(field)) {
              form.setError(field as FormField, { type: 'server', message });
              marked = true;
            }
          }
          setFileErrors(documentErrors);
        }
        showToast({
          tone: 'error',
          text: marked
            ? 'Check the highlighted fields.'
            : describeApiError(error, 'The operation was not posted'),
        });
      }
    },
    () => {
      if (!files[REQUIRED_DOCUMENT_CATEGORY]) {
        setFileErrors((current) => ({
          ...current,
          [REQUIRED_DOCUMENT_CATEGORY]:
            'Attach the PDF invoice. It is required to post the operation',
        }));
      }
      showInvalidFormToast();
    },
  );

  const leave = () => {
    leaving.current = true;
    router.push(order ? `/operations?orderId=${order.id}` : '/operations');
  };

  const closedOrder = order !== null && !order.acceptsOperations;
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

      {order && !changingOrder ? (
        <OrderBar
          order={order}
          action={
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setChangingOrder(true);
              }}
            >
              Change order
            </button>
          }
        />
      ) : (
        <div className={styles.orderPickerRow}>
          <OrderPicker
            id="field-orderId"
            label="Order"
            required
            scope="open"
            value={values.orderId}
            selectedLabel={order ? orderOptionLabel(order) : ''}
            error={errors.orderId?.message}
            hint="Orders that are not Completed"
            onSelect={chooseOrder}
          />
          {order ? (
            <div className={styles.orderPickerActions}>
              <button
                type="button"
                className={orderStyles.linkButton}
                onClick={() => {
                  setChangingOrder(false);
                }}
              >
                Keep order {order.orderNumber}
              </button>
            </div>
          ) : null}
        </div>
      )}

      {closedOrder ? (
        <p className={`${orderStyles.banner} ${orderStyles.bannerLocked}`}>
          <LockIcon size={24} />
          <strong>
            Order {order.orderNumber} is Completed and takes no new operations. Choose another
            order.
          </strong>
        </p>
      ) : null}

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
        onSubmit={(event) => void onSubmit(event)}
      >
        <div className={styles.formColumns}>
          <section aria-labelledby={ids.details}>
            <h2 id={ids.details} className={styles.panelTitle}>
              Operation details
            </h2>
            <div className={styles.formRows}>
              <fieldset className={orderStyles.segmentedField}>
                <legend className="form-label">
                  Operation type
                  <span className={orderStyles.required} aria-hidden="true">
                    *
                  </span>
                </legend>
                <div className={orderStyles.segmented}>
                  {OPERATION_TYPES.map((type) => (
                    <label
                      key={type}
                      className={`${orderStyles.segment}${values.operationType === type ? ` ${orderStyles.segmentActive}` : ''}`}
                    >
                      <input
                        type="radio"
                        value={type}
                        className="visually-hidden"
                        {...register('operationType')}
                      />
                      {OPERATION_TYPE_LABELS[type]}
                    </label>
                  ))}
                </div>
              </fieldset>

              <TextField
                form={form}
                name="operationDate"
                label="Operation date"
                type="date"
                required
              />

              <FieldFrame
                id="field-expenseTypeId"
                label="Expense Type"
                required
                error={errors.expenseTypeId?.message}
              >
                <select
                  id="field-expenseTypeId"
                  className="form-control"
                  aria-required
                  aria-invalid={errors.expenseTypeId ? true : undefined}
                  aria-describedby={errors.expenseTypeId ? 'field-expenseTypeId-error' : undefined}
                  {...register('expenseTypeId', {
                    onChange: () => {
                      if (selectedTypeRef.current?.systemKey !== 'DELIVERY_ORDER') {
                        setValue('freeTimeDays', '');
                      }
                    },
                  })}
                >
                  <option value="">
                    {expenseTypes.isPending ? 'Loading…' : 'Select an expense type'}
                  </option>
                  {(expenseTypes.data ?? []).map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.name}
                    </option>
                  ))}
                </select>
              </FieldFrame>

              {deliveryOrder ? (
                <FieldFrame
                  id="field-freeTimeDays"
                  label="Free Time"
                  required
                  hint="Required for a Delivery Order"
                  error={errors.freeTimeDays?.message}
                >
                  <div className={styles.suffixInput}>
                    <input
                      id="field-freeTimeDays"
                      className="form-control"
                      inputMode="numeric"
                      autoComplete="off"
                      aria-required
                      aria-invalid={errors.freeTimeDays ? true : undefined}
                      aria-describedby={
                        errors.freeTimeDays ? 'field-freeTimeDays-error' : 'field-freeTimeDays-hint'
                      }
                      {...register('freeTimeDays')}
                    />
                    <span aria-hidden="true">days</span>
                  </div>
                </FieldFrame>
              ) : null}

              <TextField
                form={form}
                name="supplierReference"
                label="Supplier reference"
                required
                maxLength={MAX_SUPPLIER_REFERENCE_LENGTH}
                hint="The number on the supplier's invoice"
              />
              <ReferenceWarning reference={values.supplierReference} />

              <FieldFrame
                id="field-paidTo"
                label="Paid to"
                hint="Who received the money, for example the port or a shipping line"
                error={errors.paidTo?.message}
              >
                <input
                  id="field-paidTo"
                  className="form-control"
                  autoComplete="off"
                  list={ids.paidTo}
                  maxLength={MAX_PAID_TO_LENGTH}
                  aria-invalid={errors.paidTo ? true : undefined}
                  aria-describedby={errors.paidTo ? 'field-paidTo-error' : 'field-paidTo-hint'}
                  {...register('paidTo')}
                />
                <PaidToOptions id={ids.paidTo} typed={values.paidTo} />
              </FieldFrame>

              <div className={styles.costRow}>
                <TextField
                  form={form}
                  name="quantity"
                  label="Quantity"
                  inputMode="decimal"
                  required
                />
                <TextField
                  form={form}
                  name="unitCostDjf"
                  label="Unit cost (DJF)"
                  inputMode="decimal"
                  required
                />
              </div>

              <div>
                <span className="form-label">Amount (quantity × unit cost)</span>
                <p className={styles.readonlyValue} aria-live="polite">
                  {cost && conversion.data?.amountDjf ? formatDjf(conversion.data.amountDjf) : '—'}
                </p>
              </div>

              <div>
                <span className="form-label">Saved rate</span>
                <p className={styles.readonlyValue} aria-live="polite">
                  {conversion.data?.rate
                    ? rateText('DJF', conversion.data.rate.unitsPerUsd)
                    : conversion.data
                      ? 'No DJF rate is in force on this date'
                      : '—'}
                </p>
              </div>
              <div>
                <span className="form-label">Converted USD</span>
                <p className={styles.readonlyValue} aria-live="polite">
                  {cost && conversion.data?.amountUsd
                    ? formatUsdCents(conversion.data.amountUsd)
                    : '—'}
                </p>
              </div>

              <PartyCombobox
                id="field-paidByEmployeeId"
                label="Paid by"
                required
                placeholder="Search employees"
                path={`${OPERATIONS_PATH}/employee-options`}
                schema={OperationEmployeeRefSchema}
                toOption={(employee) => ({
                  id: employee.id,
                  label: `${employee.code} · ${employee.fullName}`,
                })}
                value={values.paidByEmployeeId}
                selectedLabel={paidByLabel}
                hint="The employee whose balance carries this expense"
                error={errors.paidByEmployeeId?.message}
                onSelect={(option) => {
                  setPaidByLabel(option.label);
                  setValue('paidByEmployeeId', option.id, {
                    shouldDirty: true,
                    shouldValidate: submitted,
                  });
                }}
              />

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
                                  setFiles(({ [category]: _removed, ...rest }) => rest);
                                  setFileErrors(({ [category]: _cleared, ...rest }) => rest);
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
                if (!file || !fileTarget) return;
                const problem = checkPdfFile(file, uploadLimit);
                if (problem) {
                  setFileErrors((current) => ({ ...current, [fileTarget]: problem }));
                  return;
                }
                setFiles((current) => ({ ...current, [fileTarget]: file }));
                setFileErrors(({ [fileTarget]: _cleared, ...rest }) => rest);
              }}
            />
            <p className={styles.mutedText}>
              <InfoIcon size={18} />
              PDF only, at most {formatFileSize(uploadLimit)} per file. Each file is checked when
              the operation is posted.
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
              if (dirty) setConfirmLeave(true);
              else leave();
            }}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={formState.isSubmitting || closedOrder}
            aria-busy={formState.isSubmitting}
          >
            {formState.isSubmitting ? 'Posting…' : 'Create & post operation'}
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
