'use client';

import {
  BULK_QUANTITY_UNIT_LABELS,
  CONTAINER_SIZE_LABELS,
  type CreateWaybillRequest,
  CreateWaybillRequestSchema,
  HEADERS,
  INSPECTION_LOCATION_LABELS,
  INSPECTION_LOCATIONS,
  type InspectionLocation,
  ORDER_STATUS_LABELS,
  type WaybillAllocation,
  WaybillDetailSchema,
  type WaybillOrder,
  type WaybillPlaceField,
} from '@lcs/contracts';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { type FieldErrors, type Resolver, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';

import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckCircleIcon,
  CheckCircleSolidIcon,
  ContainerIcon,
  InfoIcon,
  LayersIcon,
  LockIcon,
  TruckIcon,
} from '../../../components/icons';
import { ConfirmDialog } from '../../../components/records/confirm-dialog';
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
import { businessToday } from '../../../lib/format';
import orderStyles from '../orders/orders.module.css';
import {
  allocationOutcome,
  amountText,
  barShares,
  bulkWeightKg,
  formatKg,
  quantityText,
  sumWeights,
  typedQuantity,
  WAYBILLS_PATH,
} from './waybill-display';
import {
  CargoStrip,
  orderOptionLabel,
  useWaybillAllocation,
  waybillQueryKey,
  WaybillOrderPicker,
} from './waybill-parts';
import styles from './waybills.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

interface DetailValues {
  driverName: string;
  vehiclePlate: string;
  waybillDate: string;
  checkpoint: string;
  finalDestination: string;
  inspectionLocation: InspectionLocation;
  weightKg: string;
  tariffDestinationUsd: string;
  tariffReturnUsd: string;
  goodsDescription: string;
}

type DetailField = keyof DetailValues;
const DETAIL_FIELDS: readonly DetailField[] = [
  'driverName',
  'vehiclePlate',
  'waybillDate',
  'checkpoint',
  'finalDestination',
  'inspectionLocation',
  'weightKg',
  'tariffDestinationUsd',
  'tariffReturnUsd',
  'goodsDescription',
];

const SEARCH_DELAY_MS = 250;

/** The request body for the chosen order and allocation. */
export function buildWaybillRequest(
  order: Pick<WaybillOrder, 'id' | 'shipmentType'>,
  values: DetailValues,
  allocation: { readonly containerIds: readonly string[]; readonly quantity: string },
): CreateWaybillRequest {
  const details = {
    driverName: values.driverName,
    vehiclePlate: values.vehiclePlate,
    waybillDate: values.waybillDate,
    checkpoint: values.checkpoint,
    finalDestination: values.finalDestination,
    inspectionLocation: values.inspectionLocation,
    weightKg: values.weightKg,
    tariffDestinationUsd: values.tariffDestinationUsd,
    goodsDescription: values.goodsDescription,
  };
  return order.shipmentType === 'CONTAINER'
    ? {
        orderId: order.id,
        shipmentType: 'CONTAINER',
        containerIds: [...allocation.containerIds],
        ...details,
        tariffReturnUsd: values.tariffReturnUsd,
      }
    : { orderId: order.id, shipmentType: 'BULK', quantity: allocation.quantity, ...details };
}

/**
 * Checks the details with the shared contract (the API checks again with the
 * database). The allocation is checked separately: it is not a form field.
 */
function detailsResolver(
  current: () => { readonly order: WaybillOrder | null },
): Resolver<DetailValues> {
  return (values) => {
    const order = current().order;
    const body = buildWaybillRequest(
      {
        id: order?.id ?? '00000000-0000-4000-8000-000000000000',
        shipmentType: order?.shipmentType ?? 'CONTAINER',
      },
      values,
      { containerIds: ['00000000-0000-4000-8000-000000000000'], quantity: '1' },
    );
    const result = CreateWaybillRequestSchema.safeParse(body);
    const errors: Record<string, { type: string; message: string }> = {};
    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = String(issue.path[0] ?? '');
        if ((DETAIL_FIELDS as readonly string[]).includes(field)) {
          errors[field] ??= { type: 'validate', message: issue.message };
        }
      }
    }
    if (values.waybillDate > businessToday()) {
      errors.waybillDate = {
        type: 'validate',
        message: 'The waybill date cannot be in the future',
      };
    }
    return Object.keys(errors).length > 0
      ? { values: {}, errors: errors as FieldErrors<DetailValues> }
      : { values, errors: {} };
  };
}

