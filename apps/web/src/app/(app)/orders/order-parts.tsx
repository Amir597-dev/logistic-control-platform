'use client';

import {
  CONTAINER_SIZE_LABELS,
  ORDER_STATUS_LABELS,
  type OrderCharges,
  type OrderDetail,
  OrderDetailSchema,
  type ShipmentProgress,
} from '@lcs/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';

import { CheckCircleSolidIcon, CoinsIcon } from '../../../components/icons';
import { OrderStatusBadge } from '../../../components/status-badge';
import { apiRequest } from '../../../lib/api/client';
import { formatDecimal } from '../../../lib/format';
import { useSession } from '../../../lib/session/session-provider';
import {
  chargeLineText,
  formatUsd,
  progressAmount,
  progressPercent,
  statusSteps,
} from './order-display';
import styles from './orders.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

/** Every order query key starts with this, so invalidating it refreshes lists and details. */
export const ORDERS_PATH = '/orders';

export function orderQueryKey(id: string) {
  return [ORDERS_PATH, 'detail', id] as const;
}

export function useOrder(id: string | null) {
  return useQuery({
    queryKey: orderQueryKey(id ?? ''),
    queryFn: ({ signal }) =>
      apiRequest(`${ORDERS_PATH}/${id ?? ''}`, { schema: OrderDetailSchema, signal }),
    enabled: id !== null,
  });
}

/** "Automatic charges": File Cost and Service Charge lines with their total. */
export function ChargesPanel({
  charges,
  pending = false,
  headingId,
  note,
}: {
  readonly charges: OrderCharges | undefined;
  /** True while a preview is being recalculated. */
  readonly pending?: boolean;
  readonly headingId: string;
  readonly note?: string;
}) {
  return (
    <section className={styles.charges} aria-labelledby={headingId} aria-busy={pending}>
      <h2 id={headingId} className={styles.blockTitle}>
        <CoinsIcon size={24} />
        Automatic charges
      </h2>
      {charges ? (
        <>
          <dl className={styles.chargeLines}>
            {charges.lines.map((line) => {
              const { label, detail } = chargeLineText(line);
              return (
                <div key={line.kind} className={styles.chargeLine}>
                  <dt>
                    {label}
                    {detail ? <span className={styles.chargeDetail}>{detail}</span> : null}
                  </dt>
                  <dd>{formatUsd(line.amountUsd)}</dd>
                </div>
              );
            })}
          </dl>
          <p className={styles.chargeTotal}>
            <span>Total</span>
            <span>{formatUsd(charges.totalUsd)}</span>
          </p>
        </>
      ) : (
        <p className={styles.mutedText}>
          {pending ? 'Calculating…' : 'Shown once the order date and shipment are entered.'}
        </p>
      )}
      {note ? <p className={styles.mutedText}>{note}</p> : null}
    </section>
  );
}

/** Planned / Shipped / Remaining with the status and a progress bar. */
export function ShipmentProgressSummary({
  progress,
  status,
}: {
  readonly progress: ShipmentProgress;
  readonly status: OrderDetail['status'];
}) {
  const percent = progressPercent(progress);
  return (
    <div className={styles.progress}>
      <dl className={styles.progressFigures}>
        <div>
          <dt>Planned:</dt>
          <dd>{progressAmount(progress, progress.planned)}</dd>
        </div>
        <div>
          <dt>Shipped:</dt>
          <dd>{progressAmount(progress, progress.shipped)}</dd>
        </div>
        <div>
          <dt>Remaining:</dt>
          <dd>{progressAmount(progress, progress.remaining)}</dd>
        </div>
        <div>
          <dt>Status:</dt>
          <dd>
            <OrderStatusBadge status={status} />
          </dd>
        </div>
      </dl>
      <div
        className={styles.progressBar}
        role="progressbar"
        aria-label="Shipped"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span style={{ width: `${String(percent)}%` }} />
      </div>
    </div>
  );
}

/** Container details table (number, seal, size, weight, waybill, state). */
export function ContainersTable({
  containers,
  caption,
}: {
  readonly containers: OrderDetail['containers'];
  readonly caption: string;
}) {
  const session = useSession();
  const canOpenWaybills =
    session.modules.includes('waybills') && session.permissions.includes('waybills.view');
  if (containers.length === 0) {
    return <p className={styles.mutedText}>No containers recorded yet.</p>;
  }
  return (
    <ScrollArea className={styles.tableScroll}>
      <table className={`data-table ${styles.compactTable}`}>
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Container No.</th>
            <th scope="col">Seal No.</th>
            <th scope="col">Type</th>
            <th scope="col">Weight</th>
            <th scope="col">Waybill</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {containers.map((container) => (
            <tr key={container.id}>
              <td>{container.containerNumber}</td>
              <td>{container.sealNumber}</td>
              <td>{CONTAINER_SIZE_LABELS[container.size]}</td>
              <td>{formatDecimal(container.weightKg, 0)} kg</td>
              <td>
                {container.waybillNumber && container.waybillId && canOpenWaybills ? (
                  <Link href={`/waybills/${container.waybillId}`}>{container.waybillNumber}</Link>
                ) : (
                  (container.waybillNumber ?? '—')
                )}
              </td>
              <td>
                {container.waybillNumber ? (
                  <span className="status status-completed">Shipped</span>
                ) : (
                  <span className="status status-pending">Not shipped</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollArea>
  );
}

/** Horizontal status steps of the order summary (approved list templates). */
export function StatusStepper({ order }: { readonly order: OrderDetail }) {
  const steps = statusSteps(
    order.status,
    order.statusHistory.map((change) => change.toStatus),
  );
  return (
    <ol className={styles.statusStepper} aria-label="Status progress">
      {steps.map((step) => (
        <li
          key={step.status}
          className={step.reached ? styles.stepReached : undefined}
          aria-current={step.current ? 'step' : undefined}
        >
          <span className={styles.stepMarker} aria-hidden="true">
            {step.reached ? <CheckCircleSolidIcon size={30} /> : null}
          </span>
          <span className={styles.stepLabel}>
            {ORDER_STATUS_LABELS[step.status]}
            <span className="visually-hidden">{step.reached ? ' (reached)' : ' (not yet)'}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
