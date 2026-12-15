'use client';

import {
  DEFAULT_MAX_UPLOAD_BYTES,
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  DOCUMENT_UPLOAD_FIELDS,
  type DocumentCategory,
  type OperationDetail,
  OperationDetailSchema,
  type OperationDocument,
  type OperationFormDefaults,
  OperationFormDefaultsSchema,
  type OperationOrder,
  OperationOrderSchema,
  ORDER_STATUS_LABELS,
  REQUIRED_DOCUMENT_CATEGORY,
} from '@lcs/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useId, useRef, useState } from 'react';

import {
  AlertCircleIcon,
  ArrowRightIcon,
  BuildingIcon,
  CalendarIcon,
  CheckCircleSolidIcon,
  ClockIcon,
  ContainerIcon,
  FileIcon,
  InfoIcon,
  UploadIcon,
} from '../../../components/icons';
import { OrderStatusBadge } from '../../../components/status-badge';
import { apiRequest } from '../../../lib/api/client';
import { describeApiError } from '../../../lib/api/form-errors';
import { ApiError } from '../../../lib/api/errors';
import { formatDateTime } from '../../../lib/format';
import { useHasPermission } from '../../../lib/session/session-provider';
import { PartyCombobox } from '../orders/party-combobox';
import {
  documentContentUrl,
  formatDjf,
  formatFileSize,
  formatUsdCents,
  OPERATIONS_PATH,
  orderCargoText,
  rateText,
} from './operation-display';
import styles from './operations.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

export function operationQueryKey(id: string) {
  return [OPERATIONS_PATH, 'detail', id] as const;
}

export function useOperation(id: string | null) {
  return useQuery({
    queryKey: operationQueryKey(id ?? ''),
    queryFn: ({ signal }) =>
      apiRequest(`${OPERATIONS_PATH}/${id ?? ''}`, { schema: OperationDetailSchema, signal }),
    enabled: id !== null,
  });
}

/** The order as the operation screens show it (works with `operations.view` alone). */
export function useOperationOrder(orderId: string | null) {
  return useQuery({
    queryKey: [OPERATIONS_PATH, 'order', orderId ?? ''],
    queryFn: ({ signal }) =>
      apiRequest(`${OPERATIONS_PATH}/order-options/${orderId ?? ''}`, {
        schema: OperationOrderSchema,
        signal,
      }),
    enabled: orderId !== null,
  });
}