/** New waybill (approved "New container / bulk waybill" templates; ADR 0008: committed at once). */
export function WaybillFormScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const today = businessToday();
  const ids = { form: useId(), allocation: useId(), details: useId() };

  const [orderId, setOrderId] = useState<string | null>(() => {
    // A link may preselect the order; anything but an identifier is ignored.
    const linked = params.get('orderId');
    return linked !== null && z.uuid().safeParse(linked).success ? linked : null;
  });
  const [orderLabel, setOrderLabel] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [quantity, setQuantity] = useState('');
  const [allocationError, setAllocationError] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | undefined>(undefined);
  const [review, setReview] = useState<CreateWaybillRequest | null>(null);
  const [committing, setCommitting] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const leaving = useRef(false);
  const weightTouched = useRef(false);
  const goodsTouched = useRef(false);
  // One key per form: a retry after a lost response returns the waybill already committed.
  const idempotencyKey = useRef(crypto.randomUUID());

  const allocation = useWaybillAllocation(orderId);
  const order = allocation.data?.order ?? null;
  const orderRef = useRef<WaybillOrder | null>(null);
  orderRef.current = order;

  const form = useForm<DetailValues>({
    defaultValues: {
      driverName: '',
      vehiclePlate: '',
      waybillDate: today,
      checkpoint: '',
      finalDestination: '',
      inspectionLocation: 'GALAFI',
      weightKg: '',
      tariffDestinationUsd: '',
      tariffReturnUsd: '',
      goodsDescription: '',
    },
    resolver: detailsResolver(() => ({ order: orderRef.current })),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
  });
  const { control, formState, register, setValue } = form;
  const values = useWatch({ control }) as DetailValues;

  useEffect(() => {
    if (order) setOrderLabel(orderOptionLabel(order));
  }, [order]);

  // Goods default to the order's description until the user types their own.
  useEffect(() => {
    if (order && !goodsTouched.current) setValue('goodsDescription', order.goodsDescription);
  }, [order, setValue]);

  const available = useMemo(
    () => (allocation.data?.containers ?? []).filter((container) => container.waybill === null),
    [allocation.data],
  );
  const chosenContainers = available.filter((container) => selected.has(container.id));
  const bulkQuantity = typedQuantity(quantity);
  const allocationAmount =
    order?.shipmentType === 'CONTAINER' ? String(chosenContainers.length) : (bulkQuantity ?? '');
  const outcome = order
    ? allocationOutcome(order.progress, allocationAmount, order.preShipmentStatus)
    : null;

  // Weight follows the allocation (container weights, or MT in kilograms) until typed over.
  useEffect(() => {
    if (!order || weightTouched.current) return;
    const weight =
      order.shipmentType === 'CONTAINER'
        ? chosenContainers.length > 0
          ? sumWeights(chosenContainers.map((container) => container.weightKg))
          : ''
        : (bulkWeightKg(bulkQuantity, order.progress.unit) ?? '');
    setValue('weightKg', weight, { shouldValidate: form.formState.isSubmitted });
    // chosenContainers is derived from `selected`, which the effect depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order, selected, bulkQuantity, setValue]);

  // An order preselected by the link is not a change the user made.
  const linkedOrderId = useRef(orderId);
  const dirty =
    formState.isDirty || selected.size > 0 || quantity !== '' || orderId !== linkedOrderId.current;
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty && !leaving.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [dirty]);

  const chooseOrder = (chosen: WaybillOrder) => {
    setOrderId(chosen.id);
    setOrderLabel(orderOptionLabel(chosen));
    setOrderError(undefined);
    setSelected(new Set());
    setQuantity('');
    setAllocationError(null);
    weightTouched.current = false;
    goodsTouched.current = false;
    setValue('goodsDescription', chosen.goodsDescription);
    setValue('tariffReturnUsd', '');
  };

  const toggle = (id: string) => {
    setAllocationError(null);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /** Client checks with the shared contract; the API checks again with the database. */
  /**
   * The allocation is not a form field: it is checked here, on every commit
   * attempt, so its message shows together with the details' messages.
   * Returns the problem, or null when the allocation is acceptable.
   */
  const checkAllocation = (): string | null => {
    if (!order) return null;
    if (order.shipmentType === 'CONTAINER' && chosenContainers.length === 0) {
      return 'Select at least one container';
    }
    if (order.shipmentType === 'BULK') {
      if (quantity.trim() === '') return 'Enter the quantity to ship';
      if (bulkQuantity === null) return 'Enter a number with at most 4 decimal places';
    }
    if (outcome && !outcome.valid) {
      return `Only ${amountText(order.progress.remaining, order.progress.unit)} remain to ship`;
    }
    return null;
  };

  const prepare = form.handleSubmit(
    (submitted) => {
      clearErrorToasts();
      if (!order) {
        setOrderError('Select an order');
        showToast({ tone: 'error', text: 'Select the order this waybill ships.' });
        return;
      }
      const problem = checkAllocation();
      setAllocationError(problem);
      const body = buildWaybillRequest(order, submitted, {
        containerIds: chosenContainers.map((container) => container.id),
        quantity: bulkQuantity ?? quantity,
      });
      if (problem !== null || !CreateWaybillRequestSchema.safeParse(body).success) {
        showInvalidFormToast();
        return;
      }
      setReview(body);
    },
    () => {
      if (!order) setOrderError('Select an order');
      setAllocationError(checkAllocation());
      showInvalidFormToast();
    },
  );

  const commit = async () => {
    if (!review) return;
    setCommitting(true);
    try {
      const created = await apiRequest(WAYBILLS_PATH, {
        method: 'POST',
        body: review,
        headers: { [HEADERS.idempotencyKey]: idempotencyKey.current },
        schema: WaybillDetailSchema,
      });
      queryClient.setQueryData(waybillQueryKey(created.id), created);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [WAYBILLS_PATH] }),
        // The order's status and progress moved.
        queryClient.invalidateQueries({ queryKey: ['/orders'] }),
        queryClient.invalidateQueries({ queryKey: ['/operations'] }),
      ]);
      leaving.current = true;
      showToast({
        tone: 'success',
        text: `Waybill ${created.waybillNumber} committed. Print it to issue the original copy.`,
      });
      router.push(`/waybills/${created.id}`);
    } catch (error) {
      setReview(null);
      setCommitting(false);
      let marked = false;
      if (error instanceof ApiError) {
        for (const [field, message] of Object.entries(error.fields)) {
          const root = field.split('.')[0] ?? '';
          if ((DETAIL_FIELDS as readonly string[]).includes(root)) {
            form.setError(root as DetailField, { type: 'server', message });
            marked = true;
          } else if (root === 'containerIds' || root === 'quantity') {
            setAllocationError(message);
            marked = true;
          } else if (root === 'orderId' || root === 'shipmentType') {
            setOrderError(message);
            marked = true;
          }
        }
        // The order may have moved on meanwhile: show its latest state.
        await queryClient.invalidateQueries({ queryKey: [WAYBILLS_PATH, 'allocation'] });
      }
      showToast({
        tone: 'error',
        text: marked
          ? 'Check the highlighted fields.'
          : describeApiError(error, 'The waybill was not committed'),
      });
    }
  };

  const leave = () => {
    leaving.current = true;
    router.push('/waybills');
  };

  const container = order?.shipmentType === 'CONTAINER';
  const closed = order !== null && !order.acceptsWaybills;
  const step = review ? 3 : order ? 2 : 1;

  return (
    <div className="page-container">
      <nav aria-label="Breadcrumb" className={orderStyles.breadcrumb}>
        <ol>
          <li>
            <Link href="/waybills">Waybills</Link>
          </li>
          <li aria-current="page">New waybill</li>
        </ol>
      </nav>
      <header className={`${orderStyles.listHeader} ${orderStyles.formPageHeader}`}>
        <div className={styles.titleLine}>
          <h1>New waybill</h1>
          <p className={orderStyles.subtitle}>
            Allocate remaining cargo and issue a printable waybill
          </p>
        </div>
        <button
          type="submit"
          form={ids.form}
          className={`button button-primary ${styles.headerAction}`}
          disabled={closed || committing}
        >
          <CheckCircleIcon size={22} />
          Commit waybill
        </button>
      </header>

      <div className={`panel ${styles.formPanel}`}>
        <ol className={styles.steps} aria-label="Progress">
          <Step
            number={1}
            current={step}
            title="Select order"
            text={order ? 'Order chosen' : 'Choose an order awaiting shipment'}
          />
          <Step
            number={2}
            current={step}
            title="Allocation"
            text={
              container
                ? 'Allocate container(s) and enter waybill details'
                : 'Allocate bulk quantity and enter waybill details'
            }
          />
          <Step
            number={3}
            current={step}
            title="Review & commit"
            text="Confirm allocation and issue waybill"
          />
        </ol>

        <div className={styles.orderRow}>
          <div className={styles.orderPicker}>
            <WaybillOrderPicker
              value={orderId ?? ''}
              selectedLabel={orderLabel}
              error={orderError}
              onSelect={chooseOrder}
            />
          </div>
          <p className={styles.infoChip}>
            <InfoIcon size={20} />
            Only orders in Processing, Goods in Freezone or Partially Shipped are available.
          </p>
        </div>

        {allocation.isError ? (
          <Notice
            message={{
              tone: 'error',
              text: describeApiError(allocation.error, 'The order could not be loaded'),
            }}
          />
        ) : null}

        {order ? <CargoStrip order={order} /> : null}

        {order && !closed && order.customer.telephone === null ? (
          <p className={styles.warningNote} role="status">
            <AlertCircleIcon size={20} />
            <span>
              {order.customer.companyName} has no telephone number, so the waybill prints “—”
              instead. You can still commit it, or add the number to the customer first.
            </span>
          </p>
        ) : null}

        {closed ? (
          <p className={`${orderStyles.banner} ${orderStyles.bannerLocked}`}>
            <LockIcon size={24} />
            <strong>
              Order {order.orderNumber} is {ORDER_STATUS_LABELS[order.status]} and takes no waybill.
              Choose another order.
            </strong>
          </p>
        ) : null}

        <form
          id={ids.form}
          noValidate
          aria-label="New waybill"
          onSubmit={(event) => void prepare(event)}
        >
          {order && !closed && allocation.data ? (
            container ? (
              <ContainerAllocation
                headingId={ids.allocation}
                allocation={allocation.data}
                selected={selected}
                onToggle={toggle}
                error={allocationError}
                afterText={
                  outcome
                    ? `After commit: ${outcome.shippedAfter} of ${amountText(order.progress.planned, 'CONTAINER')} waybilled`
                    : ''
                }
              />
            ) : (
              <BulkAllocation
                headingId={ids.allocation}
                order={order}
                quantity={quantity}
                onQuantity={(next) => {
                  setQuantity(next);
                  setAllocationError(null);
                }}
                error={allocationError}
              />
            )
          ) : null}

          <section aria-labelledby={ids.details} className={styles.detailsSection}>
            <h2 id={ids.details} className={styles.sectionTitle}>
              Waybill details
            </h2>
            <div className={styles.detailColumns}>
              <div className={styles.detailRows}>
                <RowField form={form} name="driverName" label="Driver Name" maxLength={100} />
                <RowField
                  form={form}
                  name="vehiclePlate"
                  label="Vehicle Plate Number"
                  maxLength={20}
                  placeholder="e.g. DJ-4587"
                />
                <RowField form={form} name="waybillDate" label="Waybill Date" type="date" />
                <PlaceField form={form} name="checkpoint" field="checkpoint" label="Checkpoint" />
                <PlaceField
                  form={form}
                  name="finalDestination"
                  field="finalDestination"
                  label="Final Destination"
                />
                <InspectionField
                  value={values.inspectionLocation}
                  register={register('inspectionLocation')}
                />
              </div>
              <div className={styles.detailRows}>
                <RowField
                  form={form}
                  name="weightKg"
                  label="Weight"
                  inputMode="decimal"
                  suffix="kg"
                  onInput={() => {
                    weightTouched.current = true;
                  }}
                />
                <RowField
                  form={form}
                  name="tariffDestinationUsd"
                  label="Tariff to Destination"
                  inputMode="decimal"
                  prefix="USD"
                />
                {order && !container ? (
                  <div className={styles.rowField}>
                    <span className={styles.rowLabel}>Tariff for Return Container</span>
                    <p className={`form-control ${styles.notApplicable}`}>
                      Not applicable for bulk
                    </p>
                  </div>
                ) : (
                  <RowField
                    form={form}
                    name="tariffReturnUsd"
                    label="Tariff for Return Container"
                    inputMode="decimal"
                    prefix="USD"
                  />
                )}
                <RowField
                  form={form}
                  name="goodsDescription"
                  label="Description of Goods"
                  maxLength={300}
                  onInput={() => {
                    goodsTouched.current = true;
                  }}
                />
                <div className={styles.rowField}>
                  <span className={styles.rowLabel}>
                    Quantity
                    <span className={styles.required} aria-hidden="true">
                      *
                    </span>
                  </span>
                  <p className={`form-control ${styles.readonlyControl}`} aria-live="polite">
                    {order && allocationAmount !== ''
                      ? quantityText(allocationAmount, order.progress.unit)
                      : '—'}
                  </p>
                </div>
              </div>
            </div>
          </section>

          {order && outcome && !closed ? (
            <AllocationCheck order={order} amount={allocationAmount} outcome={outcome} />
          ) : null}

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
              disabled={closed || committing}
              aria-busy={committing}
            >
              <CheckCircleIcon size={22} />
              {committing ? 'Committing…' : 'Commit waybill'}
            </button>
          </div>
        </form>
      </div>

      <ConfirmDialog
        open={review !== null && order !== null}
        title={`Commit this waybill for ${order?.orderNumber ?? ''}?`}
        message={reviewText(
          review,
          order,
          chosenContainers.map((row) => row.containerNumber),
          outcome,
        )}
        confirmLabel="Commit waybill"
        busy={committing}
        onConfirm={() => void commit()}
        onCancel={() => {
          setReview(null);
        }}
      />
      <ConfirmDialog
        open={confirmLeave}
        title="Discard this waybill?"
        message="The allocation and details you entered will be lost."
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

function reviewText(
  review: CreateWaybillRequest | null,
  order: WaybillOrder | null,
  containerNumbers: readonly string[],
  outcome: ReturnType<typeof allocationOutcome> | null,
): string {
  if (!review || !order || !outcome) return '';
  const what =
    review.shipmentType === 'CONTAINER'
      ? `${quantityText(String(containerNumbers.length), 'CONTAINER')} (${containerNumbers.join(', ')})`
      : quantityText(typedQuantity(review.quantity) ?? review.quantity, order.progress.unit);
  return (
    `Ships ${what} with ${review.driverName}, vehicle ${review.vehiclePlate.toUpperCase()}. ` +
    `Order status: ${ORDER_STATUS_LABELS[order.status]} → ${ORDER_STATUS_LABELS[outcome.statusAfter]}. ` +
    'A waybill number is issued; later changes need a correction or a reversal.'
  );
}

function Step({
  number,
  current,
  title,
  text,
}: {
  readonly number: number;
  readonly current: number;
  readonly title: string;
  readonly text: string;
}) {
  const state = number < current ? 'done' : number === current ? 'active' : 'todo';
  return (
    <li
      className={`${styles.step} ${styles[`step_${state}`] ?? ''}`}
      aria-current={state === 'active' ? 'step' : undefined}
    >
      <span className={styles.stepMarker} aria-hidden="true">
        {state === 'done' ? <CheckCircleSolidIcon size={34} /> : number}
      </span>
      <span>
        <strong>
          {number}. {title}
        </strong>
        <span className={styles.stepText}>{text}</span>
      </span>
      {state === 'done' ? <span className="visually-hidden"> (completed)</span> : null}
    </li>
  );
}

function ContainerAllocation({
  headingId,
  allocation,
  selected,
  onToggle,
  error,
  afterText,
}: {
  readonly headingId: string;
  readonly allocation: WaybillAllocation;
  readonly selected: ReadonlySet<string>;
  readonly onToggle: (id: string) => void;
  readonly error: string | null;
  readonly afterText: string;
}) {
  const available = allocation.containers.filter((container) => container.waybill === null);
  const chosen = available.filter((container) => selected.has(container.id)).length;
  return (
    <section aria-labelledby={headingId} className={styles.allocationSection}>
      <div className={styles.sectionHead}>
        <h2 id={headingId} className={styles.sectionTitle}>
          Available container{available.length === 1 ? '' : 's'}
        </h2>
        <p className={styles.sectionHint}>
          Only containers not yet assigned to a committed waybill are shown.
        </p>
      </div>
      {available.length === 0 ? (
        <p className={styles.emptyNote}>
          <InfoIcon size={20} />
          No recorded container is waiting for a waybill.
        </p>
      ) : (
        <ScrollArea className={styles.tableScroll}>
          <table className={`data-table ${styles.containerTable}`}>
            <caption className="visually-hidden">Containers available for this waybill</caption>
            <thead>
              <tr>
                <th scope="col">
                  <span className="visually-hidden">Select</span>
                </th>
                <th scope="col">Container No.</th>
                <th scope="col">Seal No.</th>
                <th scope="col">Size</th>
                <th scope="col">Weight</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {available.map((container) => {
                const checked = selected.has(container.id);
                const id = `container-${container.id}`;
                return (
                  <tr key={container.id} className={checked ? 'is-selected' : undefined}>
                    <td>
                      <input
                        id={id}
                        type="checkbox"
                        className={styles.checkbox}
                        checked={checked}
                        onChange={() => {
                          onToggle(container.id);
                        }}
                        aria-describedby={error ? `${headingId}-error` : undefined}
                      />
                    </td>
                    <th scope="row">
                      <label htmlFor={id} className={styles.containerNumber}>
                        {container.containerNumber}
                      </label>
                    </th>
                    <td>{container.sealNumber}</td>
                    <td>{CONTAINER_SIZE_LABELS[container.size]}</td>
                    <td>{formatKg(container.weightKg)}</td>
                    <td>
                      <span className="status status-completed">Available</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollArea>
      )}
      {allocation.unrecordedContainers > 0 ? (
        <p className={styles.emptyNote}>
          <AlertCircleIcon size={20} />
          {allocation.unrecordedContainers} planned container
          {allocation.unrecordedContainers === 1 ? ' has' : 's have'} no number yet. Record{' '}
          {allocation.unrecordedContainers === 1 ? 'it' : 'them'} on the order to ship{' '}
          {allocation.unrecordedContainers === 1 ? 'it' : 'them'}.
        </p>
      ) : null}
      <p className={styles.selectionLine}>
        <span className={chosen > 0 ? styles.okText : styles.mutedLine}>
          {chosen > 0 ? <CheckCircleSolidIcon size={22} /> : <InfoIcon size={20} />}
          Selected {chosen} of {available.length} available
        </span>
        <span className={styles.selectionDivider} aria-hidden="true" />
        <span className={styles.linkLike}>
          <TruckIcon size={22} />
          {afterText}
        </span>
      </p>
      {error ? (
        <p id={`${headingId}-error`} className={styles.inlineError} role="alert">
          <AlertCircleIcon size={18} />
          {error}
        </p>
      ) : null}
    </section>
  );
}

function BulkAllocation({
  headingId,
  order,
  quantity,
  onQuantity,
  error,
}: {
  readonly headingId: string;
  readonly order: WaybillOrder;
  readonly quantity: string;
  readonly onQuantity: (value: string) => void;
  readonly error: string | null;
}) {
  const { progress } = order;
  const unit = progress.unit === 'CONTAINER' ? 'MT' : progress.unit;
  const unitLabel = BULK_QUANTITY_UNIT_LABELS[unit];
  const typed = typedQuantity(quantity);
  const outcome = allocationOutcome(progress, typed ?? '', order.preShipmentStatus);
  const shares = barShares(progress, typed ?? '');
  const inputId = 'field-quantity';
  const tooMuch = typed !== null && !outcome.valid && Number(typed) > 0;
  const problem =
    error ?? (tooMuch ? `Only ${amountText(progress.remaining, unit)} remain to ship` : null);
  return (
    <section aria-labelledby={headingId} className={styles.allocationSection}>
      <h2 id={headingId} className={styles.sectionTitle}>
        Bulk quantity allocation
      </h2>
      <div className={styles.quantityRow}>
        <label htmlFor={inputId} className={styles.rowLabel}>
          Quantity to ship
          <span className={styles.required} aria-hidden="true">
            *
          </span>
        </label>
        <div className={styles.suffixInput}>
          <input
            id={inputId}
            className="form-control"
            inputMode="decimal"
            autoComplete="off"
            value={quantity}
            aria-required
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${inputId}-error` : `${inputId}-hint`}
            onChange={(event) => {
              onQuantity(event.target.value);
            }}
          />
          <span aria-hidden="true">{unitLabel}</span>
        </div>
      </div>
      <div className={styles.bar} aria-hidden="true">
        {shares.shipped > 0 ? (
          <span className={styles.barShipped} style={{ width: `${String(shares.shipped)}%` }}>
            {amountText(progress.shipped, unit)}
          </span>
        ) : null}
        {shares.current > 0 ? (
          <span className={styles.barCurrent} style={{ width: `${String(shares.current)}%` }}>
            {typed ? amountText(typed, unit) : ''}
          </span>
        ) : null}
        {shares.remaining > 0 ? (
          <span className={styles.barRemaining} style={{ width: `${String(shares.remaining)}%` }}>
            {amountText(outcome.valid ? outcome.remainingAfter : progress.remaining, unit)}
          </span>
        ) : null}
      </div>
      <ul className={styles.legend} id={`${inputId}-hint`}>
        <li>
          <span className={styles.swatchApproved} aria-hidden="true" />
          Approved: {amountText(progress.planned, unit)}
        </li>
        <li>
          <span className={styles.swatchShipped} aria-hidden="true" />
          Previously shipped: {amountText(progress.shipped, unit)}
        </li>
        <li>
          <span className={styles.swatchCurrent} aria-hidden="true" />
          This waybill: {typed ? amountText(typed, unit) : '—'}
        </li>
        <li>
          <span className={styles.swatchRemaining} aria-hidden="true" />
          Remaining after commit:{' '}
          {amountText(outcome.valid ? outcome.remainingAfter : progress.remaining, unit)}
        </li>
      </ul>
      {problem ? (
        <p
          id={`${inputId}-error`}
          className={`${styles.checkLine} ${styles.checkBad}`}
          role="alert"
        >
          <AlertCircleIcon size={22} />
          {problem}
        </p>
      ) : typed && outcome.valid ? (
        <p className={`${styles.checkLine} ${styles.checkGood}`}>
          <CheckCircleSolidIcon size={24} />
          {amountText(typed, unit)} is within the remaining {amountText(progress.remaining, unit)}
        </p>
      ) : null}
    </section>
  );
}

function AllocationCheck({
  order,
  amount,
  outcome,
}: {
  readonly order: WaybillOrder;
  readonly amount: string;
  readonly outcome: ReturnType<typeof allocationOutcome>;
}) {
  const unit = order.progress.unit;
  const none = amount === '' || /^0*(\.0*)?$/.test(amount);
  const remaining =
    outcome.valid && /^0*(\.0*)?$/.test(outcome.remainingAfter)
      ? unit === 'CONTAINER'
        ? 'No containers will remain'
        : `No ${BULK_QUANTITY_UNIT_LABELS[unit]} will remain`
      : `${amountText(outcome.valid ? outcome.remainingAfter : order.progress.remaining, unit)} will remain`;
  const good = !none && outcome.valid;
  return (
    <div className={`${styles.summaryStrip} ${good ? styles.summaryGood : styles.summaryPending}`}>
      <p className={styles.summaryItem}>
        {good ? <CheckCircleSolidIcon size={28} /> : <InfoIcon size={24} />}
        <strong>
          {none
            ? unit === 'CONTAINER'
              ? 'Select the containers to ship'
              : 'Enter the quantity to ship'
            : good
              ? unit === 'CONTAINER'
                ? 'Allocation is within remaining quantity'
                : 'No over-allocation detected'
              : 'More than remains to ship'}
        </strong>
      </p>
      <p className={styles.summaryItem}>
        <LayersIcon size={24} />
        <span>Status effect:</span>
        <OrderStatusBadge status={order.status} />
        <ArrowRightIcon size={20} />
        <span className="visually-hidden">to</span>
        <OrderStatusBadge status={good ? outcome.statusAfter : order.status} />
      </p>
      <p className={styles.summaryItem}>
        <ContainerIcon size={24} />
        {remaining}
      </p>
    </div>
  );
}

function InspectionField({
  value,
  register,
}: {
  readonly value: InspectionLocation;
  readonly register: ReturnType<ReturnType<typeof useForm<DetailValues>>['register']>;
}) {
  return (
    <fieldset className={styles.rowFieldset}>
      <legend className={styles.rowLabel}>
        Inspection Location
        <span className={styles.required} aria-hidden="true">
          *
        </span>
      </legend>
      <div className={orderStyles.segmented}>
        {INSPECTION_LOCATIONS.map((location) => (
          <label
            key={location}
            className={`${orderStyles.segment}${value === location ? ` ${orderStyles.segmentActive}` : ''}`}
          >
            <input type="radio" value={location} className="visually-hidden" {...register} />
            {INSPECTION_LOCATION_LABELS[location]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

type FormApi = ReturnType<typeof useForm<DetailValues>>;

/** One labelled row of "Waybill details" (label beside the control, as in the templates). */
export function RowField({
  form,
  name,
  label,
  type = 'text',
  inputMode,
  maxLength,
  placeholder,
  prefix,
  suffix,
  list,
  onInput,
}: {
  readonly form: FormApi;
  readonly name: DetailField;
  readonly label: string;
  readonly type?: 'text' | 'date';
  readonly inputMode?: 'decimal';
  readonly maxLength?: number;
  readonly placeholder?: string;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly list?: string;
  readonly onInput?: () => void;
}) {
  const id = `field-${name}`;
  const error = form.formState.errors[name]?.message;
  const registered = form.register(name);
  return (
    <div className={styles.rowField}>
      <label className={styles.rowLabel} htmlFor={id}>
        {label}
        <span className={styles.required} aria-hidden="true">
          *
        </span>
      </label>
      <div className={styles.rowControl}>
        <div className={prefix ? styles.prefixInput : suffix ? styles.suffixInput : undefined}>
          {prefix ? <span aria-hidden="true">{prefix}</span> : null}
          <input
            id={id}
            className="form-control"
            type={type}
            inputMode={inputMode}
            autoComplete="off"
            maxLength={maxLength}
            placeholder={placeholder}
            list={list}
            aria-required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            {...registered}
            onChange={(event) => {
              onInput?.();
              void registered.onChange(event);
            }}
          />
          {suffix ? <span aria-hidden="true">{suffix}</span> : null}
        </div>
        {error ? (
          <p id={`${id}-error`} className="field-error">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Checkpoint / final destination: free text with places used before (ADR 0008). */
export function PlaceField({
  form,
  name,
  field,
  label,
}: {
  readonly form: FormApi;
  readonly name: 'checkpoint' | 'finalDestination';
  readonly field: WaybillPlaceField;
  readonly label: string;
}) {
  const listId = useId();
  const typed = useWatch({ control: form.control, name });
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(typed.trim());
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [typed]);
  const suggestions = useQuery({
    queryKey: [WAYBILLS_PATH, 'place-suggestions', field, search],
    queryFn: ({ signal }) =>
      apiRequest(`${WAYBILLS_PATH}/place-suggestions${queryString({ field, search })}`, {
        schema: z.array(z.string()),
        signal,
      }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  return (
    <>
      <RowField form={form} name={name} label={label} maxLength={100} list={listId} />
      <datalist id={listId}>
        {(suggestions.data ?? []).map((value) => (
          <option key={value} value={value} />
        ))}
      </datalist>
    </>
  );
}
