'use client';

import {
  type CreateOperationRequest,
  CreateOperationRequestSchema,
  DOCUMENT_CATEGORIES,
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
  type OperationDetail,
  OperationDetailSchema,
  OperationEmployeeRefSchema,
  type OperationExpenseTypeOption,
  OperationExpenseTypeOptionSchema,
  type OperationOrder,
  type OperationType,
  REQUIRED_DOCUMENT_CATEGORY,
} from '@lcs/contracts';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { type FieldErrors, type Resolver, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';

import { LockIcon } from '../../../components/icons';
import { FieldFrame, TextField } from '../../../components/records/fields';
import {
  clearErrorToasts,
  showInvalidFormToast,
  showToast,
} from '../../../components/toast/toast-store';
import { apiRequest, queryString } from '../../../lib/api/client';
import { ApiError } from '../../../lib/api/errors';
import { describeApiError } from '../../../lib/api/form-errors';
import { businessToday } from '../../../lib/format';
import orderStyles from '../orders/orders.module.css';
import { PartyCombobox } from '../orders/party-combobox';
import { costToCalculate, PaidToOptions, ReferenceWarning } from './cost-detail-parts';
import { OPERATIONS_PATH } from './operation-display';
import {
  checkPdfFile,
  maxUploadBytes,
  OrderBar,
  OrderPicker,
  operationQueryKey,
  orderOptionLabel,
  useFormDefaults,
  useOperationOrder,
} from './operation-parts';
import styles from './operations.module.css';

/**
 * State and fields of a new operation, shared by the full form
 * (`/operations/new`) and Quick payment (`/operations/quick`). Both send the
 * same request, so one set of checks and one way of posting serves both.
 */

const DEBOUNCE_MS = 350;

export interface OperationFormValues {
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

const INVOICE_MISSING = 'Attach the PDF invoice. It is required to post the operation';

/**
 * The form for another cost on the same order: what describes the payment
 * just saved is cleared; the order, type, date and Paid by stay.
 */
export function valuesForNextCost(saved: OperationFormValues): OperationFormValues {
  return {
    ...saved,
    expenseTypeId: '',
    freeTimeDays: '',
    supplierReference: '',
    paidTo: '',
    quantity: '1',
    unitCostDjf: '',
    remarks: '',
  };
}

/** An empty form, dated today; Paid by is filled in when the form's defaults arrive. */
function emptyValues(orderId: string, today: string): OperationFormValues {
  return {
    orderId,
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
  };
}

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

/** State of a new operation, from an empty form to the posted record (ADR 0007, ADR 0014). */
export function useNewOperationForm() {
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const today = businessToday();

  const [order, setOrder] = useState<OperationOrder | null>(null);
  const [changingOrder, setChangingOrder] = useState(false);
  const [paidByLabel, setPaidByLabel] = useState('');
  const [files, setFiles] = useState<DocumentFiles>({});
  const [fileErrors, setFileErrors] = useState<DocumentErrors>({});
  const leaving = useRef(false);
  const posting = useRef(false);
  // One key per operation: a retry after a lost response returns the one already posted.
  const idempotencyKey = useRef(crypto.randomUUID());
  // The last attempt ended without an answer from the API, so it may have been posted.
  const unconfirmed = useRef(false);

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
    defaultValues: emptyValues(params.get('orderId') ?? '', today),
    resolver: operationResolver(() => selectedTypeRef.current?.systemKey === 'DELIVERY_ORDER'),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
  });
  const { control, formState, setValue } = form;
  const values = useWatch({ control }) as OperationFormValues;
  const submitted = formState.isSubmitted;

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
  const currentConversion = { operationDate: values.operationDate, ...cost };
  const conversionParams = useDebounced(currentConversion);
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
  /** False while `conversion` still answers for values typed earlier. */
  const conversionCurrent =
    !conversion.isPlaceholderData &&
    JSON.stringify(conversionParams) === JSON.stringify(currentConversion);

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

  /** Keeps the PDF when it passes the first checks; otherwise shows why not. */
  const attach = (category: DocumentCategory, file: File) => {
    const problem = checkPdfFile(file, uploadLimit);
    if (problem) {
      setFileErrors((current) => ({ ...current, [category]: problem }));
      return;
    }
    setFiles((current) => ({ ...current, [category]: file }));
    setFileErrors(({ [category]: _cleared, ...rest }) => rest);
  };

  const detach = (category: DocumentCategory) => {
    setFiles(({ [category]: _removed, ...rest }) => rest);
    setFileErrors(({ [category]: _cleared, ...rest }) => rest);
  };

  const markInvoiceMissing = () => {
    setFileErrors((current) => ({ ...current, [REQUIRED_DOCUMENT_CATEGORY]: INVOICE_MISSING }));
  };

  const showPostingError = (error: unknown) => {
    // A 4xx answer is a refusal; anything else may have been posted before the answer was lost.
    const refused = error instanceof ApiError && error.status >= 400 && error.status < 500;
    if (
      unconfirmed.current &&
      error instanceof ApiError &&
      error.code === 'CONFLICT' &&
      Object.keys(error.fields).length === 0
    ) {
      showToast({
        tone: 'error',
        text: "Your earlier attempt was saved, before the last changes. Check the order's operations before entering this cost again.",
      });
      return;
    }
    if (!refused) unconfirmed.current = true;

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
  };

  const post = async (checked: OperationFormValues): Promise<OperationDetail | null> => {
    clearErrorToasts();
    if (!files[REQUIRED_DOCUMENT_CATEGORY]) {
      markInvoiceMissing();
      showToast({ tone: 'error', text: 'Attach the PDF Invoice Attachment.' });
      return null;
    }
    const body = new FormData();
    body.append(OPERATION_FORM_FIELD, JSON.stringify(buildRequest(checked, deliveryOrder)));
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
      // The order's status, both balances, the ledger and the reports may have changed:
      // every screen loads its data again when it is next opened.
      await queryClient.invalidateQueries({ refetchType: 'none' });
      queryClient.setQueryData(operationQueryKey(created.id), created);
      return created;
    } catch (error) {
      showPostingError(error);
      return null;
    }
  };

  /** Checks and posts the form; `onPosted` runs only when the operation was created. */
  const submit = async (onPosted: (created: OperationDetail) => void): Promise<void> => {
    // A second tap before the buttons are disabled, or while the next page opens.
    if (posting.current || leaving.current) return;
    posting.current = true;
    const result: { created: OperationDetail | null } = { created: null };
    try {
      await form.handleSubmit(
        async (checked) => {
          result.created = await post(checked);
        },
        () => {
          if (!files[REQUIRED_DOCUMENT_CATEGORY]) markInvoiceMissing();
          showInvalidFormToast();
        },
      )();
    } finally {
      posting.current = false;
    }
    if (result.created) onPosted(result.created);
  };

  const clearAttempt = () => {
    idempotencyKey.current = crypto.randomUUID();
    unconfirmed.current = false;
    setFiles({});
    setFileErrors({});
  };

  /** Starts another cost on the order of the one just posted. */
  const startNext = (created: OperationDetail) => {
    clearAttempt();
    // With the status that posting may have moved.
    setOrder(created.order);
    form.reset(valuesForNextCost(form.getValues()));
  };

  /** Back to an empty form, without an order and with everything else as first filled in. */
  const startOver = () => {
    clearAttempt();
    setOrder(null);
    setChangingOrder(false);
    const paidBy = defaults.data?.paidBy;
    setPaidByLabel(paidBy ? `${paidBy.code} · ${paidBy.fullName}` : '');
    form.reset({ ...emptyValues('', businessToday()), paidByEmployeeId: paidBy?.id ?? '' });
  };

  return {
    form,
    values,
    errors: formState.errors,
    submitting: formState.isSubmitting,
    submitted,
    dirty,
    /** Set before moving to another page, so the browser does not ask about unsaved changes. */
    leaving,
    order,
    chooseOrder,
    changingOrder,
    setChangingOrder,
    /** A linked order that is Completed takes no operations (ADR 0007). */
    closedOrder: order !== null && !order.acceptsOperations,
    expenseTypes,
    selectedType,
    deliveryOrder,
    cost,
    conversion: conversion.data,
    conversionCurrent,
    paidByLabel,
    setPaidByLabel,
    files,
    fileErrors,
    uploadLimit,
    attach,
    detach,
    submit,
    startNext,
    startOver,
    /** The signed-in user has no employee to fill in, so Paid by must be chosen. */
    paidByNotFilledIn: defaults.isFetched && !defaults.data?.paidBy,
  };
}

