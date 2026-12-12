'use client';

import { type WaybillDetail } from '@lcs/contracts';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';

import {
  ChevronDownIcon,
  ClockIcon,
  ContainerIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  InfoIcon,
  LayersIcon,
  PencilIcon,
  PrinterIcon,
  UndoIcon,
} from '../../../components/icons';
import { Notice } from '../../../components/records/notice';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useHasPermission, useSession } from '../../../lib/session/session-provider';
import orderStyles from '../orders/orders.module.css';
import { copiesOf, revisionLabel } from './waybill-display';
import {
  remainingNote,
  ReprintReasonDialog,
  StatusEffectBox,
  useCopyAction,
  useWaybill,
  WaybillDocument,
  WaybillFacts,
  WaybillHistory,
  WaybillStatusBadge,
} from './waybill-parts';
import styles from './waybills.module.css';

/** Waybill detail (approved "Waybill detail" templates). */
export function WaybillDetailScreen({ waybillId }: { readonly waybillId: string }) {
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
  return <Detail waybill={waybill.data} />;
}

function Detail({ waybill }: { readonly waybill: WaybillDetail }) {
  const params = useSearchParams();
  const session = useSession();
  const canCorrect = useHasPermission('waybills.correct');
  const canReverse = useHasPermission('waybills.reverse');
  const canAudit = session.permissions.includes('audit.view');
  const canOpenOrders =
    session.modules.includes('orders') && session.permissions.includes('orders.view');
  const committed = waybill.status === 'COMMITTED';
  const [revision, setRevision] = useState(waybill.revision);
  const ids = {
    pdf: useId(),
    effect: useId(),
    history: useId(),
    actions: useId(),
    revision: useId(),
  };
  const { copy, asking, setAsking, start } = useCopyAction(waybill);
  const created = params.get('created') === '1';
  const corrected = params.get('corrected') === '1';

  useEffect(() => {
    setRevision(waybill.revision);
  }, [waybill.revision]);

  const orderLink = canOpenOrders ? (
    <Link href={`/orders/${waybill.order.id}`}>{waybill.order.orderNumber}</Link>
  ) : (
    <strong>{waybill.order.orderNumber}</strong>
  );

  return (
    <div className="page-container">
      <nav aria-label="Breadcrumb" className={orderStyles.breadcrumb}>
        <ol>
          <li>
            <Link href="/waybills">Waybills</Link>
          </li>
          <li aria-current="page">{waybill.waybillNumber}</li>
        </ol>
      </nav>

      <header className={styles.detailHeader}>
        <div className={styles.detailTitle}>
          <h1>{waybill.waybillNumber}</h1>
          <WaybillStatusBadge status={waybill.status} />
          <p className={styles.detailMeta}>
            Issued {formatDate(waybill.waybillDate)} · Order {orderLink}
          </p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className="button button-secondary"
            disabled={copy.isPending}
            onClick={() => {
              start('PRINT');
            }}
          >
            <PrinterIcon size={22} />
            Print
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={copy.isPending}
            onClick={() => {
              start('DOWNLOAD');
            }}
          >
            <DownloadIcon size={22} />
            Download PDF
          </button>
          {committed && canCorrect ? (
            <Link
              href={`/waybills/${waybill.id}/actions?tab=correction`}
              className="button button-primary"
            >
              <PencilIcon size={22} />
              Correct waybill
            </Link>
          ) : null}
          <MoreMenu waybill={waybill} canAudit={canAudit} canReverse={canReverse && committed} />
        </div>
      </header>

      {created ? (
        <Notice
          message={{
            tone: 'success',
            text: `Waybill ${waybill.waybillNumber} committed. Print it to issue the original copy.`,
          }}
        />
      ) : null}
      {corrected ? (
        <Notice
          message={{
            tone: 'success',
            text: `Correction saved as ${revisionLabel(waybill.revision)}. Earlier revisions stay readable, marked superseded.`,
          }}
        />
      ) : null}
      {copy.isError && asking === null ? (
        <Notice
          message={{ tone: 'error', text: describeApiError(copy.error, 'The PDF was not created') }}
        />
      ) : null}
      {waybill.reversal ? (
        <p className={`${styles.reversedBanner}`} role="note">
          <UndoIcon size={24} />
          <span>
            <strong>Reversed</strong> {formatDateTime(waybill.reversal.reversedAt)} by{' '}
            {waybill.reversal.reversedBy.displayName}: {waybill.reversal.reason}. Its allocation is
            released; copies are marked “REVERSED - NOT VALID”.
          </span>
        </p>
      ) : null}

      <WaybillFacts waybill={waybill} />

      <div className={styles.detailLayout}>
        <section className={`panel ${styles.pdfPanel}`} aria-labelledby={ids.pdf}>
          <div className={styles.pdfHeader}>
            <h2 id={ids.pdf} className={styles.panelTitle}>
              <FileIcon size={26} />
              Waybill PDF
            </h2>
            {waybill.revisions.length > 1 ? (
              <>
                <label htmlFor={ids.revision} className="visually-hidden">
                  Revision shown
                </label>
                <select
                  id={ids.revision}
                  className={`form-control ${styles.revisionSelect}`}
                  value={revision}
                  onChange={(event) => {
                    setRevision(Number(event.target.value));
                  }}
                >
                  {waybill.revisions.map((row) => (
                    <option key={row.revision} value={row.revision}>
                      {revisionLabel(row.revision)}
                      {row.revision < waybill.revision ? ' (superseded)' : ''}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <span className={styles.revisionChip}>{revisionLabel(revision)}</span>
            )}
            <span className={styles.copyCount}>
              {copiesOf(waybill.outputs, revision)} cop
              {copiesOf(waybill.outputs, revision) === 1 ? 'y' : 'ies'} of this revision
            </span>
          </div>
          <div className={styles.paperFrame}>
            <WaybillDocument waybill={waybill} revision={revision} />
          </div>
          <p className={styles.mutedText}>
            <InfoIcon size={18} />
            This is the waybill as its PDF prints it. Viewing makes no copy; Print and Download PDF
            record a copy (a reprint needs a reason).
          </p>
        </section>

        <div className={styles.sideColumn}>
          <section className="panel" aria-labelledby={ids.effect}>
            <h2 id={ids.effect} className={styles.panelTitle}>
              <LayersIcon size={26} />
              Status effect
            </h2>
            <StatusEffectBox
              from={waybill.statusEffect.from}
              to={waybill.statusEffect.to}
              note={
                <>
                  <ContainerIcon size={20} /> Now: {remainingNote(waybill.order)}
                </>
              }
            />
            {waybill.reversal ? (
              <>
                <p className={styles.mutedText}>Reversal:</p>
                <StatusEffectBox
                  from={waybill.reversal.statusEffect.from}
                  to={waybill.reversal.statusEffect.to}
                />
              </>
            ) : null}
          </section>

          <section className="panel" aria-labelledby={ids.history}>
            <h2 id={ids.history} className={styles.panelTitle}>
              <ClockIcon size={26} />
              Audit history
            </h2>
            <WaybillHistory waybill={waybill} />
            {canAudit ? (
              <Link
                href={`/admin/audit?entityType=waybill&entityId=${waybill.id}`}
                className={styles.inlineLink}
              >
                <ExternalLinkIcon size={20} />
                View full history
              </Link>
            ) : null}
          </section>

          {committed ? (
            <section className="panel" aria-labelledby={ids.actions}>
              <h2 id={ids.actions} className={styles.panelTitle}>
                Controlled actions
              </h2>
              <ul className={styles.controlled}>
                {canCorrect ? (
                  <li>
                    <Link
                      href={`/waybills/${waybill.id}/actions?tab=correction`}
                      className="button button-secondary"
                    >
                      <PencilIcon size={20} />
                      Correct waybill
                    </Link>
                    <p>
                      <strong>Requires audit:</strong> a reason is required and a new revision is
                      created.
                    </p>
                  </li>
                ) : null}
                <li>
                  <Link
                    href={`/waybills/${waybill.id}/actions?tab=reprint`}
                    className="button button-secondary"
                  >
                    <PrinterIcon size={20} />
                    Reprint PDF
                  </Link>
                  <p>
                    <strong>Requires audit:</strong> the reason is recorded and the reprint is
                    logged in the history.
                  </p>
                </li>
                {canReverse ? (
                  <li>
                    <Link
                      href={`/waybills/${waybill.id}/actions?tab=reversal`}
                      className={`button ${styles.dangerButton}`}
                    >
                      <UndoIcon size={20} />
                      Reverse waybill
                    </Link>
                    <p>
                      <strong className={styles.dangerText}>
                        Requires audit (elevated permission):
                      </strong>{' '}
                      reverses the waybill and recalculates the related order status.
                    </p>
                  </li>
                ) : null}
              </ul>
            </section>
          ) : null}

          <p className={styles.infoBanner}>
            <InfoIcon size={22} />
            <strong>Changes never overwrite the original revision.</strong>
          </p>
        </div>
      </div>

      <ReprintReasonDialog
        purpose={asking}
        waybill={waybill}
        busy={copy.isPending}
        error={copy.error}
        onCancel={() => {
          setAsking(null);
          copy.reset();
        }}
        onConfirm={(reason) => {
          if (!asking) return;
          copy.mutate(
            { revision: waybill.revision, purpose: asking, reason },
            {
              onSuccess: () => {
                setAsking(null);
              },
            },
          );
        }}
      />
    </div>
  );
}

/** "More ▾": reprint, reverse and the audit trail. */
function MoreMenu({
  waybill,
  canAudit,
  canReverse,
}: {
  readonly waybill: WaybillDetail;
  readonly canAudit: boolean;
  readonly canReverse: boolean;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className={styles.moreMenu} ref={root}>
      <button
        type="button"
        className="button button-secondary"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          setOpen((current) => !current);
        }}
      >
        More
        <ChevronDownIcon size={18} />
      </button>
      {open ? (
        <ul id={menuId} className={styles.menu}>
          <li>
            <Link href={`/waybills/${waybill.id}/actions?tab=reprint`}>
              <PrinterIcon size={20} />
              Reprint PDF
            </Link>
          </li>
          {canReverse ? (
            <li>
              <Link
                href={`/waybills/${waybill.id}/actions?tab=reversal`}
                className={styles.dangerText}
              >
                <UndoIcon size={20} />
                Reverse waybill
              </Link>
            </li>
          ) : null}
          {canAudit ? (
            <li>
              <Link href={`/admin/audit?entityType=waybill&entityId=${waybill.id}`}>
                <ClockIcon size={20} />
                View audit history
              </Link>
            </li>
          ) : null}
          <li>
            <Link href={`/waybills?orderId=${waybill.order.id}`}>
              <LayersIcon size={20} />
              Waybills of this order
            </Link>
          </li>
        </ul>
      ) : null}
    </div>
  );
}
