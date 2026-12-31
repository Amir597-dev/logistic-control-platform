'use client';

import {
  BULK_QUANTITY_UNIT_LABELS,
  BULK_QUANTITY_UNITS,
  CONTAINER_SIZE_LABELS,
  CONTAINER_SIZES,
  MAX_PLANNED_CONTAINERS,
  MAX_CATEGORY_TEXT,
  normalizeOrderNumber,
  NOT_SET_LABEL,
  ORDER_CATEGORIES,
  ORDER_CATEGORY_FIELD_LABELS,
  ORDER_NUMBER_PATTERN,
  OrderAgentOptionSchema,
  OrderChargesSchema,
  OrderCustomerOptionSchema,
  type OrderDetail,
  OrderDetailSchema,
  OrderNumberAvailabilitySchema,
  SHIPMENT_TYPE_LABELS,
  type ShipmentType,
  WeightTonsSchema,
} from '@lcs/contracts';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import {
  type FieldPath,
  useFieldArray,
  useForm,
  type UseFormRegisterReturn,
  useWatch,
} from 'react-hook-form';

import {
  AlertCircleIcon,
  CalendarIcon,
  CheckCircleIcon,
  CheckCircleSolidIcon,
  ContainerIcon,
  InfoIcon,
  LayersIcon,
  LockIcon,
  MinusIcon,
  PlusIcon,
  UserIcon,
  UsersIcon,
} from '../../../components/icons';
import { ConfirmDialog } from '../../../components/records/confirm-dialog';
import { FieldFrame, SelectField, TextField } from '../../../components/records/fields';
import { Notice } from '../../../components/records/notice';
import {
  clearErrorToasts,
  showInvalidFormToast,
  showToast,
} from '../../../components/toast/toast-store';
import { OrderStatusBadge } from '../../../components/status-badge';
import { apiRequest, queryString } from '../../../lib/api/client';
import { ApiError } from '../../../lib/api/errors';
import { describeApiError } from '../../../lib/api/form-errors';
import { businessToday, formatDateTime } from '../../../lib/format';
import {
  agentLabel,
  categoryLabel,
  categoryWithCode,
  customerLabel,
  planText,
} from './order-display';
import {
  buildOrderRequest,
  droppedCategoryFields,
  emptyOrderValues,
  filledContainerCount,
  formFieldForPath,
  orderFormResolver,
  type OrderFormValues,
  orderToValues,
  syncContainerRows,
} from './order-form-model';
import { ChargesPanel, ORDERS_PATH, orderQueryKey, useOrder } from './order-parts';
import styles from './orders.module.css';
import { PartyCombobox } from './party-combobox';

const DEBOUNCE_MS = 350;

function useDebouncedValue<T>(value: T, delay = DEBOUNCE_MS): T {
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

/** New order (`orderId` absent) or Edit order. */
export function OrderFormScreen({ orderId }: { readonly orderId?: string }) {
  if (!orderId) return <OrderForm initial={null} />;
  return <EditOrderLoader orderId={orderId} />;
}

function EditOrderLoader({ orderId }: { readonly orderId: string }) {
  const order = useOrder(orderId);
  if (order.isPending) {
    return (
      <div className="page-container">
        <p className="helper-text" role="status">
          Loading the order…
        </p>
      </div>
    );
  }
  if (order.isError) {
    return (
      <div className="page-container">
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(order.error, 'The order could not be loaded'),
          }}
        />
        <Link href="/orders">Back to orders</Link>
      </div>
    );
  }
  if (!order.data.editable.order) {
    return (
      <div className="page-container">
        <Breadcrumb current={order.data.orderNumber} orderId={order.data.id} />
        <p className={`${styles.banner} ${styles.bannerLocked}`}>
          <LockIcon size={28} />
          <span className={styles.bannerDivider} aria-hidden="true" />
          <strong>
            Completed order — shipment totals are locked and the order cannot be edited.
          </strong>
        </p>
        <Link href={`/orders/${order.data.id}`}>Back to the order</Link>
      </div>
    );
  }
  return <OrderForm key={order.data.id} initial={order.data} />;
}

function Breadcrumb({ current, orderId }: { readonly current: string; readonly orderId?: string }) {
  return (
    <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
      <ol>
        <li>
          <Link href="/orders">Orders</Link>
        </li>
        {orderId ? (
          <li>
            <Link href={`/orders/${orderId}`}>{current}</Link>
          </li>
        ) : (
          <li aria-current="page">{current}</li>
        )}
      </ol>
    </nav>
  );
}

type CheckState = 'ok' | 'error' | 'todo';

