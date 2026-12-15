'use client';

import {
  CorrectWaybillRequestSchema,
  INSPECTION_LOCATION_LABELS,
  INSPECTION_LOCATIONS,
  type InspectionLocation,
  ORDER_STATUS_LABELS,
  type WaybillDetail,
  WaybillDetailSchema,
  type WaybillOutputPurpose,
  WaybillReversalPreviewSchema,
} from '@lcs/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useId, useMemo, useState } from 'react';

import {
  AlertCircleIcon,
  AlertTriangleIcon,
  ArrowRightIcon,
  CheckCircleSolidIcon,
  ClockIcon,
  ContainerIcon,
  FileIcon,
  InfoIcon,
  LayersIcon,
  LockIcon,
  PencilIcon,
  PrinterIcon,
  ShieldCheckIcon,
  SlidersIcon,
  UndoIcon,
} from '../../../components/icons';
import { Notice } from '../../../components/records/notice';
import { OrderStatusBadge } from '../../../components/status-badge';
import { apiRequest } from '../../../lib/api/client';
import { ApiError } from '../../../lib/api/errors';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate, formatDateTime, toInputDecimal } from '../../../lib/format';
import { useHasPermission, useSession } from '../../../lib/session/session-provider';
import orderStyles from '../orders/orders.module.css';
import {
  amountText,
  copiesOf,
  formatKg,
  formatUsd,
  quantityText,
  revisionLabel,
  WAYBILLS_PATH,
} from './waybill-display';
import {
  remainingNote,
  revisionDetails,
  useWaybill,
  useWaybillCopy,
  WaybillDocument,
  waybillQueryKey,
  WaybillStatusBadge,
} from './waybill-parts';
import styles from './waybills.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

type Tab = 'correction' | 'reprint' | 'reversal';
const TABS: readonly Tab[] = ['correction', 'reprint', 'reversal'];

/**
 * "Correct & reissue waybill" (approved correction, reprint and reversal
 * templates): one page with the three controlled actions. Each is audited
 * with its reason; none overwrites the original revision.
 */
export function WaybillActionsScreen({ waybillId }: { readonly waybillId: string }) {
  const waybill = useWaybill(waybillId);
  if (waybill.isPending) {
    return (
      <div className="page-container" aria-busy="true">
        <p className="helper-text">Loading the waybill…</p>
      </div>
    );
  }
  if (waybill.isError) {
    return (
      <div className="page-container">
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(waybill.error, 'The waybill could not be loaded'),
          }}
        />
        <Link href="/waybills">Back to waybills</Link>
      </div>
    );
  }
  return <Actions waybill={waybill.data} />;
}

function Actions({ waybill }: { readonly waybill: WaybillDetail }) {
  const params = useSearchParams();
  const router = useRouter();
  const canCorrect = useHasPermission('waybills.correct');
  const canReverse = useHasPermission('waybills.reverse');
  const committed = waybill.status === 'COMMITTED';
  const allowed: Record<Tab, boolean> = {
    correction: committed && canCorrect,
    reprint: true,
    reversal: committed && canReverse,
  };
  const requested = params.get('tab');
  const tab: Tab =
    TABS.find((candidate) => candidate === requested && allowed[candidate]) ??
    TABS.find((candidate) => allowed[candidate]) ??
    'reprint';
  const back = `/waybills/${waybill.id}`;
  const formId = useId();

  const primary: Record<Tab, { label: string; danger?: boolean }> = {
    correction: { label: 'Create correction & reissue PDF' },
    reprint: { label: 'Record & reprint PDF' },
    reversal: { label: 'Reverse waybill', danger: true },
  };

  return (
    <div className="page-container">
      <nav aria-label="Breadcrumb" className={orderStyles.breadcrumb}>
        <ol>
          <li>
            <Link href="/waybills">Waybills</Link>
          </li>
          <li>
            <Link href={back}>{waybill.waybillNumber}</Link>
          </li>
          <li aria-current="page">
            {tab === 'correction' ? 'Correction' : tab === 'reprint' ? 'Reprint' : 'Reversal'}
          </li>
        </ol>
      </nav>

      <header className={styles.detailHeader}>
        <div className={styles.actionTitle}>
          <FileIcon size={40} />
          <div>
            <h1>Correct &amp; reissue waybill</h1>
            <p className={orderStyles.subtitle}>
              Create a new revision without overwriting the original.
            </p>
          </div>
        </div>
        <div className={styles.headerActions}>
          <Link href={back} className="button button-secondary">
            Cancel
          </Link>
          <button
            type="submit"
            form={formId}
            className={`button ${primary[tab].danger ? styles.dangerSolid : 'button-primary'}`}
          >
            {primary[tab].label}
          </button>
        </div>
      </header>

      <div className={styles.modeRow}>
        <div className={styles.modeTabs} role="tablist" aria-label="Controlled action">
          <ModeTab tab="correction" current={tab} allowed={allowed.correction} waybill={waybill}>
            <PencilIcon size={22} />
            Correction
          </ModeTab>
          <ModeTab tab="reprint" current={tab} allowed={allowed.reprint} waybill={waybill}>
            <PrinterIcon size={22} />
            Reprint only
          </ModeTab>
          <ModeTab tab="reversal" current={tab} allowed={allowed.reversal} waybill={waybill} danger>
            <UndoIcon size={22} />
            Reverse waybill
          </ModeTab>
        </div>
        <p className={styles.modeHelp}>
          <InfoIcon size={22} />
          <span>
            <strong>Correction:</strong> create a new revision to fix recorded values.{' '}
            <strong>Reprint:</strong> generate a copy of an existing revision.{' '}
            <strong>Reversal:</strong> cancel the waybill and recalculate the related order status.
          </span>
        </p>
      </div>

      <WaybillBar waybill={waybill} />

      {tab === 'correction' ? (
        <CorrectionTab
          formId={formId}
          waybill={waybill}
          onDone={() => {
            router.push(`${back}?corrected=1`);
          }}
        />
      ) : tab === 'reprint' ? (
        <ReprintTab formId={formId} waybill={waybill} />
      ) : (
        <ReversalTab
          formId={formId}
          waybill={waybill}
          onDone={() => {
            router.push(back);
          }}
        />
      )}
    </div>
  );
}

