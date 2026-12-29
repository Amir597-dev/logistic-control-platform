'use client';

import {
  CONTAINER_SIZE_LABELS,
  INSPECTION_LOCATION_LABELS,
  ORDER_STATUS_LABELS,
  type OrderStatus,
  WAYBILL_STATUS_LABELS,
  WaybillAllocationSchema,
  type WaybillDetail,
  WaybillDetailSchema,
  type WaybillDetails,
  type WaybillOrder,
  WaybillOrderMatchSchema,
  type WaybillOutputPurpose,
  type WaybillStatus,
} from '@lcs/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';

import {
  ArrowRightIcon,
  BuildingIcon,
  CalendarIcon,
  ContainerIcon,
  InfoIcon,
  LayersIcon,
  PhoneIcon,
  TruckIcon,
} from '../../../components/icons';
import { clearErrorToasts, showToast } from '../../../components/toast/toast-store';
import recordStyles from '../../../components/records/records.module.css';
import { OrderStatusBadge } from '../../../components/status-badge';
import { apiRequest, apiRequestFile } from '../../../lib/api/client';
import { ApiError } from '../../../lib/api/errors';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate, formatDateTime } from '../../../lib/format';
import { orderCargoText } from '../operations/operation-display';
import { containerMatchText } from '../orders/order-display';
import { PartyCombobox } from '../orders/party-combobox';
import {
  amountText,
  copiesOf,
  copyTitle,
  formatKg,
  formatUsd,
  quantityText,
  revisionLabel,
  WAYBILL_STATUS_CLASS,
  WAYBILLS_PATH,
} from './waybill-display';
import styles from './waybills.module.css';

/** The brand printed on every waybill (Sora General; never the template's sample name). */
export const WAYBILL_BRAND = 'Sora General Logistics Control System';

export function waybillQueryKey(id: string) {
  return [WAYBILLS_PATH, 'detail', id] as const;
}

export function useWaybill(id: string | null) {
  return useQuery({
    queryKey: waybillQueryKey(id ?? ''),
    queryFn: ({ signal }) =>
      apiRequest(`${WAYBILLS_PATH}/${id ?? ''}`, { schema: WaybillDetailSchema, signal }),
    enabled: id !== null,
  });
}

/** The allocation step of an order: progress and containers with their waybills. */
export function useWaybillAllocation(orderId: string | null) {
  return useQuery({
    queryKey: [WAYBILLS_PATH, 'allocation', orderId ?? ''],
    queryFn: ({ signal }) =>
      apiRequest(`${WAYBILLS_PATH}/order-options/${orderId ?? ''}`, {
        schema: WaybillAllocationSchema,
        signal,
      }),
    enabled: orderId !== null,
  });
}

export function WaybillStatusBadge({ status }: { readonly status: WaybillStatus }) {
  return (
    <span className={`status ${WAYBILL_STATUS_CLASS[status]}`}>
      {WAYBILL_STATUS_LABELS[status]}
    </span>
  );
}

export function orderOptionLabel(order: WaybillOrder): string {
  return `${order.orderNumber} — ${order.customer.companyName}`;
}

/** Order combo box of the new-waybill screen: orders that take waybills (ADR 0008). */
export function WaybillOrderPicker({
  value,
  selectedLabel,
  onSelect,
  error,
}: {
  readonly value: string;
  readonly selectedLabel: string;
  readonly onSelect: (order: WaybillOrder) => void;
  readonly error?: string | undefined;
}) {
  const found = useRef(new Map<string, WaybillOrder>());
  return (
    <PartyCombobox
      id="field-orderId"
      label="Order"
      required
      placeholder="Search B/L, customer or container"
      path={`${WAYBILLS_PATH}/order-options`}
      params={{ scope: 'open' }}
      emptyText="No order awaiting shipment matches"
      schema={WaybillOrderMatchSchema}
      toOption={(order) => {
        found.current.set(order.id, order);
        return {
          id: order.id,
          label: `${orderOptionLabel(order)} · ${ORDER_STATUS_LABELS[order.status]}`,
          detail: containerMatchText(order),
        };
      }}
      value={value}
      selectedLabel={selectedLabel}
      error={error}
      onSelect={(option) => {
        const order = found.current.get(option.id);
        if (order) onSelect(order);
      }}
    />
  );
}