function OrderForm({ initial }: { readonly initial: OrderDetail | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const ids = { form: useId(), charges: useId(), checks: useId(), conflict: useId() };
  const today = businessToday();

  // The saved order the form was loaded from: its version, rules and labels.
  const [base, setBase] = useState(initial);
  const versionRef = useRef<number | null>(initial?.version ?? null);
  const isEdit = base !== null;

  const form = useForm<OrderFormValues>({
    defaultValues: initial ? orderToValues(initial) : emptyOrderValues(today),
    resolver: orderFormResolver(() => versionRef.current),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
  });
  const { control, formState, getValues, setValue, register } = form;
  const rows = useFieldArray({ control, name: 'containers' });
  const values = useWatch({ control }) as OrderFormValues;

  const [labels, setLabels] = useState({
    customer: initial ? customerLabel(initial.customer) : '',
    agent: initial ? agentLabel(initial.agent) : '',
  });
  const [conflict, setConflict] = useState<OrderDetail | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const leaving = useRef(false);
  // Values of another category that saving clears: asked once per save.
  const [confirmClear, setConfirmClear] = useState(false);
  const clearConfirmed = useRef(false);

  const editable = base?.editable ?? {
    order: true,
    orderNumber: true,
    customer: true,
    shipmentType: true,
    shipmentTotals: true,
  };
  // Containers on a committed waybill are shown, not edited (ADR 0008).
  const waybillByContainer = new Map(
    (base?.containers ?? []).flatMap((container) =>
      container.waybillNumber ? [[container.id, container.waybillNumber] as const] : [],
    ),
  );
  const submitted = formState.isSubmitted;
  const exitHref = base ? `/orders/${base.id}` : '/orders';

  // Unsaved changes survive an accidental reload or tab close only with the browser's confirmation.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (formState.isDirty && !leaving.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [formState.isDirty]);

  // Early warning for a taken order number (the save checks again).
  const typedNumber = normalizeOrderNumber(values.orderNumber);
  const numberToCheck = useDebouncedValue(typedNumber);
  const checkNumber =
    ORDER_NUMBER_PATTERN.test(numberToCheck) && numberToCheck !== base?.orderNumber;
  const availability = useQuery({
    queryKey: [ORDERS_PATH, 'number-availability', numberToCheck, base?.id],
    queryFn: ({ signal }) =>
      apiRequest(
        `${ORDERS_PATH}/number-availability${queryString({ orderNumber: numberToCheck, exceptId: base?.id })}`,
        { schema: OrderNumberAvailabilitySchema, signal },
      ),
    enabled: checkNumber,
    staleTime: 10_000,
  });
  const numberTaken =
    checkNumber &&
    numberToCheck === typedNumber &&
    availability.data?.orderNumber === typedNumber &&
    !availability.data.available;

  // Charges, calculated by the API exactly as saving will.
  const weightValid = WeightTonsSchema.safeParse(values.bulkWeightTons).success;
  const previewParams = useDebouncedValue({
    orderDate: values.orderDate,
    shipmentType: values.shipmentType,
    planned20ft: values.shipmentType === 'CONTAINER' ? values.planned20ft : undefined,
    planned40ft: values.shipmentType === 'CONTAINER' ? values.planned40ft : undefined,
    weightTons:
      values.shipmentType === 'BULK' && weightValid
        ? values.bulkWeightTons.replace(/,/g, '')
        : undefined,
  });
  const previewReady =
    /^\d{4}-\d{2}-\d{2}$/.test(previewParams.orderDate) &&
    previewParams.orderDate <= today &&
    (previewParams.shipmentType === 'BULK'
      ? previewParams.weightTons !== undefined
      : (previewParams.planned20ft ?? 0) + (previewParams.planned40ft ?? 0) > 0);
  const preview = useQuery({
    queryKey: [ORDERS_PATH, 'charge-preview', previewParams],
    queryFn: ({ signal }) =>
      apiRequest(`${ORDERS_PATH}/charge-preview${queryString(previewParams)}`, {
        schema: OrderChargesSchema,
        signal,
      }),
    enabled: previewReady,
    placeholderData: keepPreviousData,
  });

  const resyncRows = (planned20ft: number, planned40ft: number) => {
    rows.replace(syncContainerRows(getValues('containers'), planned20ft, planned40ft));
  };

  const setPlan = (field: 'planned20ft' | 'planned40ft', next: number) => {
    const clamped = Math.min(MAX_PLANNED_CONTAINERS, Math.max(0, next));
    setValue(field, clamped, { shouldDirty: true, shouldValidate: submitted });
    const plan = { planned20ft: getValues('planned20ft'), planned40ft: getValues('planned40ft') };
    resyncRows(plan.planned20ft, plan.planned40ft);
  };

  const setShipmentType = (type: ShipmentType) => {
    if (!editable.shipmentType || type === getValues('shipmentType')) return;
    setValue('shipmentType', type, { shouldDirty: true, shouldValidate: submitted });
    if (type === 'CONTAINER') resyncRows(getValues('planned20ft'), getValues('planned40ft'));
  };

  const loadLatest = (latest: OrderDetail) => {
    setBase(latest);
    versionRef.current = latest.version;
    setLabels({ customer: customerLabel(latest.customer), agent: agentLabel(latest.agent) });
    form.reset(orderToValues(latest));
    setConflict(null);
    showToast({
      tone: 'info',
      text: 'The latest saved values are loaded. Apply your changes again.',
    });
  };

  const onSubmit = form.handleSubmit(async (submittedValues) => {
    clearErrorToasts();
    const clearAllowed = clearConfirmed.current;
    clearConfirmed.current = false;
    if (numberTaken) {
      showInvalidFormToast();
      return;
    }
    if (!clearAllowed && droppedCategoryFields(submittedValues).length > 0) {
      setConfirmClear(true);
      return;
    }
    const { body, rowIndexes } = buildOrderRequest(submittedValues, versionRef.current);
    try {
      const saved = base
        ? await apiRequest(`${ORDERS_PATH}/${base.id}`, {
            method: 'PUT',
            body,
            schema: OrderDetailSchema,
          })
        : await apiRequest(ORDERS_PATH, { method: 'POST', body, schema: OrderDetailSchema });
      queryClient.setQueryData(orderQueryKey(saved.id), saved);
      await queryClient.invalidateQueries({ queryKey: [ORDERS_PATH, 'list'] });
      leaving.current = true;
      showToast({
        tone: 'success',
        text: base
          ? `Order ${saved.orderNumber} was saved.`
          : `Order ${saved.orderNumber} was created with its automatic charges.`,
      });
      router.push(`/orders/${saved.id}`);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT' && base) {
        try {
          const latest = await apiRequest(`${ORDERS_PATH}/${base.id}`, {
            schema: OrderDetailSchema,
          });
          queryClient.setQueryData(orderQueryKey(latest.id), latest);
          setConflict(latest);
        } catch (reloadError) {
          showToast({ tone: 'error', text: describeApiError(reloadError) });
        }
        return;
      }
      let marked = false;
      if (error instanceof ApiError) {
        for (const [path, message] of Object.entries(error.fields)) {
          const field = formFieldForPath(path, rowIndexes);
          if (field) {
            form.setError(field as FieldPath<OrderFormValues>, { type: 'server', message });
            marked = true;
          }
        }
      }
      showToast({
        tone: 'error',
        text: marked ? 'Check the highlighted fields.' : describeApiError(error),
      });
    }
  }, showInvalidFormToast);

  const leave = () => {
    leaving.current = true;
    router.push(exitHref);
  };

  // ---------------------------------------------------------------- checks
  const errors = formState.errors;
  const dropped = droppedCategoryFields(values)
    .map((field) => {
      const value =
        field === 'partialShipment'
          ? values.partialShipment === 'YES'
            ? 'Yes'
            : 'No'
          : values[field].trim();
      return `${ORDER_CATEGORY_FIELD_LABELS[field]} (${value})`;
    })
    .join(' and ');
  const filled = filledContainerCount(values);
  const plannedTotal = values.planned20ft + values.planned40ft;
  const state = (hasError: boolean, done: boolean): CheckState =>
    hasError ? 'error' : done ? 'ok' : 'todo';
  const checks: { label: string; state: CheckState }[] = [
    {
      label: numberTaken ? `Duplicate B/L number (${typedNumber})` : 'Order number',
      state: state(numberTaken || Boolean(errors.orderNumber), values.orderNumber.trim() !== ''),
    },
    {
      label: 'Category',
      state: state(
        Boolean(
          errors.category ??
          errors.atdRtaOperation ??
          errors.eslOperation ??
          errors.partialShipment,
        ),
        values.category !== '',
      ),
    },
    { label: 'Order date', state: state(Boolean(errors.orderDate), values.orderDate !== '') },
    {
      label: 'Parties',
      state: state(
        Boolean(errors.customerId ?? errors.agentId),
        values.customerId !== '' && values.agentId !== '',
      ),
    },
    {
      label: 'Shipment',
      state: state(
        Boolean(errors.goodsDescription ?? errors.remarks ?? errors.shipmentType),
        values.goodsDescription.trim() !== '',
      ),
    },
    ...(values.shipmentType === 'BULK'
      ? [
          {
            label: 'Bulk details',
            state: state(
              Boolean(errors.bulkQuantity ?? errors.bulkWeightTons ?? errors.bulkQuantityUnit),
              values.bulkQuantity !== '' && values.bulkWeightTons !== '',
            ),
          },
        ]
      : [
          {
            label: 'Container plan',
            state: state(Boolean(errors.planned20ft ?? errors.planned40ft), plannedTotal > 0),
          },
          {
            label: `Container details (${String(filled)} of ${String(plannedTotal)})`,
            state: state(Boolean(errors.containers), filled === plannedTotal && plannedTotal > 0),
          },
        ]),
  ];
  const errorCount = checks.filter((check) => check.state === 'error').length;

  // ------------------------------------------------------------- rendering
  const title = isEdit ? 'Edit order' : 'New order';
  return (
    <div className="page-container">
      <Breadcrumb current={base ? base.orderNumber : 'New order'} />
      <header className={styles.formPageHeader}>
        <div className={styles.listTitleBlock}>
          <h1>{title}</h1>
          {base ? <OrderStatusBadge status={base.status} /> : null}
          {isEdit ? null : <p className={styles.subtitle}>Enter order and shipment details</p>}
        </div>
      </header>

      {conflict ? (
        <div className={`${styles.banner} ${styles.bannerDanger}`} role="alert">
          <AlertCircleIcon size={26} />
          <div>
            <p className={styles.bannerTitle}>
              This order was updated by {conflict.updatedBy.displayName} at{' '}
              {formatDateTime(conflict.updatedAt)}. Review the latest values before saving.
            </p>
            <div className={styles.bannerActions}>
              <button
                type="button"
                className="button button-primary"
                onClick={() => {
                  loadLatest(conflict);
                }}
              >
                Review latest
              </button>
              <button type="button" className={styles.linkButton} onClick={leave}>
                Discard my changes
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <form id={ids.form} noValidate onSubmit={(event) => void onSubmit(event)} aria-label={title}>
        <div className={styles.formLayout}>
          <div className={styles.formMain}>
            <FormSection title="Order details">
              <div className={styles.twoColumns}>
                <FieldFrame
                  id="field-orderNumber"
                  label="B/L No. / Order No."
                  required
                  hint={
                    editable.orderNumber
                      ? isEdit
                        ? 'Can be corrected while the order is Pending'
                        : 'The Bill of Lading number, unique across all orders'
                      : 'Locked: the order is no longer Pending'
                  }
                  error={
                    errors.orderNumber?.message ??
                    (numberTaken
                      ? 'This B/L number already exists. Enter a unique Order Number.'
                      : undefined)
                  }
                >
                  <div className={styles.inputWithIcon}>
                    {editable.orderNumber ? null : <LockIcon size={20} />}
                    <input
                      id="field-orderNumber"
                      className="form-control"
                      autoComplete="off"
                      maxLength={50}
                      readOnly={!editable.orderNumber}
                      aria-required
                      aria-invalid={errors.orderNumber || numberTaken ? true : undefined}
                      aria-describedby={
                        errors.orderNumber || numberTaken
                          ? 'field-orderNumber-error'
                          : 'field-orderNumber-hint'
                      }
                      {...register('orderNumber')}
                    />
                  </div>
                </FieldFrame>
                <TextField form={form} name="orderDate" label="Order Date" type="date" required />
                <SelectField
                  form={form}
                  name="category"
                  label="Category"
                  required={!base || base.category !== null}
                  hint={
                    base && base.category === null
                      ? 'This order has no category yet. Once set, it can change but not be cleared.'
                      : undefined
                  }
                  // A category that is saved cannot be cleared.
                  placeholder={
                    !base ? 'Select a category' : base.category === null ? NOT_SET_LABEL : undefined
                  }
                  options={ORDER_CATEGORIES.map((category) => ({
                    value: category,
                    label: categoryWithCode(category),
                  }))}
                />
                {values.category === 'MULTIMODAL' ? (
                  <>
                    <TextField
                      form={form}
                      name="atdRtaOperation"
                      label={ORDER_CATEGORY_FIELD_LABELS.atdRtaOperation}
                      maxLength={MAX_CATEGORY_TEXT}
                    />
                    <TextField
                      form={form}
                      name="eslOperation"
                      label={ORDER_CATEGORY_FIELD_LABELS.eslOperation}
                      maxLength={MAX_CATEGORY_TEXT}
                    />
                  </>
                ) : null}
                {values.category === 'EXPORT' ? (
                  <SelectField
                    form={form}
                    name="partialShipment"
                    label={ORDER_CATEGORY_FIELD_LABELS.partialShipment}
                    placeholder={NOT_SET_LABEL}
                    options={[
                      { value: 'YES', label: 'Yes' },
                      { value: 'NO', label: 'No' },
                    ]}
                  />
                ) : null}
              </div>
              {dropped ? (
                <p className={styles.mutedText} role="status">
                  <InfoIcon size={18} />
                  Saving with this category clears {dropped}.
                </p>
              ) : null}
            </FormSection>

            <FormSection title="Parties">
              <div className={`${styles.twoColumns} ${styles.partiesColumns}`}>
                <PartyCombobox
                  id="field-customerId"
                  label="Customer"
                  required
                  placeholder="Search by code, name or company"
                  path={`${ORDERS_PATH}/customer-options`}
                  schema={OrderCustomerOptionSchema}
                  toOption={(customer) => ({ id: customer.id, label: customerLabel(customer) })}
                  value={values.customerId}
                  selectedLabel={labels.customer}
                  disabled={!editable.customer}
                  hint={editable.customer ? undefined : 'Locked: the order is no longer Pending'}
                  error={errors.customerId?.message}
                  onSelect={(option) => {
                    setLabels((current) => ({ ...current, customer: option.label }));
                    setValue('customerId', option.id, {
                      shouldDirty: true,
                      shouldValidate: submitted,
                    });
                  }}
                />
                <PartyCombobox
                  id="field-agentId"
                  label="Agent"
                  required
                  placeholder="Search agents"
                  path={`${ORDERS_PATH}/agent-options`}
                  schema={OrderAgentOptionSchema}
                  toOption={(agent) => ({ id: agent.id, label: agentLabel(agent) })}
                  value={values.agentId}
                  selectedLabel={labels.agent}
                  error={errors.agentId?.message}
                  onSelect={(option) => {
                    setLabels((current) => ({ ...current, agent: option.label }));
                    setValue('agentId', option.id, {
                      shouldDirty: true,
                      shouldValidate: submitted,
                    });
                  }}
                />
              </div>
            </FormSection>

            <FormSection title="Shipment">
              <TextField
                form={form}
                name="goodsDescription"
                label="Goods description"
                required
                maxLength={300}
                wide
              />
              <TextField form={form} name="remarks" label="Remarks" maxLength={1000} wide />
              <fieldset className={styles.segmentedField}>
                <legend className="form-label">
                  Shipment type
                  <span className={styles.required} aria-hidden="true">
                    *
                  </span>
                </legend>
                <div className={styles.segmented}>
                  {(['BULK', 'CONTAINER'] as const).map((type) => (
                    <label
                      key={type}
                      className={`${styles.segment}${values.shipmentType === type ? ` ${styles.segmentActive}` : ''}`}
                    >
                      <input
                        type="radio"
                        name="shipmentType"
                        value={type}
                        className="visually-hidden"
                        checked={values.shipmentType === type}
                        disabled={!editable.shipmentType && values.shipmentType !== type}
                        onChange={() => {
                          setShipmentType(type);
                        }}
                      />
                      {SHIPMENT_TYPE_LABELS[type]}
                    </label>
                  ))}
                </div>
                {editable.shipmentType ? null : (
                  <p className={styles.mutedText}>Locked: the order is no longer Pending</p>
                )}
              </fieldset>
            </FormSection>

            {values.shipmentType === 'BULK' ? (
              <FormSection title="Bulk details">
                <div className={styles.twoColumns}>
                  {editable.shipmentTotals ? (
                    <>
                      <TextField
                        form={form}
                        name="bulkQuantity"
                        label="Quantity"
                        required
                        inputMode="decimal"
                      />
                      <SelectField
                        form={form}
                        name="bulkQuantityUnit"
                        label="Quantity unit"
                        options={BULK_QUANTITY_UNITS.map((unit) => ({
                          value: unit,
                          label: BULK_QUANTITY_UNIT_LABELS[unit],
                        }))}
                      />
                    </>
                  ) : (
                    <>
                      <div className={styles.fixedUnit}>
                        <span className="form-label">Quantity</span>
                        <p>
                          <LockIcon size={18} /> {values.bulkQuantity}
                        </p>
                      </div>
                      <div className={styles.fixedUnit}>
                        <span className="form-label">Quantity unit</span>
                        <p>{BULK_QUANTITY_UNIT_LABELS[values.bulkQuantityUnit]}</p>
                      </div>
                    </>
                  )}
                  <TextField
                    form={form}
                    name="bulkWeightTons"
                    label="Weight"
                    required
                    inputMode="decimal"
                    hint="Metric tons, up to 3 decimals: the basis of the Service Charge"
                  />
                  <div className={styles.fixedUnit}>
                    <span className="form-label">Weight unit</span>
                    <p>ton</p>
                  </div>
                </div>
                <p className={styles.mutedText}>
                  <InfoIcon size={18} />
                  {editable.shipmentTotals
                    ? 'Quantity and weight must be positive.'
                    : `${SHIPMENT_TOTALS_LOCKED} The weight may still change.`}
                </p>
              </FormSection>
            ) : (
              <>
                <FormSection title="Container plan">
                  <div className={styles.planRow}>
                    <Stepper
                      id="field-planned20ft"
                      label="Planned 20 ft"
                      value={values.planned20ft}
                      error={errors.planned20ft?.message}
                      locked={!editable.shipmentTotals}
                      onChange={(next) => {
                        setPlan('planned20ft', next);
                      }}
                    />
                    <Stepper
                      id="field-planned40ft"
                      label="Planned 40 ft"
                      value={values.planned40ft}
                      error={errors.planned40ft?.message}
                      locked={!editable.shipmentTotals}
                      onChange={(next) => {
                        setPlan('planned40ft', next);
                      }}
                    />
                    <p className={styles.planTotal}>
                      <span>Total</span>
                      <strong>{plannedTotal}</strong>
                    </p>
                  </div>
                  {editable.shipmentTotals ? null : (
                    <p className={styles.mutedText}>
                      <LockIcon size={18} /> {SHIPMENT_TOTALS_LOCKED}
                    </p>
                  )}
                </FormSection>
                <FormSection
                  title={`Container details (${String(filled)} of ${String(plannedTotal)})`}
                  description="Each container number must be unique. Rows left empty can be completed later."
                >
                  {rows.fields.length === 0 ? (
                    <p className={styles.mutedText}>Plan containers to enter their details.</p>
                  ) : (
                    <div className={styles.containerRows}>
                      <div className={styles.containerHeader} aria-hidden="true">
                        {['Container No.', 'Seal No.', 'Type', 'Weight'].map((heading) => (
                          <span key={heading}>
                            {heading}
                            <span className={styles.required}>*</span>
                          </span>
                        ))}
                      </div>
                      {rows.fields.map((row, index) => {
                        const rowErrors = errors.containers?.[index];
                        const prefix = `containers.${String(index)}` as const;
                        const waybillNumber = row.containerId
                          ? waybillByContainer.get(row.containerId)
                          : undefined;
                        if (waybillNumber) {
                          return (
                            <fieldset key={row.id} className={styles.containerRow}>
                              <legend className={styles.containerLegend}>
                                Container {index + 1}
                                <span className={styles.newTag}>
                                  <LockIcon size={14} /> {waybillNumber}
                                </span>
                              </legend>
                              <LockedCell label="Container No." value={row.containerNumber} />
                              <LockedCell label="Seal No." value={row.sealNumber} />
                              <LockedCell label="Type" value={CONTAINER_SIZE_LABELS[row.size]} />
                              <LockedCell label="Weight" value={`${row.weightKg} kg`} />
                            </fieldset>
                          );
                        }
                        return (
                          <fieldset key={row.id} className={styles.containerRow}>
                            <legend className={styles.containerLegend}>
                              Container {index + 1}
                              {row.containerId ? null : <span className={styles.newTag}>new</span>}
                            </legend>
                            <RowInput
                              id={`${prefix}.containerNumber`}
                              label="Container No."
                              error={rowErrors?.containerNumber?.message}
                              input={register(`containers.${index}.containerNumber`)}
                              placeholder="e.g. MSCU-663201-4"
                            />
                            <RowInput
                              id={`${prefix}.sealNumber`}
                              label="Seal No."
                              error={rowErrors?.sealNumber?.message}
                              input={register(`containers.${index}.sealNumber`)}
                            />
                            <div className={styles.rowField}>
                              <label className={styles.rowLabel} htmlFor={`${prefix}.size`}>
                                Type
                                <span className={styles.required} aria-hidden="true">
                                  *
                                </span>
                              </label>
                              <select
                                id={`${prefix}.size`}
                                className="form-control"
                                aria-required
                                aria-invalid={rowErrors?.size ? true : undefined}
                                aria-describedby={
                                  rowErrors?.size ? `${prefix}.size-error` : undefined
                                }
                                {...register(`containers.${index}.size`, {
                                  onChange: () => {
                                    resyncRows(getValues('planned20ft'), getValues('planned40ft'));
                                  },
                                })}
                              >
                                {CONTAINER_SIZES.map((size) => (
                                  <option key={size} value={size}>
                                    {CONTAINER_SIZE_LABELS[size]}
                                  </option>
                                ))}
                              </select>
                              {rowErrors?.size?.message ? (
                                <p id={`${prefix}.size-error`} className="field-error">
                                  {rowErrors.size.message}
                                </p>
                              ) : null}
                            </div>
                            <RowInput
                              id={`${prefix}.weightKg`}
                              label="Weight"
                              error={rowErrors?.weightKg?.message}
                              input={register(`containers.${index}.weightKg`)}
                              inputMode="decimal"
                              suffix="kg"
                            />
                          </fieldset>
                        );
                      })}
                    </div>
                  )}
                  {waybillByContainer.size > 0 ? (
                    <p className={styles.mutedText}>
                      <LockIcon size={18} /> Greyed containers travel on committed waybills (
                      {[...new Set(waybillByContainer.values())].join(', ')}) and cannot change or
                      be removed.
                    </p>
                  ) : null}
                </FormSection>
              </>
            )}
          </div>

          <aside className={styles.formAside} aria-label="Order summary and checks">
            {isEdit ? null : (
              <section className={styles.asideBlock} aria-label="Order summary">
                <h2 className={styles.blockTitle}>Order summary</h2>
                <dl className={styles.summaryList}>
                  <SummaryItem
                    icon={<UsersIcon size={22} />}
                    label="Customer"
                    value={labels.customer}
                  />
                  <SummaryItem icon={<UsersIcon size={22} />} label="Agent" value={labels.agent} />
                  <SummaryItem
                    icon={<LayersIcon size={20} />}
                    label="Category"
                    value={values.category === '' ? '' : categoryLabel(values.category)}
                  />
                  <SummaryItem
                    icon={<ContainerIcon size={20} />}
                    label="Shipment"
                    value={SHIPMENT_TYPE_LABELS[values.shipmentType]}
                  />
                  <SummaryItem
                    icon={<LayersIcon size={20} />}
                    label="Goods"
                    value={values.goodsDescription}
                  />
                  <SummaryItem
                    icon={<ContainerIcon size={20} />}
                    label="Planned"
                    value={planText({
                      containerPlan:
                        values.shipmentType === 'CONTAINER'
                          ? { planned20ft: values.planned20ft, planned40ft: values.planned40ft }
                          : null,
                      bulk:
                        values.shipmentType === 'BULK' && values.bulkQuantity
                          ? {
                              quantity: values.bulkQuantity.replace(/,/g, ''),
                              quantityUnit: values.bulkQuantityUnit,
                              weightTons: values.bulkWeightTons,
                            }
                          : null,
                    })}
                  />
                </dl>
              </section>
            )}

            <div className={styles.asideBlock}>
              <ChargesPanel
                headingId={ids.charges}
                charges={previewReady ? preview.data : undefined}
                pending={preview.isFetching}
                note={
                  preview.isError
                    ? describeApiError(preview.error, 'The charges could not be calculated')
                    : `Rates in force on the order date; saved with the order.`
                }
              />
            </div>

            {conflict && base ? (
              <section className={styles.asideBlock} aria-labelledby={ids.conflict}>
                <h2 id={ids.conflict} className={`${styles.blockTitle} ${styles.blockTitleError}`}>
                  <AlertCircleIcon size={24} />
                  Conflict details
                </h2>
                <dl className={`${styles.summaryList} ${styles.summaryPlain}`}>
                  <SummaryItem
                    icon={<LayersIcon size={20} />}
                    label="Server version"
                    value={String(conflict.version)}
                  />
                  <SummaryItem
                    icon={<LayersIcon size={20} />}
                    label="Your version"
                    value={String(base.version)}
                  />
                  <SummaryItem
                    icon={<UserIcon size={20} />}
                    label="Changed by"
                    value={conflict.updatedBy.displayName}
                  />
                  <SummaryItem
                    icon={<CalendarIcon size={20} />}
                    label="Changed at"
                    value={formatDateTime(conflict.updatedAt)}
                  />
                </dl>
                <p className={styles.infoBox}>
                  <InfoIcon size={20} /> Review latest values before continuing.
                </p>
              </section>
            ) : (
              <section
                className={`${styles.asideBlock} ${styles.checks}`}
                aria-labelledby={ids.checks}
              >
                <h2
                  id={ids.checks}
                  className={`${styles.blockTitle}${errorCount > 0 ? ` ${styles.blockTitleError}` : ''}`}
                >
                  {errorCount > 0 ? <AlertCircleIcon size={24} /> : <CheckCircleIcon size={24} />}
                  Validation
                </h2>
                <ul className={styles.checkList}>
                  {checks.map((check) => (
                    <li key={check.label} className={styles[`check_${check.state}`]}>
                      {check.state === 'error' ? (
                        <AlertCircleIcon size={22} title="Problem" />
                      ) : check.state === 'ok' ? (
                        <CheckCircleSolidIcon size={24} title="Complete" />
                      ) : (
                        <span className={styles.checkTodo} role="img" aria-label="To complete" />
                      )}
                      {check.label}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        </div>

        {errorCount > 0 ? (
          <p className={styles.errorSummary} role="status">
            <AlertCircleIcon size={22} />
            {errorCount === 1
              ? '1 error must be fixed'
              : `${String(errorCount)} errors must be fixed`}
          </p>
        ) : null}
        <div className={styles.formFooter}>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              if (formState.isDirty) setConfirmLeave(true);
              else leave();
            }}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={formState.isSubmitting || numberTaken || conflict !== null}
            aria-busy={formState.isSubmitting}
          >
            {formState.isSubmitting ? 'Saving…' : isEdit ? 'Save changes' : 'Create order'}
          </button>
        </div>
      </form>

      <ConfirmDialog
        open={confirmClear}
        title="Clear the other category's fields?"
        message={`${
          values.category === '' ? 'An order without a category' : categoryLabel(values.category)
        } does not have these fields, so saving clears them: ${dropped}.${
          isEdit ? ' Values already saved stay in the audit log.' : ''
        }`}
        confirmLabel="Clear and save"
        danger
        onConfirm={() => {
          setConfirmClear(false);
          clearConfirmed.current = true;
          void onSubmit();
        }}
        onCancel={() => {
          setConfirmClear(false);
        }}
      />
      <ConfirmDialog
        open={confirmLeave}
        title="Discard your changes?"
        message={
          isEdit
            ? `The changes to order ${base.orderNumber} have not been saved and will be lost.`
            : 'The new order has not been saved and will be lost.'
        }
        confirmLabel="Discard changes"
        danger
        onConfirm={() => {
          setConfirmLeave(false);
          leave();
        }}
        onCancel={() => {
          setConfirmLeave(false);
        }}
      />
    </div>
  );
}

function FormSection({
  title,
  description,
  children,
}: {
  readonly title: string;
  readonly description?: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={styles.formSection} aria-labelledby={id}>
      <h2 id={id} className={styles.sectionTitle}>
        {title}
      </h2>
      {description ? <p className={styles.sectionDescription}>{description}</p> : null}
      {children}
    </section>
  );
}

function SummaryItem({
  icon,
  label,
  value,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly value: string;
}) {
  return (
    <div className={styles.summaryItem}>
      <dt>
        {icon}
        {label}:
      </dt>
      <dd>{value || '—'}</dd>
    </div>
  );
}

const SHIPMENT_TOTALS_LOCKED =
  'Locked: a committed waybill ships part of this order. Reverse its waybills to change it.';

/** A value of a container on a committed waybill: shown, never edited (ADR 0008). */
function LockedCell({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className={styles.rowField}>
      <span className={styles.rowLabel}>{label}</span>
      <p className={`form-control ${styles.lockedValue}`} aria-readonly="true">
        {value}
      </p>
    </div>
  );
}

/** − n + control for a planned container count. */
function Stepper({
  id,
  label,
  value,
  error,
  locked = false,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly error?: string;
  /** Shipment totals locked by a committed waybill. */
  readonly locked?: boolean;
  readonly onChange: (next: number) => void;
}) {
  return (
    <div className={styles.stepperField}>
      <label className="form-label" htmlFor={id}>
        {label}
      </label>
      <div className={styles.stepper}>
        <button
          type="button"
          aria-label={`Fewer ${label.replace('Planned ', '')} containers`}
          disabled={locked || value <= 0}
          onClick={() => {
            onChange(value - 1);
          }}
        >
          <MinusIcon size={20} />
        </button>
        <input
          id={id}
          className="form-control"
          inputMode="numeric"
          value={String(value)}
          readOnly={locked}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => {
            const digits = event.target.value.replace(/\D/g, '');
            onChange(digits === '' ? 0 : Number(digits));
          }}
        />
        <button
          type="button"
          aria-label={`More ${label.replace('Planned ', '')} containers`}
          disabled={locked || value >= MAX_PLANNED_CONTAINERS}
          onClick={() => {
            onChange(value + 1);
          }}
        >
          <PlusIcon size={20} />
        </button>
      </div>
      {error ? (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** One input of a container row; the label is visible on phones and read aloud everywhere. */
function RowInput({
  id,
  label,
  error,
  input,
  placeholder,
  inputMode,
  suffix,
}: {
  readonly id: string;
  readonly label: string;
  readonly error: string | undefined;
  readonly input: UseFormRegisterReturn;
  readonly placeholder?: string;
  readonly inputMode?: 'decimal';
  readonly suffix?: string;
}) {
  return (
    <div className={styles.rowField}>
      <label className={styles.rowLabel} htmlFor={id}>
        {label}
        <span className={styles.required} aria-hidden="true">
          *
        </span>
      </label>
      <div className={suffix ? styles.inputWithSuffix : undefined}>
        <input
          id={id}
          className="form-control"
          autoComplete="off"
          placeholder={placeholder}
          inputMode={inputMode}
          aria-required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          {...input}
        />
        {suffix ? <span aria-hidden="true">{suffix}</span> : null}
      </div>
      {error ? (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