function ModeTab({
  tab,
  current,
  allowed,
  waybill,
  danger = false,
  children,
}: {
  readonly tab: Tab;
  readonly current: Tab;
  readonly allowed: boolean;
  readonly waybill: WaybillDetail;
  readonly danger?: boolean;
  readonly children: React.ReactNode;
}) {
  const active = tab === current;
  const className = `${styles.modeTab}${danger ? ` ${styles.modeDanger}` : ''}${active ? ` ${styles.modeActive}` : ''}`;
  if (!allowed) {
    return (
      <span
        className={`${className} ${styles.modeDisabled}`}
        role="tab"
        aria-selected="false"
        aria-disabled="true"
        title={
          waybill.status === 'REVERSED'
            ? 'This waybill is reversed'
            : 'You do not have the permission for this action'
        }
      >
        {children}
      </span>
    );
  }
  return (
    <Link
      href={`/waybills/${waybill.id}/actions?tab=${tab}`}
      replace
      className={className}
      role="tab"
      aria-selected={active}
    >
      {children}
    </Link>
  );
}

function WaybillBar({ waybill }: { readonly waybill: WaybillDetail }) {
  return (
    <section className={styles.waybillBar} aria-label={`Waybill ${waybill.waybillNumber}`}>
      <p className={styles.waybillBarNumber}>
        <FileIcon size={24} />
        {waybill.waybillNumber}
      </p>
      <WaybillStatusBadge status={waybill.status} />
      <span className={styles.revisionChip}>{revisionLabel(waybill.revision)}</span>
      <p className={styles.waybillBarItem}>
        Order <strong>{waybill.order.orderNumber}</strong>
      </p>
      <p className={styles.waybillBarItem}>{waybill.customer.companyName}</p>
      <p className={styles.waybillBarItem}>
        <ContainerIcon size={22} />
        <span className={styles.stack}>
          <span className={styles.secondary}>Allocation</span>
          <strong>{quantityText(waybill.allocation.quantity, waybill.allocation.unit)}</strong>
        </span>
      </p>
    </section>
  );
}

// ---------------------------------------------------------------- correction