/** Default "Paid by" and the upload limit; only for users who may post or correct. */
export function useFormDefaults(enabled: boolean) {
  return useQuery({
    queryKey: [OPERATIONS_PATH, 'form-defaults'],
    queryFn: ({ signal }) =>
      apiRequest(`${OPERATIONS_PATH}/form-defaults`, {
        schema: OperationFormDefaultsSchema,
        signal,
      }),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function maxUploadBytes(defaults: OperationFormDefaults | undefined): number {
  return defaults?.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
}

/** Early feedback before upload; the API checks the size and the PDF signature again. */
export function checkPdfFile(file: File, limit: number): string | null {
  if (file.size === 0) return 'The file is empty';
  if (file.size > limit) return `The file is larger than ${formatFileSize(limit)}`;
  const pdfType = file.type === 'application/pdf' || file.type === 'application/x-pdf';
  if (!pdfType && !file.name.toLowerCase().endsWith('.pdf')) return 'Choose a PDF file';
  return null;
}

/** "Order: BL-… · company · cargo · status" bar at the top of the operation screens. */
export function OrderBar({
  order,
  orderHref,
  action,
}: {
  readonly order: OperationOrder;
  /** Link to the order detail when the user may open orders. */
  readonly orderHref?: string | undefined;
  readonly action?: React.ReactNode;
}) {
  return (
    <section className={styles.orderBar} aria-label={`Order ${order.orderNumber}`}>
      <p className={styles.orderBarNumber}>
        <ContainerIcon size={24} />
        {orderHref ? <Link href={orderHref}>{order.orderNumber}</Link> : order.orderNumber}
      </p>
      <p className={styles.orderBarItem}>
        <BuildingIcon size={22} />
        {order.customer.companyName}
      </p>
      <p className={styles.orderBarItem}>
        <FileIcon size={22} />
        {orderCargoText(order)}
      </p>
      <OrderStatusBadge status={order.status} />
      {action ? <div className={styles.orderBarAction}>{action}</div> : null}
    </section>
  );
}

/** Order combo box: open orders for new operations, all orders for the list. */
export function OrderPicker({
  id,
  label,
  scope,
  value,
  selectedLabel,
  onSelect,
  error,
  hint,
  required,
}: {
  readonly id: string;
  readonly label: string;
  readonly scope: 'open' | 'all';
  readonly value: string;
  readonly selectedLabel: string;
  readonly onSelect: (order: OperationOrder) => void;
  readonly error?: string | undefined;
  readonly hint?: string | undefined;
  readonly required?: boolean;
}) {
  const found = useRef(new Map<string, OperationOrder>());
  return (
    <PartyCombobox
      id={id}
      label={label}
      required={required}
      placeholder="Search B/L number or customer"
      path={`${OPERATIONS_PATH}/order-options`}
      params={{ scope }}
      emptyText={scope === 'open' ? 'No open order matches' : 'No order matches'}
      schema={OperationOrderSchema}
      toOption={(order) => {
        found.current.set(order.id, order);
        return {
          id: order.id,
          label: `${order.orderNumber} · ${order.customer.companyName} · ${ORDER_STATUS_LABELS[order.status]}`,
        };
      }}
      value={value}
      selectedLabel={selectedLabel}
      error={error}
      hint={hint}
      onSelect={(option) => {
        const order = found.current.get(option.id);
        if (order) onSelect(order);
      }}
    />
  );
}

export function orderOptionLabel(order: OperationOrder): string {
  return `${order.orderNumber} · ${order.customer.companyName} · ${ORDER_STATUS_LABELS[order.status]}`;
}

export function RequirementTag({ category }: { readonly category: DocumentCategory }) {
  return category === REQUIRED_DOCUMENT_CATEGORY ? (
    <span className={`${styles.tag} ${styles.tagRequired}`}>Required</span>
  ) : (
    <span className={`${styles.tag} ${styles.tagOptional}`}>Optional</span>
  );
}

/** "Validated" means the size, type, PDF signature and checksum checks passed (ADR 0007). */
export function DocumentState({ document }: { readonly document: OperationDocument | undefined }) {
  return document ? (
    <span className={styles.docValidated}>
      <CheckCircleSolidIcon size={20} />
      Validated
    </span>
  ) : (
    <span className={styles.docMissing}>
      <ClockIcon size={20} />
      Not uploaded
    </span>
  );
}

/** The document package of a posted operation, with downloads and uploads of missing documents. */
export function DocumentsTable({
  operation,
  headingId,
  title = 'Documents',
}: {
  readonly operation: OperationDetail;
  readonly headingId: string;
  readonly title?: string;
}) {
  const canUpload = useHasPermission('operations.manage');
  const queryClient = useQueryClient();
  const defaults = useFormDefaults(canUpload);
  const inputRef = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState<DocumentCategory | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const byCategory = new Map(operation.documents.map((document) => [document.category, document]));

  const upload = useMutation({
    mutationFn: async ({ category, file }: { category: DocumentCategory; file: File }) => {
      const body = new FormData();
      body.append(DOCUMENT_UPLOAD_FIELDS[category], file, file.name);
      return apiRequest(`${OPERATIONS_PATH}/${operation.id}/documents`, {
        method: 'POST',
        body,
        schema: OperationDetailSchema,
      });
    },
    onSuccess: async (updated, { category }) => {
      queryClient.setQueryData(operationQueryKey(updated.id), updated);
      await queryClient.invalidateQueries({ queryKey: [OPERATIONS_PATH, 'list'] });
      setMessage({ tone: 'success', text: `${DOCUMENT_CATEGORY_LABELS[category]} uploaded.` });
    },
    onError: (error, { category }) => {
      const fieldMessage =
        error instanceof ApiError ? error.fields[DOCUMENT_UPLOAD_FIELDS[category]] : undefined;
      setMessage({
        tone: 'error',
        text: fieldMessage
          ? `${DOCUMENT_CATEGORY_LABELS[category]}: ${fieldMessage}`
          : describeApiError(error, 'The document was not uploaded'),
      });
    },
  });

  const choose = (category: DocumentCategory) => {
    setTarget(category);
    setMessage(null);
    inputRef.current?.click();
  };

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.panelTitle}>
        {title} ({operation.documentPackage.uploaded}/{operation.documentPackage.total})
      </h2>
      <ScrollArea className={styles.tableScroll}>
        <table className={`data-table ${styles.docTable}`}>
          <caption className="visually-hidden">
            Documents of operation {operation.fileNumber}
          </caption>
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
              const document = byCategory.get(category);
              const busy = upload.isPending && target === category;
              return (
                <tr key={category}>
                  <th scope="row" className={styles.docName}>
                    <span className={styles.docNameStack}>
                      <span>
                        <FileIcon size={20} />
                        {DOCUMENT_CATEGORY_LABELS[category]}
                      </span>
                      <RequirementTag category={category} />
                    </span>
                  </th>
                  <td className={styles.docFile}>
                    {document ? (
                      <a
                        className={styles.fileName}
                        href={documentContentUrl(operation.id, document.id, 'inline')}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Open ${document.fileName} (${formatFileSize(document.sizeBytes)})`}
                      >
                        {document.fileName}
                      </a>
                    ) : (
                      <span aria-label="No file">—</span>
                    )}
                  </td>
                  <td>
                    <DocumentState document={document} />
                  </td>
                  <td>
                    {document ? (
                      <a
                        className={`button button-secondary ${styles.smallButton}`}
                        href={documentContentUrl(operation.id, document.id)}
                        download={document.fileName}
                      >
                        Download
                      </a>
                    ) : canUpload ? (
                      <button
                        type="button"
                        className={`button button-secondary ${styles.smallButton}`}
                        disabled={upload.isPending}
                        aria-busy={busy}
                        onClick={() => {
                          choose(category);
                        }}
                      >
                        <UploadIcon size={18} />
                        {busy ? 'Uploading…' : 'Upload'}
                      </button>
                    ) : (
                      <span aria-label="No action">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollArea>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file || !target) return;
          const problem = checkPdfFile(file, maxUploadBytes(defaults.data));
          if (problem) {
            setMessage({ tone: 'error', text: `${DOCUMENT_CATEGORY_LABELS[target]}: ${problem}` });
            return;
          }
          upload.mutate({ category: target, file });
        }}
      />
      {message ? (
        <p
          className={message.tone === 'error' ? styles.inlineError : styles.inlineSuccess}
          role={message.tone === 'error' ? 'alert' : 'status'}
        >
          {message.tone === 'error' ? (
            <AlertCircleIcon size={18} />
          ) : (
            <CheckCircleSolidIcon size={18} />
          )}
          {message.text}
        </p>
      ) : null}
      <p className={styles.mutedText}>
        <InfoIcon size={18} />
        PDF only, at most {formatFileSize(maxUploadBytes(defaults.data))} per file. Replacing an
        uploaded document is done through a correction.
      </p>
    </section>
  );
}

/** "Order status changed: Processing → Goods in Freezone" box (spec OPS 07). */
export function StatusEffectBox({ operation }: { readonly operation: OperationDetail }) {
  const effect = operation.statusEffect;
  if (!effect) {
    return (
      <div className={styles.effectBox}>
        <InfoIcon size={22} />
        <p>Posting this operation did not change the order status.</p>
      </div>
    );
  }
  return (
    <>
      <div className={styles.effectBox}>
        <InfoIcon size={22} />
        <div>
          <p className={styles.effectTitle}>Order status changed:</p>
          <p className={styles.effectStatuses}>
            <OrderStatusBadge status={effect.from} />
            <ArrowRightIcon size={20} />
            <span className="visually-hidden">to</span>
            <OrderStatusBadge status={effect.to} />
          </p>
          <p className={styles.effectTime}>
            <CalendarIcon size={18} />
            {formatDateTime(effect.changedAt)}
          </p>
        </div>
      </div>
      <p className={styles.mutedText}>
        Triggered by posted{' '}
        {operation.expenseType.systemKey === 'NO9_APPROVED' ? 'No9 Approved ' : ''}
        operation.
      </p>
    </>
  );
}

interface TimelineEntry {
  readonly at: string;
  readonly title: string;
  readonly detail: string;
}

/**
 * The operation's history from its own records: creation and File Number,
 * documents, posting, status change, corrections. The full audit trail is
 * on Admin › Audit for users who may search it.
 */
export function operationTimeline(operation: OperationDetail): readonly TimelineEntry[] {
  const first = operation.versions[0];
  const entries: TimelineEntry[] = [
    {
      at: operation.createdAt,
      title: 'Operation created',
      detail: `Immutable File Number ${operation.fileNumber} generated by ${operation.createdBy.displayName}.`,
    },
  ];
  const allDocuments = [...operation.documents, ...operation.documentHistory].sort((a, b) =>
    a.uploadedAt.localeCompare(b.uploadedAt),
  );
  for (const document of allDocuments) {
    const inCorrection =
      document.operationVersion > 1 &&
      operation.versions.some(
        (version) =>
          version.version === document.operationVersion &&
          version.createdAt === document.uploadedAt,
      );
    if (inCorrection) continue;
    entries.push({
      at: document.uploadedAt,
      title: `${DOCUMENT_CATEGORY_LABELS[document.category]} validated`,
      detail: `${document.fileName}, ${formatFileSize(document.sizeBytes)}; checksum recorded by ${document.uploadedBy.displayName}.`,
    });
  }
  if (first) {
    entries.push({
      at: first.createdAt,
      title: 'Operation posted',
      detail: `${formatDjf(first.amountDjf)} at the saved ${rateText(first.unitsPerUsd)} rate equals ${formatUsdCents(first.amountUsd)}.`,
    });
  }
  if (operation.statusEffect) {
    entries.push({
      at: operation.statusEffect.changedAt,
      title: 'Order status changed',
      detail: `${ORDER_STATUS_LABELS[operation.statusEffect.from]} to ${ORDER_STATUS_LABELS[operation.statusEffect.to]}.`,
    });
  }
  for (const version of operation.versions.slice(1)) {
    const previous = operation.versions.find(
      (candidate) => candidate.version === version.version - 1,
    );
    const replaced = allDocuments
      .filter((document) => document.operationVersion === version.version)
      .map((document) => DOCUMENT_CATEGORY_LABELS[document.category]);
    const amount =
      previous && previous.amountDjf !== version.amountDjf
        ? ` ${formatDjf(previous.amountDjf)} → ${formatDjf(version.amountDjf)} (${formatUsdCents(version.amountUsd)}).`
        : '';
    entries.push({
      at: version.createdAt,
      title: `Correction v${String(version.version)}`,
      detail: `${version.createdBy.displayName}: ${version.reason ?? ''}.${amount}${replaced.length > 0 ? ` Replaced: ${replaced.join(', ')}.` : ''}`,
    });
  }
  // Stable: entries at the same instant keep the order above.
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.at.localeCompare(b.entry.at) || a.index - b.index)
    .map(({ entry }) => entry);
}

export function OperationTimeline({ operation }: { readonly operation: OperationDetail }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.panelTitle}>
        History
      </h2>
      <ol className={styles.history}>
        {operationTimeline(operation).map((entry) => (
          <li key={`${entry.at}-${entry.title}`}>
            <span className={styles.historyTime}>{formatDateTime(entry.at)}</span>
            <span className={styles.historyBody}>
              <strong>{entry.title}</strong>
              <span>{entry.detail}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