/** "Cargo · Status · Planned · Waybilled · Remaining · Customer telephone" strip (approved form templates). */
export function CargoStrip({ order }: { readonly order: WaybillOrder }) {
  const { progress } = order;
  const container = progress.unit === 'CONTAINER';
  return (
    <dl className={styles.cargoStrip} aria-label={`Shipment of order ${order.orderNumber}`}>
      <div>
        <dt>
          <ContainerIcon size={22} />
          Cargo:
        </dt>
        <dd>{orderCargoText(order)}</dd>
      </div>
      <div>
        <dt>
          <LayersIcon size={22} />
          Status:
        </dt>
        <dd>
          <OrderStatusBadge status={order.status} />
        </dd>
      </div>
      <div>
        <dt>
          <CalendarIcon size={22} />
          {container ? 'Planned:' : 'Approved:'}
        </dt>
        <dd>{amountText(progress.planned, progress.unit)}</dd>
      </div>
      <div>
        <dt>
          <TruckIcon size={22} />
          {container ? 'Waybilled:' : 'Shipped:'}
        </dt>
        <dd>{amountText(progress.shipped, progress.unit)}</dd>
      </div>
      <div>
        <dt>
          <ContainerIcon size={22} />
          Remaining:
        </dt>
        <dd>{amountText(progress.remaining, progress.unit)}</dd>
      </div>
      <div>
        <dt>
          <PhoneIcon size={22} />
          Customer telephone:
        </dt>
        <dd>{order.customer.telephone ?? '—'}</dd>
      </div>
    </dl>
  );
}

/** "Goods in Freezone → Partially Shipped" with a note under it. */
export function StatusEffectBox({
  from,
  to,
  note,
}: {
  readonly from: OrderStatus;
  readonly to: OrderStatus;
  readonly note?: React.ReactNode;
}) {
  return (
    <div className={styles.effectBox}>
      <InfoIcon size={24} />
      <div>
        <p className={styles.effectStatuses}>
          <OrderStatusBadge status={from} />
          <ArrowRightIcon size={20} />
          <span className="visually-hidden">to</span>
          <OrderStatusBadge status={to} />
        </p>
        {note ? <p className={styles.effectNote}>{note}</p> : null}
      </div>
    </div>
  );
}

/** "1 container remains", "350 MT remain", "Nothing remains to ship". */
export function remainingNote(order: WaybillOrder): string {
  const { remaining, unit } = order.progress;
  if (/^0*(\.0*)?$/.test(remaining)) return 'Nothing remains to ship';
  const text = quantityText(remaining, unit);
  return `${text} ${unit === 'CONTAINER' && text.startsWith('1 ') ? 'remains' : 'remain'}`;
}

/** The details of one revision of a waybill. */
export function revisionDetails(waybill: WaybillDetail, revision: number): WaybillDetails {
  return waybill.revisions.find((row) => row.revision === revision) ?? waybill;
}

/**
 * The waybill as the PDF prints it, for reading on screen (viewing makes no
 * copy; printing and downloading are recorded). Superseded revisions and
 * reversed waybills carry the same marking as their PDF.
 */