type NewOperationForm = ReturnType<typeof useNewOperationForm>;

interface FieldsProps {
  readonly operation: NewOperationForm;
}

/** The chosen order with its customer, or the picker (B/L, customer or container number). */
export function OperationOrderField({ operation }: FieldsProps) {
  const { order, changingOrder, setChangingOrder, values, errors, chooseOrder } = operation;
  return (
    <>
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

      {order && operation.closedOrder ? (
        <p className={`${orderStyles.banner} ${orderStyles.bannerLocked}`}>
          <LockIcon size={24} />
          <strong>
            Order {order.orderNumber} is Completed and takes no new operations. Choose another
            order.
          </strong>
        </p>
      ) : null}
    </>
  );
}

export function OperationTypeField({ operation }: FieldsProps) {
  return (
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
            className={`${orderStyles.segment}${operation.values.operationType === type ? ` ${orderStyles.segmentActive}` : ''}`}
          >
            <input
              type="radio"
              value={type}
              className="visually-hidden"
              {...operation.form.register('operationType')}
            />
            {OPERATION_TYPE_LABELS[type]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function OperationDateField({ operation }: FieldsProps) {
  return (
    <TextField
      form={operation.form}
      name="operationDate"
      label="Operation date"
      type="date"
      required
    />
  );
}

/** Expense Type and, for a Delivery Order, its Free Time. */
export function ExpenseTypeFields({ operation }: FieldsProps) {
  const { form, errors, expenseTypes } = operation;
  return (
    <>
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
          {...form.register('expenseTypeId', {
            onChange: (event: { target: { value: string } }) => {
              const chosen = (expenseTypes.data ?? []).find(
                (type) => type.id === event.target.value,
              );
              if (chosen?.systemKey !== 'DELIVERY_ORDER') form.setValue('freeTimeDays', '');
            },
          })}
        >
          <option value="">{expenseTypes.isPending ? 'Loading…' : 'Select an expense type'}</option>
          {(expenseTypes.data ?? []).map((type) => (
            <option key={type.id} value={type.id}>
              {type.name}
            </option>
          ))}
        </select>
      </FieldFrame>

      {operation.deliveryOrder ? (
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
              {...form.register('freeTimeDays')}
            />
            <span aria-hidden="true">days</span>
          </div>
        </FieldFrame>
      ) : null}
    </>
  );
}

/** The supplier's reference, with a warning when it is already on another operation. */
export function SupplierReferenceField({ operation }: FieldsProps) {
  return (
    <>
      <TextField
        form={operation.form}
        name="supplierReference"
        label="Supplier reference"
        required
        maxLength={MAX_SUPPLIER_REFERENCE_LENGTH}
        hint="The number on the supplier's invoice"
      />
      <ReferenceWarning reference={operation.values.supplierReference} />
    </>
  );
}

export function PaidToField({ operation }: FieldsProps) {
  const { form, values, errors } = operation;
  const paidToListId = useId();
  return (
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
        list={paidToListId}
        maxLength={MAX_PAID_TO_LENGTH}
        aria-invalid={errors.paidTo ? true : undefined}
        aria-describedby={errors.paidTo ? 'field-paidTo-error' : 'field-paidTo-hint'}
        {...form.register('paidTo')}
      />
      <PaidToOptions id={paidToListId} typed={values.paidTo} />
    </FieldFrame>
  );
}

export function QuantityField({ operation }: FieldsProps) {
  return (
    <TextField
      form={operation.form}
      name="quantity"
      label="Quantity"
      inputMode="decimal"
      required
    />
  );
}

export function UnitCostField({
  operation,
  label = 'Unit cost (DJF)',
}: FieldsProps & { readonly label?: string }) {
  return (
    <TextField
      form={operation.form}
      name="unitCostDjf"
      label={label}
      inputMode="decimal"
      required
    />
  );
}

/** Supplier reference, Paid to, quantity and unit cost (ADR 0014). */
export function CostDetailFields({ operation }: FieldsProps) {
  return (
    <>
      <SupplierReferenceField operation={operation} />
      <PaidToField operation={operation} />
      <div className={styles.costRow}>
        <QuantityField operation={operation} />
        <UnitCostField operation={operation} />
      </div>
    </>
  );
}

export function PaidByField({ operation }: FieldsProps) {
  return (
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
      value={operation.values.paidByEmployeeId}
      selectedLabel={operation.paidByLabel}
      hint="The employee whose balance carries this expense"
      error={operation.errors.paidByEmployeeId?.message}
      onSelect={(option) => {
        operation.setPaidByLabel(option.label);
        operation.form.setValue('paidByEmployeeId', option.id, {
          shouldDirty: true,
          shouldValidate: operation.submitted,
        });
      }}
    />
  );
}