interface CorrectionValues {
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

type CorrectionField = keyof CorrectionValues;

const CORRECTION_ROWS: readonly {
  readonly field: CorrectionField;
  readonly label: string;
  readonly inputMode?: 'decimal';
  readonly type?: 'date';
}[] = [
  { field: 'driverName', label: 'Driver Name' },
  { field: 'vehiclePlate', label: 'Vehicle Plate Number' },
  { field: 'waybillDate', label: 'Waybill Date', type: 'date' },
  { field: 'checkpoint', label: 'Checkpoint' },
  { field: 'finalDestination', label: 'Final Destination' },
  { field: 'inspectionLocation', label: 'Inspection Location' },
  { field: 'weightKg', label: 'Weight', inputMode: 'decimal' },
  { field: 'tariffDestinationUsd', label: 'Tariff to Destination', inputMode: 'decimal' },
  { field: 'tariffReturnUsd', label: 'Return Container', inputMode: 'decimal' },
  { field: 'goodsDescription', label: 'Description' },
];

function initialCorrection(waybill: WaybillDetail): CorrectionValues {
  return {
    driverName: waybill.driverName,
    vehiclePlate: waybill.vehiclePlate,
    waybillDate: waybill.waybillDate,
    checkpoint: waybill.checkpoint,
    finalDestination: waybill.finalDestination,
    inspectionLocation: waybill.inspectionLocation,
    weightKg: toInputDecimal(waybill.weightKg),
    tariffDestinationUsd: toInputDecimal(waybill.tariffDestinationUsd),
    tariffReturnUsd: toInputDecimal(waybill.tariffReturnUsd),
    goodsDescription: waybill.goodsDescription,
  };
}

/** The value as shown in the "Original value" column. */
function originalText(waybill: WaybillDetail, field: CorrectionField): string {
  switch (field) {
    case 'waybillDate':
      return formatDate(waybill.waybillDate);
    case 'inspectionLocation':
      return INSPECTION_LOCATION_LABELS[waybill.inspectionLocation];
    case 'weightKg':
      return formatKg(waybill.weightKg);
    case 'tariffDestinationUsd':
      return formatUsd(waybill.tariffDestinationUsd);
    case 'tariffReturnUsd':
      return waybill.tariffReturnUsd === null
        ? 'Not applicable'
        : formatUsd(waybill.tariffReturnUsd);
    default:
      return waybill[field];
  }
}

/** Whether a corrected value differs from the current one (as the API will compare it). */
function differs(field: CorrectionField, before: string, after: string): boolean {
  const normalize = (value: string) => {
    const trimmed = value.trim().replace(/\s+/g, ' ');
    if (field === 'vehiclePlate') return trimmed.toUpperCase();
    if (field === 'weightKg' || field === 'tariffDestinationUsd' || field === 'tariffReturnUsd') {
      const number = trimmed.replace(/,/g, '');
      return /^\d+(\.\d+)?$/.test(number)
        ? toInputDecimal(number.includes('.') ? number : `${number}.0`)
        : number;
    }
    return trimmed;
  };
  return normalize(before) !== normalize(after);
}

function CorrectionTab({
  formId,
  waybill,
  onDone,
}: {
  readonly formId: string;
  readonly waybill: WaybillDetail;
  readonly onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const session = useSession();
  const original = useMemo(() => initialCorrection(waybill), [waybill]);
  const [values, setValues] = useState<CorrectionValues>(original);
  const [reason, setReason] = useState('');
  const [printAfter, setPrintAfter] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<CorrectionField | 'reason', string>>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const copy = useWaybillCopy(waybill);
  const ids = {
    details: useId(),
    result: useId(),
    impact: useId(),
    audit: useId(),
    reason: useId(),
  };
  const bulk = waybill.shipmentType === 'BULK';
  const rows = CORRECTION_ROWS.filter((row) => !(bulk && row.field === 'tariffReturnUsd'));
  const changed = rows.filter((row) => differs(row.field, original[row.field], values[row.field]));

  const correct = useMutation({
    mutationFn: (body: unknown) =>
      apiRequest(`${WAYBILLS_PATH}/${waybill.id}/corrections`, {
        method: 'POST',
        body,
        schema: WaybillDetailSchema,
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(waybillQueryKey(updated.id), updated);
      await queryClient.invalidateQueries({ queryKey: [WAYBILLS_PATH] });
      if (printAfter) {
        try {
          await copy.mutateAsync({ revision: updated.revision, purpose: 'PRINT' });
        } catch {
          // The correction stands; printing can be retried from the detail page.
        }
      }
      onDone();
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        const next: Partial<Record<CorrectionField | 'reason', string>> = {};
        for (const [field, message] of Object.entries(error.fields)) {
          if (field === 'reason' || rows.some((row) => row.field === field)) {
            next[field as CorrectionField | 'reason'] = message;
          }
        }
        setErrors(next);
      }
      setNotice(describeApiError(error, 'The correction was not saved'));
    },
  });

  const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNotice(null);
    const body = {
      version: waybill.version,
      reason,
      ...values,
      tariffReturnUsd: bulk ? null : values.tariffReturnUsd,
    };
    const result = CorrectWaybillRequestSchema.safeParse(body);
    const next: Partial<Record<CorrectionField | 'reason', string>> = {};
    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = String(issue.path[0] ?? '') as CorrectionField | 'reason';
        next[field] ??= issue.message;
      }
    }
    if (!bulk && values.tariffReturnUsd.trim() === '') {
      next.tariffReturnUsd = 'Enter the tariff for the return container';
    }
    if (changed.length === 0) next.reason ??= 'Change at least one value to correct the waybill';
    setErrors(next);
    if (Object.keys(next).length > 0) {
      setNotice('Check the highlighted fields.');
      return;
    }
    correct.mutate(body);
  };

  const set = (field: CorrectionField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors(({ [field]: _cleared, ...rest }) => rest);
  };

  return (
    <form id={formId} noValidate onSubmit={submit} className={styles.actionLayout}>
      <section className="panel" aria-labelledby={ids.details}>
        <h2 id={ids.details} className={styles.panelTitle}>
          <SlidersIcon size={26} />
          Correction details
        </h2>
        <div className={styles.reasonRow}>
          <label htmlFor={ids.reason} className={styles.rowLabel}>
            Reason for correction
            <span className={styles.required} aria-hidden="true">
              *
            </span>
          </label>
          <div className={styles.rowControl}>
            <input
              id={ids.reason}
              className="form-control"
              maxLength={500}
              value={reason}
              aria-required
              aria-invalid={errors.reason ? true : undefined}
              aria-describedby={errors.reason ? `${ids.reason}-error` : undefined}
              onChange={(event) => {
                setReason(event.target.value);
                setErrors(({ reason: _cleared, ...rest }) => rest);
              }}
            />
            {errors.reason ? (
              <p id={`${ids.reason}-error`} className="field-error">
                {errors.reason}
              </p>
            ) : null}
          </div>
        </div>
        <p className={styles.infoLine}>
          <InfoIcon size={20} />
          Reason, actor, time and changed values are written to audit history.
        </p>
        <Notice message={notice ? { tone: 'error', text: notice } : null} />
        <ScrollArea className={styles.tableScroll}>
          <table className={`data-table ${styles.correctionTable}`}>
            <caption className="visually-hidden">Original and corrected values</caption>
            <thead>
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Original value</th>
                <th scope="col">Corrected value</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const id = `correction-${row.field}`;
                const isChanged = changed.includes(row);
                const error = errors[row.field];
                return (
                  <tr key={row.field}>
                    <th scope="row">
                      <label htmlFor={id}>{row.label}</label>
                    </th>
                    <td>{originalText(waybill, row.field)}</td>
                    <td>
                      <div
                        className={`${styles.correctedCell}${isChanged ? ` ${styles.correctedChanged}` : ''}`}
                      >
                        {row.field === 'inspectionLocation' ? (
                          <select
                            id={id}
                            className="form-control"
                            value={values.inspectionLocation}
                            onChange={(event) => {
                              set('inspectionLocation', event.target.value);
                            }}
                          >
                            {INSPECTION_LOCATIONS.map((location) => (
                              <option key={location} value={location}>
                                {INSPECTION_LOCATION_LABELS[location]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            id={id}
                            className="form-control"
                            type={row.type ?? 'text'}
                            inputMode={row.inputMode}
                            autoComplete="off"
                            value={values[row.field]}
                            aria-invalid={error ? true : undefined}
                            aria-describedby={error ? `${id}-error` : undefined}
                            onChange={(event) => {
                              set(row.field, event.target.value);
                            }}
                          />
                        )}
                        {isChanged ? <CheckCircleSolidIcon size={22} title="Changed" /> : null}
                      </div>
                      {error ? (
                        <p id={`${id}-error`} className="field-error">
                          {error}
                        </p>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollArea>
        <div className={styles.lockedAllocation}>
          <h3 className={styles.subTitle}>
            <ContainerIcon size={24} />
            Allocation
          </h3>
          <p className={styles.lockedFacts}>
            {waybill.lines.some((line) => line.containerNumber) ? (
              <span>
                <strong>Container:</strong>{' '}
                {waybill.lines
                  .map((line) => line.containerNumber)
                  .filter(Boolean)
                  .join(', ')}
              </span>
            ) : null}
            <span>
              <strong>Quantity:</strong>{' '}
              {quantityText(waybill.allocation.quantity, waybill.allocation.unit)}
            </span>
            <span className={styles.lockNote}>
              <LockIcon size={18} />
              Committed allocation cannot be changed during correction. Reverse the waybill to
              change it.
            </span>
          </p>
        </div>
      </section>

      <div className={styles.sideColumn}>
        <section className="panel" aria-labelledby={ids.result}>
          <h2 id={ids.result} className={styles.panelTitle}>
            <LayersIcon size={26} />
            Revision result
          </h2>
          <ul className={styles.resultBox}>
            <li>New revision: {waybill.revision + 1}</li>
            <li>PDF will be reissued for Revision {waybill.revision + 1}.</li>
            <li>
              The previous revision ({waybill.revision}) remains accessible, marked superseded.
            </li>
          </ul>
          <label className={styles.checkRow}>
            <input
              type="checkbox"
              checked={printAfter}
              onChange={(event) => {
                setPrintAfter(event.target.checked);
              }}
            />
            Print after creation
          </label>
        </section>
        <section className={`panel ${styles.impactGood}`} aria-labelledby={ids.impact}>
          <h2 id={ids.impact} className={styles.panelTitle}>
            <CheckCircleSolidIcon size={26} />
            Status impact
          </h2>
          <ul className={styles.dotList}>
            <li>No order quantity change.</li>
            <li>
              Order remains <OrderStatusBadge status={waybill.order.status} />
            </li>
            <li>{remainingNote(waybill.order)}.</li>
          </ul>
        </section>
        <section className="panel" aria-labelledby={ids.audit}>
          <h2 id={ids.audit} className={styles.panelTitle}>
            <ClockIcon size={26} />
            Audit preview
          </h2>
          <ol className={styles.history}>
            <li>
              <span className={styles.historyTime}>On save</span>
              <span className={styles.historyBody}>
                Correction created by {session.user.displayName}.
              </span>
            </li>
            <li>
              <span className={styles.historyTime}>On save</span>
              <span className={styles.historyBody}>
                Reason recorded: {reason.trim() === '' ? '—' : reason.trim()}
              </span>
            </li>
            {changed.map((row) => (
              <li key={row.field}>
                <span className={styles.historyTime}>On save</span>
                <span className={styles.historyBody}>
                  {row.label}: {originalText(waybill, row.field)} → {values[row.field]}
                </span>
              </li>
            ))}
            <li>
              <span className={styles.historyTime}>On save</span>
              <span className={styles.historyBody}>
                Revision {waybill.revision + 1} PDF available.
              </span>
            </li>
          </ol>
          <p className={styles.infoLine}>
            <InfoIcon size={20} />
            Reprints also require a reason and are logged separately.
          </p>
        </section>
      </div>
      <div className={`${styles.formFooter} ${styles.fullRow}`}>
        <Link href={`/waybills/${waybill.id}`} className="button button-secondary">
          Cancel
        </Link>
        <button
          type="submit"
          className="button button-primary"
          disabled={correct.isPending}
          aria-busy={correct.isPending}
        >
          {correct.isPending ? 'Saving…' : 'Create correction & reissue PDF'}
        </button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ reprint

function ReprintTab({
  formId,
  waybill,
}: {
  readonly formId: string;
  readonly waybill: WaybillDetail;
}) {
  const session = useSession();
  const copy = useWaybillCopy(waybill);
  const [revision, setRevision] = useState(waybill.revision);
  const [purpose, setPurpose] = useState<WaybillOutputPurpose>('PRINT');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const ids = {
    form: useId(),
    result: useId(),
    impact: useId(),
    audit: useId(),
    reason: useId(),
    revision: useId(),
  };
  const copies = copiesOf(waybill.outputs, revision);
  const reprint = copies > 0;
  const details = revisionDetails(waybill, revision);
  const containerText = waybill.lines
    .map((line) => line.containerNumber)
    .filter(Boolean)
    .join(', ');

  const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setProblem(null);
    setDone(null);
    if (reprint && reason.trim() === '') {
      setProblem('Enter the reason for this reprint');
      return;
    }
    copy.mutate(
      { revision, purpose, ...(reprint ? { reason: reason.trim() } : {}) },
      {
        onSuccess: (sequence) => {
          setDone(sequence);
          setReason('');
        },
      },
    );
  };
  const serverProblem = copy.error instanceof ApiError ? (copy.error.fields.reason ?? null) : null;

  return (
    <form id={formId} noValidate onSubmit={submit} className={styles.actionLayout}>
      <section className="panel" aria-labelledby={ids.form}>
        <h2 id={ids.form} className={styles.panelTitle}>
          <PrinterIcon size={26} />
          Reprint waybill PDF
        </h2>
        <div className={styles.reprintColumns}>
          <div className={styles.formRows}>
            <div>
              <label htmlFor={ids.revision} className="form-label">
                Revision to reprint
                <span className={styles.required} aria-hidden="true">
                  *
                </span>
              </label>
              <select
                id={ids.revision}
                className="form-control"
                value={revision}
                onChange={(event) => {
                  setRevision(Number(event.target.value));
                  setDone(null);
                }}
              >
                {waybill.revisions.map((row) => (
                  <option key={row.revision} value={row.revision}>
                    {revisionLabel(row.revision)} — {formatDateTime(row.createdAt)}
                    {row.revision < waybill.revision ? ' (superseded)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={ids.reason} className="form-label">
                Reason for reprint
                {reprint ? (
                  <span className={styles.required} aria-hidden="true">
                    *
                  </span>
                ) : null}
              </label>
              <textarea
                id={ids.reason}
                className="form-control"
                rows={3}
                maxLength={500}
                value={reason}
                disabled={!reprint}
                placeholder={reprint ? '' : 'Not needed: this is the first copy of the revision'}
                aria-invalid={problem || serverProblem ? true : undefined}
                aria-describedby={problem || serverProblem ? `${ids.reason}-error` : undefined}
                onChange={(event) => {
                  setReason(event.target.value);
                  setProblem(null);
                }}
              />
              {problem || serverProblem ? (
                <p id={`${ids.reason}-error`} className="field-error">
                  {problem ?? serverProblem}
                </p>
              ) : null}
            </div>
            <p className={styles.infoLine}>
              <InfoIcon size={20} />A reprint does not create a new revision or change waybill
              values.
            </p>
            <dl className={styles.summaryTable}>
              <dt>Waybill</dt>
              <dd>{waybill.waybillNumber}</dd>
              <dt>Order</dt>
              <dd>{waybill.order.orderNumber}</dd>
              <dt>Vehicle</dt>
              <dd>{details.vehiclePlate}</dd>
              {containerText ? (
                <>
                  <dt>Container</dt>
                  <dd>{containerText}</dd>
                </>
              ) : (
                <>
                  <dt>Quantity</dt>
                  <dd>{quantityText(waybill.allocation.quantity, waybill.allocation.unit)}</dd>
                </>
              )}
              <dt>Revision</dt>
              <dd>{revision}</dd>
            </dl>
            <fieldset className={styles.printOptions}>
              <legend className={styles.subTitle}>Print options</legend>
              <label className={styles.checkRow}>
                <input
                  type="radio"
                  name="purpose"
                  checked={purpose === 'PRINT'}
                  onChange={() => {
                    setPurpose('PRINT');
                  }}
                />
                Print now
              </label>
              <label className={styles.checkRow}>
                <input
                  type="radio"
                  name="purpose"
                  checked={purpose === 'DOWNLOAD'}
                  onChange={() => {
                    setPurpose('DOWNLOAD');
                  }}
                />
                Download another copy
              </label>
              <p className={styles.mutedText}>Copies and printer are chosen in the print dialog.</p>
            </fieldset>
          </div>
          <div className={styles.thumbFrame} aria-hidden="true">
            <WaybillDocument waybill={waybill} revision={revision} compact />
          </div>
        </div>
        {copy.isError && !serverProblem ? (
          <Notice
            message={{ tone: 'error', text: describeApiError(copy.error, 'The copy was not made') }}
          />
        ) : null}
        {done !== null ? (
          <Notice
            message={{
              tone: 'success',
              text: `Copy ${String(done)} of revision ${String(revision)} recorded${purpose === 'PRINT' ? ' and sent to the print dialog' : ' and downloaded'}.`,
            }}
          />
        ) : null}
      </section>

      <div className={styles.sideColumn}>
        <section className="panel" aria-labelledby={ids.result}>
          <h2 id={ids.result} className={styles.panelTitle}>
            <LayersIcon size={26} />
            Reprint result
          </h2>
          <ul className={styles.resultBox}>
            <li>Same revision: {revision}</li>
            <li>No field changes.</li>
            <li>
              {reprint ? 'Reprint count' : 'Copies'}: {copies} → {copies + 1}.
            </li>
          </ul>
        </section>
        <section className={`panel ${styles.impactGood}`} aria-labelledby={ids.impact}>
          <h2 id={ids.impact} className={styles.panelTitle}>
            <CheckCircleSolidIcon size={26} />
            Status impact
          </h2>
          <ul className={styles.dotList}>
            <li>No allocation change.</li>
            <li>
              Order remains <OrderStatusBadge status={waybill.order.status} />
            </li>
            <li>{remainingNote(waybill.order)}.</li>
          </ul>
        </section>
        <section className="panel" aria-labelledby={ids.audit}>
          <h2 id={ids.audit} className={styles.panelTitle}>
            <ClockIcon size={26} />
            Audit preview
          </h2>
          <ol className={styles.history}>
            <li>
              <span className={styles.historyTime}>On copy</span>
              <span className={styles.historyBody}>
                {reprint ? 'Reprint' : 'Issue'} requested by {session.user.displayName}.
              </span>
            </li>
            {reprint ? (
              <li>
                <span className={styles.historyTime}>On copy</span>
                <span className={styles.historyBody}>
                  Reason recorded: {reason.trim() === '' ? '—' : reason.trim()}
                </span>
              </li>
            ) : null}
            <li>
              <span className={styles.historyTime}>On copy</span>
              <span className={styles.historyBody}>
                Revision {revision} {purpose === 'PRINT' ? 'printed' : 'downloaded'}.
              </span>
            </li>
          </ol>
          <p className={styles.infoLine}>
            <InfoIcon size={20} />
            {revision < waybill.revision || waybill.status === 'REVERSED'
              ? 'This copy is marked across the page: it is not the valid waybill.'
              : 'The original PDF remains unchanged; this action records an additional print event.'}
          </p>
        </section>
      </div>
      <div className={`${styles.formFooter} ${styles.fullRow}`}>
        <Link href={`/waybills/${waybill.id}`} className="button button-secondary">
          Cancel
        </Link>
        <button
          type="submit"
          className="button button-primary"
          disabled={copy.isPending}
          aria-busy={copy.isPending}
        >
          {copy.isPending ? 'Preparing…' : reprint ? 'Record & reprint PDF' : 'Record & print PDF'}
        </button>
      </div>
    </form>
  );
}

// ----------------------------------------------------------------- reversal

function ReversalTab({
  formId,
  waybill,
  onDone,
}: {
  readonly formId: string;
  readonly waybill: WaybillDetail;
  readonly onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const session = useSession();
  const [reason, setReason] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [errors, setErrors] = useState<
    Partial<Record<'reason' | 'confirmation' | 'understood', string>>
  >({});
  const ids = {
    title: useId(),
    impact: useId(),
    audit: useId(),
    reason: useId(),
    confirm: useId(),
  };
  const preview = useQuery({
    queryKey: [WAYBILLS_PATH, 'reversal-preview', waybill.id, waybill.version],
    queryFn: ({ signal }) =>
      apiRequest(`${WAYBILLS_PATH}/${waybill.id}/reversal-preview`, {
        schema: WaybillReversalPreviewSchema,
        signal,
      }),
  });
  const reverse = useMutation({
    mutationFn: () =>
      apiRequest(`${WAYBILLS_PATH}/${waybill.id}/reversal`, {
        method: 'POST',
        body: { version: waybill.version, reason, confirmation },
        schema: WaybillDetailSchema,
      }),
    onSuccess: async (updated) => {
      // The preview no longer applies (the API answers 409 for a reversed waybill).
      queryClient.removeQueries({ queryKey: [WAYBILLS_PATH, 'reversal-preview', waybill.id] });
      queryClient.setQueryData(waybillQueryKey(updated.id), updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [WAYBILLS_PATH] }),
        queryClient.invalidateQueries({ queryKey: ['/orders'] }),
        queryClient.invalidateQueries({ queryKey: ['/operations'] }),
      ]);
      onDone();
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        setErrors({
          ...(error.fields.reason ? { reason: error.fields.reason } : {}),
          ...(error.fields.confirmation ? { confirmation: error.fields.confirmation } : {}),
        });
      }
    },
  });
  const matches = confirmation.trim().toUpperCase() === waybill.waybillNumber;
  const blocked = (preview.data?.blockingContainers.length ?? 0) > 0;
  const departmentName = session.user.department.name;

  const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next: Partial<Record<'reason' | 'confirmation' | 'understood', string>> = {};
    if (reason.trim() === '') next.reason = 'Enter the reason for the reversal';
    if (!matches) next.confirmation = `Type ${waybill.waybillNumber} exactly to confirm`;
    if (!understood) next.understood = 'Confirm that you understand the reversal cannot be undone';
    setErrors(next);
    if (Object.keys(next).length > 0 || blocked) return;
    reverse.mutate();
  };

  const data = preview.data;
  return (
    <form
      id={formId}
      noValidate
      onSubmit={submit}
      className={`panel ${styles.dangerPanel}`}
      aria-labelledby={ids.title}
    >
      <div className={styles.dangerHead}>
        <AlertTriangleIcon size={44} />
        <div>
          <h2 id={ids.title}>Reverse committed waybill?</h2>
          <p>
            This excludes the allocation from shipment totals and recalculates the related order
            status. The action cannot be undone.
          </p>
        </div>
      </div>

      <div className={styles.formRows}>
        <div>
          <label htmlFor={ids.reason} className="form-label">
            Reason for reversal
            <span className={styles.required} aria-hidden="true">
              *
            </span>
          </label>
          <textarea
            id={ids.reason}
            className="form-control"
            rows={2}
            maxLength={500}
            value={reason}
            aria-required
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={errors.reason ? `${ids.reason}-error` : undefined}
            onChange={(event) => {
              setReason(event.target.value);
              setErrors(({ reason: _cleared, ...rest }) => rest);
            }}
          />
          {errors.reason ? (
            <p id={`${ids.reason}-error`} className="field-error">
              {errors.reason}
            </p>
          ) : null}
        </div>
      </div>

      <p className={styles.permissionStrip}>
        <ShieldCheckIcon size={26} />
        <strong>Elevated permission required</strong>
        <span className={styles.selectionDivider} aria-hidden="true" />
        <span>
          Current role: {departmentName} — {session.user.displayName}
        </span>
        <span className="status status-completed">
          <CheckCircleSolidIcon size={18} /> Authorized
        </span>
      </p>

      {preview.isError ? (
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(preview.error, 'The impact could not be calculated'),
          }}
        />
      ) : null}

      <div className={styles.reverseColumns}>
        <section className={styles.subPanel} aria-labelledby={ids.impact}>
          <h3 id={ids.impact} className={styles.subTitle}>
            <LayersIcon size={24} />
            Impact preview
          </h3>
          {data ? (
            <table className={styles.impactTable}>
              <tbody>
                <ImpactRow
                  icon={<FileIcon size={22} />}
                  label="Waybill status"
                  from={<span className="status status-completed">Committed</span>}
                  to={<span className="status status-danger">Reversed</span>}
                />
                <ImpactRow
                  icon={<LayersIcon size={22} />}
                  label="Order status"
                  from={<OrderStatusBadge status={data.orderStatusBefore} />}
                  to={<OrderStatusBadge status={data.orderStatusAfter} />}
                />
                <ImpactRow
                  icon={<ContainerIcon size={22} />}
                  label="Allocation"
                  from={
                    <span className={styles.valueChip}>
                      {data.releasedContainers.length > 0
                        ? data.releasedContainers.join(', ')
                        : quantityText(waybill.allocation.quantity, waybill.allocation.unit)}
                    </span>
                  }
                  to={<span className="status status-completed">Available</span>}
                />
                <ImpactRow
                  icon={<ContainerIcon size={22} />}
                  label={data.unit === 'CONTAINER' ? 'Remaining containers' : 'Remaining quantity'}
                  from={
                    <span className={styles.valueChip}>
                      {amountText(data.remainingBefore, data.unit)}
                    </span>
                  }
                  to={
                    <span className={styles.valueChip}>
                      {amountText(data.remainingAfter, data.unit)}
                    </span>
                  }
                />
                <ImpactRow
                  icon={<FileIcon size={22} />}
                  label="PDF"
                  from={<span className={styles.valueChip}>Revision {waybill.revision}</span>}
                  to={<span className="status status-danger">Superseded</span>}
                />
                <ImpactRow
                  icon={<LayersIcon size={22} />}
                  label="Posted quantity"
                  from={
                    <span className={styles.valueChip}>
                      {amountText(data.shippedBefore, data.unit)}
                    </span>
                  }
                  to={
                    <span className={styles.valueChip}>
                      {amountText(data.shippedAfter, data.unit)}
                    </span>
                  }
                />
              </tbody>
            </table>
          ) : (
            <p className="helper-text">Calculating…</p>
          )}
        </section>
        <section className={styles.subPanel} aria-labelledby={ids.audit}>
          <h3 id={ids.audit} className={styles.subTitle}>
            <ClockIcon size={24} />
            Audit preview
          </h3>
          <ol className={styles.history}>
            <li>
              <span className={styles.historyTime}>On reversal</span>
              <span className={styles.historyBody}>
                Reversal requested by {session.user.displayName}.
              </span>
            </li>
            <li>
              <span className={styles.historyTime}>On reversal</span>
              <span className={styles.historyBody}>
                Reason recorded: {reason.trim() === '' ? '—' : reason.trim()}
              </span>
            </li>
            <li>
              <span className={styles.historyTime}>On reversal</span>
              <span className={styles.historyBody}>
                <span>
                  {waybill.waybillNumber} marked <strong>Reversed</strong>.
                </span>
              </span>
            </li>
            {data && data.releasedContainers.length > 0 ? (
              <li>
                <span className={styles.historyTime}>On reversal</span>
                <span className={styles.historyBody}>
                  <span>
                    Container {data.releasedContainers.join(', ')} released and set to{' '}
                    <strong>Available</strong>.
                  </span>
                </span>
              </li>
            ) : null}
            {data ? (
              <li>
                <span className={styles.historyTime}>On reversal</span>
                <span className={styles.historyBody}>
                  <span>
                    Order {waybill.order.orderNumber} recalculated to{' '}
                    <strong>{ORDER_STATUS_LABELS[data.orderStatusAfter]}</strong>.
                  </span>
                </span>
              </li>
            ) : null}
          </ol>
        </section>
      </div>

      {blocked && data ? (
        <p className={styles.blockedNote} role="alert">
          <AlertCircleIcon size={22} />
          The order cannot reopen:{' '}
          {data.blockingContainers
            .map((entry) => `${entry.containerNumber} is now on open order ${entry.orderNumber}`)
            .join('; ')}
          .
        </p>
      ) : (
        <p className={styles.warningNote}>
          <InfoIcon size={22} />
          {waybill.shipmentType === 'CONTAINER'
            ? `The container${waybill.lines.length === 1 ? '' : 's'} can be allocated to a new waybill after reversal.`
            : 'The quantity can be allocated to a new waybill after reversal.'}
        </p>
      )}

      <div className={styles.confirmRow}>
        <div className={styles.confirmField}>
          <label htmlFor={ids.confirm} className={styles.rowLabel}>
            Type {waybill.waybillNumber} to confirm
            <span className={styles.required} aria-hidden="true">
              *
            </span>
          </label>
          <div className={styles.rowControl}>
            <div className={styles.confirmInput}>
              <input
                id={ids.confirm}
                className="form-control"
                autoComplete="off"
                value={confirmation}
                aria-required
                aria-invalid={errors.confirmation ? true : undefined}
                aria-describedby={errors.confirmation ? `${ids.confirm}-error` : undefined}
                onChange={(event) => {
                  setConfirmation(event.target.value);
                  setErrors(({ confirmation: _cleared, ...rest }) => rest);
                }}
              />
              {matches ? <CheckCircleSolidIcon size={22} title="Matches" /> : null}
            </div>
            {errors.confirmation ? (
              <p id={`${ids.confirm}-error`} className="field-error">
                {errors.confirmation}
              </p>
            ) : null}
          </div>
        </div>
        <div>
          <label className={styles.checkRow}>
            <input
              type="checkbox"
              checked={understood}
              aria-invalid={errors.understood ? true : undefined}
              onChange={(event) => {
                setUnderstood(event.target.checked);
                setErrors(({ understood: _cleared, ...rest }) => rest);
              }}
            />
            I understand this action cannot be undone.
          </label>
          {errors.understood ? <p className="field-error">{errors.understood}</p> : null}
        </div>
      </div>

      {reverse.isError ? (
        <Notice
          message={{
            tone: 'error',
            text: describeApiError(reverse.error, 'The waybill was not reversed'),
          }}
        />
      ) : null}

      <div className={styles.formFooter}>
        <Link href={`/waybills/${waybill.id}`} className="button button-secondary">
          Cancel
        </Link>
        <button
          type="submit"
          className={`button ${styles.dangerSolid}`}
          disabled={reverse.isPending || blocked}
          aria-busy={reverse.isPending}
        >
          {reverse.isPending ? 'Reversing…' : 'Reverse waybill'}
        </button>
      </div>
    </form>
  );
}

function ImpactRow({
  icon,
  label,
  from,
  to,
}: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly from: React.ReactNode;
  readonly to: React.ReactNode;
}) {
  return (
    <tr>
      <td aria-hidden="true">{icon}</td>
      <th scope="row">{label}</th>
      <td>{from}</td>
      <td aria-hidden="true">
        <ArrowRightIcon size={20} />
      </td>
      <td>
        <span className="visually-hidden">becomes </span>
        {to}
      </td>
    </tr>
  );
}