export function WaybillDocument({
  waybill,
  revision,
  compact = false,
}: {
  readonly waybill: WaybillDetail;
  readonly revision: number;
  readonly compact?: boolean;
}) {
  const details = revisionDetails(waybill, revision);
  const created =
    waybill.revisions.find((row) => row.revision === revision)?.createdAt ?? waybill.createdAt;
  const watermark =
    waybill.status === 'REVERSED'
      ? 'REVERSED - NOT VALID'
      : revision < waybill.revision
        ? `SUPERSEDED BY REVISION ${String(waybill.revision)}`
        : null;
  const containers = waybill.lines.filter((line) => line.containerNumber !== null);
  return (
    <article
      className={`${styles.paper}${compact ? ` ${styles.paperCompact}` : ''}`}
      aria-label={`Waybill ${waybill.waybillNumber}, revision ${String(revision)}`}
    >
      {watermark ? (
        <p className={styles.watermark} aria-label={`Marked: ${watermark}`}>
          {watermark}
        </p>
      ) : null}
      <p className={styles.paperBrand}>{WAYBILL_BRAND.toUpperCase()}</p>
      <p className={styles.paperTitle}>WAYBILL</p>
      <dl className={styles.paperHead}>
        <div>
          <dt>Waybill No.:</dt>
          <dd>{waybill.waybillNumber}</dd>
        </div>
        <div>
          <dt>Order No.:</dt>
          <dd>{waybill.order.orderNumber}</dd>
        </div>
        <div>
          <dt>Date:</dt>
          <dd>{formatDate(details.waybillDate)}</dd>
        </div>
        <div className={styles.paperCustomer}>
          <dt>Customer:</dt>
          <dd>{waybill.customer.companyName}</dd>
        </div>
        <div>
          <dt>Telephone:</dt>
          <dd>{waybill.order.customer.telephone ?? '—'}</dd>
        </div>
        <div>
          <dt>Revision:</dt>
          <dd>{revision === 1 ? '1 · Original' : `${String(revision)} · Corrected`}</dd>
        </div>
      </dl>
      <section className={styles.paperSection}>
        <h3>CARRIER &amp; JOURNEY</h3>
        <dl className={styles.paperPairs}>
          <div>
            <dt>Driver:</dt>
            <dd>{details.driverName}</dd>
          </div>
          <div>
            <dt>Inspection:</dt>
            <dd>{INSPECTION_LOCATION_LABELS[details.inspectionLocation]}</dd>
          </div>
          <div>
            <dt>Vehicle:</dt>
            <dd>{details.vehiclePlate}</dd>
          </div>
          <div>
            <dt>Final destination:</dt>
            <dd>{details.finalDestination}</dd>
          </div>
          <div>
            <dt>Checkpoint:</dt>
            <dd>{details.checkpoint}</dd>
          </div>
        </dl>
      </section>
      <section className={styles.paperSection}>
        <h3>CARGO ALLOCATION</h3>
        <dl className={styles.paperPairs}>
          <div>
            <dt>Goods:</dt>
            <dd>{details.goodsDescription}</dd>
          </div>
          <div>
            <dt>Quantity:</dt>
            <dd>{quantityText(waybill.allocation.quantity, waybill.allocation.unit)}</dd>
          </div>
          <div>
            <dt>Total weight:</dt>
            <dd>{formatKg(details.weightKg)}</dd>
          </div>
        </dl>
        {containers.length > 0 ? (
          <table className={styles.paperTable}>
            <thead>
              <tr>
                <th scope="col">Container No.</th>
                <th scope="col">Seal No.</th>
                <th scope="col">Size</th>
                <th scope="col">Weight</th>
              </tr>
            </thead>
            <tbody>
              {containers.map((line) => (
                <tr key={line.containerId ?? line.containerNumber}>
                  <td>{line.containerNumber}</td>
                  <td>{line.sealNumber}</td>
                  <td>{line.size ? CONTAINER_SIZE_LABELS[line.size] : '—'}</td>
                  <td>{line.weightKg ? formatKg(line.weightKg) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
      <section className={styles.paperSection}>
        <h3>TARIFFS</h3>
        <dl className={styles.paperTariffs}>
          <div>
            <dt>Destination:</dt>
            <dd>{formatUsd(details.tariffDestinationUsd)}</dd>
          </div>
          {details.tariffReturnUsd !== null ? (
            <div>
              <dt>Return container:</dt>
              <dd>{formatUsd(details.tariffReturnUsd)}</dd>
            </div>
          ) : null}
        </dl>
      </section>
      <footer className={styles.paperFooter}>
        <p>
          Generated by Sora General LCS
          <br />
          Revision {revision} issued {formatDateTime(created)}
        </p>
        <p className={styles.paperBarcode} aria-label={`Barcode ${waybill.waybillNumber}`}>
          <span aria-hidden="true" />
          {waybill.waybillNumber}
        </p>
      </footer>
    </article>
  );
}

interface HistoryEntry {
  readonly at: string;
  readonly title: string;
  readonly detail: string;
}

/** The waybill's history from its own records: commit, corrections, copies and reversal. */
export function waybillTimeline(waybill: WaybillDetail): readonly HistoryEntry[] {
  const entries: HistoryEntry[] = [
    {
      at: waybill.createdAt,
      title: 'Committed',
      detail: `Waybill ${waybill.waybillNumber} committed by ${waybill.createdBy.displayName}: ${quantityText(waybill.allocation.quantity, waybill.allocation.unit)}; order ${ORDER_STATUS_LABELS[waybill.statusEffect.from]} → ${ORDER_STATUS_LABELS[waybill.statusEffect.to]}.`,
    },
  ];
  for (const revision of waybill.revisions.slice(1)) {
    entries.push({
      at: revision.createdAt,
      title: `Corrected (revision ${String(revision.revision)})`,
      detail: `${revision.createdBy.displayName}: ${revision.reason ?? ''}.`,
    });
  }
  for (const output of waybill.outputs) {
    entries.push({
      at: output.createdAt,
      title: `${copyTitle(output)} · revision ${String(output.revision)}`,
      detail: `By ${output.createdBy.displayName}${output.reason ? `: ${output.reason}` : ''}.`,
    });
  }
  if (waybill.reversal) {
    const effect = waybill.reversal.statusEffect;
    entries.push({
      at: waybill.reversal.reversedAt,
      title: 'Reversed',
      detail: `${waybill.reversal.reversedBy.displayName}: ${waybill.reversal.reason}. Order ${ORDER_STATUS_LABELS[effect.from]} → ${ORDER_STATUS_LABELS[effect.to]}.`,
    });
  }
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.at.localeCompare(b.entry.at) || a.index - b.index)
    .map(({ entry }) => entry);
}

export function WaybillHistory({
  waybill,
  limit,
}: {
  readonly waybill: WaybillDetail;
  /** Show only the latest entries. */
  readonly limit?: number;
}) {
  const all = waybillTimeline(waybill);
  const shown = limit === undefined ? all : all.slice(-limit);
  return (
    <ol className={styles.history}>
      {shown.map((entry, index) => (
        <li key={`${entry.at}-${String(index)}`}>
          <span className={styles.historyTime}>{formatDateTime(entry.at)}</span>
          <span className={styles.historyBody}>
            <strong>{entry.title}</strong>
            <span>{entry.detail}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Opens a PDF blob in the browser's print dialog (hidden frame; a new tab if that fails). */
function printBlob(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.title = 'Waybill print';
  frame.src = url;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(url, '_blank', 'noopener');
    }
    // Leave time for the print dialog to read the document.
    window.setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };
  document.body.append(frame);
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

export interface CopyRequest {
  readonly revision: number;
  readonly purpose: WaybillOutputPurpose;
  readonly reason?: string;
}

/**
 * Records a PDF copy (spec WB 05, WB 07) and prints or downloads it. The
 * first copy of a revision needs no reason; the API refuses a reprint
 * without one.
 */
export function useWaybillCopy(waybill: Pick<WaybillDetail, 'id' | 'waybillNumber'>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (request: CopyRequest) => {
      const file = await apiRequestFile(`${WAYBILLS_PATH}/${waybill.id}/outputs`, {
        body: {
          revision: request.revision,
          purpose: request.purpose,
          ...(request.reason ? { reason: request.reason } : {}),
        },
      });
      const name = file.fileName ?? `${waybill.waybillNumber}-rev${String(request.revision)}.pdf`;
      if (request.purpose === 'PRINT') printBlob(file.blob);
      else downloadBlob(file.blob, name);
      return Number(file.headers.get('x-waybill-copy') ?? '0');
    },
    onMutate: clearErrorToasts,
    onSuccess: (sequence, { revision, purpose }) => {
      showToast({
        tone: 'success',
        text: `Copy ${String(sequence)} of revision ${String(revision)} recorded${purpose === 'PRINT' ? ' and sent to the print dialog' : ' and downloaded'}.`,
      });
    },
    onError: (error) => {
      showToast({ tone: 'error', text: describeApiError(error, 'The copy was not made') });
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: [WAYBILLS_PATH] });
    },
  });
}

/**
 * Print or download the current revision: the first copy right away, a
 * reprint after asking for the reason.
 */
export function useCopyAction(waybill: WaybillDetail) {
  const copy = useWaybillCopy(waybill);
  const [asking, setAsking] = useState<WaybillOutputPurpose | null>(null);
  const start = (purpose: WaybillOutputPurpose) => {
    copy.reset();
    if (copiesOf(waybill.outputs, waybill.revision) === 0) {
      copy.mutate({ revision: waybill.revision, purpose });
    } else {
      setAsking(purpose);
    }
  };
  return { copy, asking, setAsking, start };
}

/** Modal asking the reason of a reprint (native <dialog>: focus trap, Escape). */
export function ReprintReasonDialog({
  purpose,
  waybill,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  readonly purpose: WaybillOutputPurpose | null;
  readonly waybill: WaybillDetail;
  readonly busy: boolean;
  readonly error: unknown;
  readonly onConfirm: (reason: string) => void;
  readonly onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const ids = { title: useId(), reason: useId(), error: useId() };
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const open = purpose !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setReason('');
      setProblem(null);
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // Other failures are shown as a message at the top right.
  const serverProblem = error instanceof ApiError ? (error.fields.reason ?? null) : null;
  const shownProblem = problem ?? serverProblem;
  const copies = copiesOf(waybill.outputs, waybill.revision);
  return (
    <dialog
      ref={dialogRef}
      className={recordStyles.dialog}
      aria-labelledby={ids.title}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <form
        className={recordStyles.dialogBody}
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = reason.trim();
          if (trimmed === '') {
            setProblem('Enter the reason for this reprint');
            return;
          }
          onConfirm(trimmed);
        }}
      >
        <h2 id={ids.title} className={recordStyles.dialogTitle}>
          {purpose === 'DOWNLOAD' ? 'Download another copy' : 'Reprint waybill'}
        </h2>
        <p className="helper-text">
          {revisionLabel(waybill.revision)} of {waybill.waybillNumber} was already issued ({copies}{' '}
          {copies === 1 ? 'copy' : 'copies'}). The reason is recorded in the audit history.
        </p>
        <label className="form-label" htmlFor={ids.reason}>
          Reason for reprint
          <span className={styles.required} aria-hidden="true">
            *
          </span>
        </label>
        <textarea
          id={ids.reason}
          className="form-control"
          rows={3}
          maxLength={500}
          value={reason}
          aria-required
          aria-invalid={shownProblem ? true : undefined}
          aria-describedby={shownProblem ? ids.error : undefined}
          onChange={(event) => {
            setReason(event.target.value);
            setProblem(null);
          }}
        />
        {shownProblem ? (
          <p id={ids.error} className="field-error">
            {shownProblem}
          </p>
        ) : null}
        <div className={recordStyles.dialogActions}>
          <button
            type="button"
            className={`button ${recordStyles.buttonQuiet}`}
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
          <button type="submit" className="button button-primary" disabled={busy} aria-busy={busy}>
            {busy ? 'Working…' : purpose === 'DOWNLOAD' ? 'Record & download' : 'Record & print'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Facts row of the detail and action screens: customer, allocation, driver, vehicle... */
export function WaybillFacts({ waybill }: { readonly waybill: WaybillDetail }) {
  return (
    <dl className={styles.facts}>
      <div>
        <BuildingIcon size={26} />
        <dt>Customer</dt>
        <dd>
          {waybill.customer.companyName}
          <span className={styles.factDetail}>
            Telephone: {waybill.order.customer.telephone ?? '—'}
          </span>
        </dd>
      </div>
      <div>
        <ContainerIcon size={26} />
        <dt>Allocation</dt>
        <dd>{quantityText(waybill.allocation.quantity, waybill.allocation.unit)}</dd>
      </div>
      <div>
        <TruckIcon size={26} />
        <dt>Driver</dt>
        <dd>{waybill.driverName}</dd>
      </div>
      <div>
        <TruckIcon size={26} />
        <dt>Vehicle</dt>
        <dd>{waybill.vehiclePlate}</dd>
      </div>
      <div>
        <InfoIcon size={26} />
        <dt>Inspection</dt>
        <dd>{INSPECTION_LOCATION_LABELS[waybill.inspectionLocation]}</dd>
      </div>
      <div>
        <LayersIcon size={26} />
        <dt>Final destination</dt>
        <dd>{waybill.finalDestination}</dd>
      </div>
    </dl>
  );
}
