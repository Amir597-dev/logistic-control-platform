'use client';

import {
  type CreateReportExportRequest,
  type DashboardAction,
  type DashboardActivity,
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  type OrderClassificationTotals,
  type ReportExport,
  ReportExportSchema,
  type ReportOptionKind,
  ReportOptionSchema,
} from '@lcs/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';

import {
  CheckCircleIcon,
  ClockIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  InfoIcon,
  LayersIcon,
  PrinterIcon,
  ShieldCheckIcon,
  TruckIcon,
  UndoIcon,
  UsersIcon,
  CoinsIcon,
} from '../../../components/icons';
import { clearErrorToasts, showToast } from '../../../components/toast/toast-store';
import {
  addDays,
  type DayRange,
  parseDayRange,
} from '../../../components/records/filters/date-range';
import { REPORT_TABS } from '../../../components/records/section-tab-model';
import { SectionTabs } from '../../../components/records/section-tabs';
import { useParamWriter } from '../../../components/records/url-state';
import { useSearchText } from '../../../components/records/use-search-text';
import { apiRequest, apiRequestFile, queryString } from '../../../lib/api/client';
import { ApiError } from '../../../lib/api/errors';
import { describeApiError } from '../../../lib/api/form-errors';
import { businessToday } from '../../../lib/format';
import { downloadBlob, printBlob, shareBlob } from '../../../lib/pdf-files';
import { PartyCombobox } from '../orders/party-combobox';
import {
  activityTime,
  EXPORT_STATUS_CLASS,
  EXPORTS_API,
  exportStatusLabel,
  monthToDate,
  REPORT_ROUTES,
  REPORTS_API,
  share,
  timeOfDay,
} from './report-display';
import styles from './reports.module.css';

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

/** A report read from the API with its filters; the previous result stays while the next loads. */
export function useReport<T>(
  path: string,
  params: Readonly<Record<string, string | number | undefined>>,
  schema: z.ZodType<T>,
  enabled = true,
) {
  return useQuery({
    queryKey: [path, params],
    queryFn: ({ signal }) => apiRequest(`${path}${queryString(params)}`, { schema, signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The messages of a failed report request in words (a too-large print, a missing record…). */
export function reportError(error: unknown, action: string): string {
  if (error instanceof ApiError && Object.keys(error.fields).length > 0) {
    return Object.values(error.fields).join(' ');
  }
  return describeApiError(error, action);
}

// ---------------------------------------------------------------------------
// Headers
// ---------------------------------------------------------------------------

/** Section header (templates): "Reports & Dashboards", the subtitle, actions and the tabs. */
export function ReportsHeader({
  title = 'Reports & Dashboards',
  subtitle = 'Reconcile operational and financial results from one dataset.',
  actions,
}: {
  readonly title?: string;
  readonly subtitle?: string;
  readonly actions?: ReactNode;
}) {
  return (
    <>
      <header className={styles.pageHeader}>
        <div className={styles.titleBlock}>
          <h1>{title}</h1>
          <p className={styles.subtitle}>{subtitle}</p>
        </div>
        {actions ? <div className={styles.headerActions}>{actions}</div> : null}
      </header>
      <SectionTabs label="Report pages" tabs={REPORT_TABS} />
    </>
  );
}

/** The title block of one report under the breadcrumb (icon, title, description, actions). */
export function ReportHead({
  icon,
  title,
  description,
  actions,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: string;
  readonly actions?: ReactNode;
}) {
  return (
    <div className={styles.reportHead}>
      <div className={styles.reportHeadTitle}>
        <span className={styles.reportIcon} aria-hidden="true">
          {icon}
        </span>
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </div>
      {actions ? <div className={styles.headerActions}>{actions}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cards, bars and notes
// ---------------------------------------------------------------------------

export function StatCard({
  icon,
  label,
  value,
  caption,
  tone,
  valueClass,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly value: ReactNode;
  readonly caption?: string;
  readonly tone?: 'success' | 'danger';
  readonly valueClass?: string;
}) {
  const toneClass =
    tone === 'success' ? styles.cardSuccess : tone === 'danger' ? styles.cardDanger : '';
  return (
    <section className={`panel ${styles.card} ${toneClass}`} aria-label={label}>
      <span className={styles.cardIcon} aria-hidden="true">
        {icon}
      </span>
      <div className={styles.cardBody}>
        <h3 className={styles.cardLabel}>{label}</h3>
        <p className={`${styles.cardValue} ${valueClass ?? ''}`}>{value}</p>
        {caption ? <p className={styles.cardCaption}>{caption}</p> : null}
      </div>
    </section>
  );
}

/** Orders per status as bars, in the status order of the state machine. */
export function StatusBars({ totals }: { readonly totals: OrderClassificationTotals }) {
  const largest = Math.max(1, ...ORDER_STATUSES.map((status) => totals.byStatus[status]));
  return (
    <ul className={styles.bars} aria-label="Orders by status">
      {ORDER_STATUSES.map((status) => (
        <li key={status} className={styles.barRow}>
          <span className={styles.barLabel}>
            <span
              className={`${styles.dot} ${styles[`color_${status}`] ?? ''}`}
              aria-hidden="true"
            />
            {ORDER_STATUS_LABELS[status]}
          </span>
          <span className={styles.track} aria-hidden="true">
            <span
              className={`${styles.fill} ${styles[`color_${status}`] ?? ''}`}
              style={{ width: `${String(share(totals.byStatus[status], largest))}%` }}
            />
          </span>
          <span className={styles.barValue}>{totals.byStatus[status]}</span>
        </li>
      ))}
    </ul>
  );
}

/** "77.4% Incomplete (96)" | "22.6% Completed (28)". */
export function SplitBar({
  totals,
  withPercent = true,
}: {
  readonly totals: OrderClassificationTotals;
  readonly withPercent?: boolean;
}) {
  const incompleteShare = share(totals.incomplete, totals.total);
  const incompletePercent =
    totals.total === 0 ? '0.0' : (100 - Number(totals.completionRate)).toFixed(1);
  return (
    <div
      className={styles.splitBar}
      role="img"
      aria-label={`${String(totals.incomplete)} incomplete and ${String(totals.completed)} completed orders`}
    >
      {totals.incomplete > 0 ? (
        <span className={styles.splitIncomplete} style={{ width: `${String(incompleteShare)}%` }}>
          {withPercent ? `${incompletePercent}% ` : ''}
          {withPercent
            ? `Incomplete (${String(totals.incomplete)})`
            : `${String(totals.incomplete)} incomplete`}
        </span>
      ) : null}
      <span className={styles.splitCompleted}>
        {withPercent
          ? `${totals.completionRate}% Completed (${String(totals.completed)})`
          : `${String(totals.completed)} completed`}
      </span>
    </div>
  );
}

export function ProgressBar({
  value,
  tone,
  label,
}: {
  readonly value: number;
  readonly tone?: 'success' | 'warning';
  readonly label: string;
}) {
  const toneClass =
    tone === 'success' ? styles.progressSuccess : tone === 'warning' ? styles.progressWarning : '';
  return (
    <div
      className={styles.progress}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
    >
      <div
        className={`${styles.progressFill} ${toneClass}`}
        style={{ width: `${String(value)}%` }}
      />
    </div>
  );
}

/** "Authorized to view and export." and the report's note, under every report (templates). */
export function ReportFooter({ children }: { readonly children: ReactNode }) {
  return (
    <div className={styles.footerNotes}>
      <p className={styles.authorized}>
        <ShieldCheckIcon size={22} />
        Authorized to view and export.
      </p>
      <p className={styles.infoStrip}>
        <InfoIcon size={22} />
        <span>{children}</span>
      </p>
    </div>
  );
}

export function Pairs({
  rows,
}: {
  readonly rows: readonly (readonly [string, ReactNode] | null | false)[];
}) {
  return (
    <dl className={styles.pairs}>
      {rows.map((row) =>
        row ? (
          <div key={row[0]}>
            <dt>{row[0]}</dt>
            <dd>{row[1]}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

/**
 * Searchable picker over the report options (customers, employees, agents,
 * orders…). Filters may be cleared back to "all" (`onClear`).
 */
export function OptionPicker({
  id,
  label,
  kind,
  value,
  selectedLabel,
  placeholder,
  onSelect,
  onClear,
  params,
  required,
}: {
  readonly id: string;
  readonly label: string;
  readonly kind: ReportOptionKind;
  readonly value: string;
  readonly selectedLabel: string;
  readonly placeholder: string;
  readonly onSelect: (option: { readonly id: string; readonly label: string }) => void;
  readonly onClear?: () => void;
  readonly params?: Readonly<Record<string, string>>;
  readonly required?: boolean;
}) {
  return (
    <div className={styles.filterField}>
      <PartyCombobox
        id={id}
        label={label}
        placeholder={placeholder}
        path={`${REPORTS_API}/options`}
        params={{ kind, ...params }}
        emptyText="No record matches"
        schema={ReportOptionSchema}
        toOption={(item) => ({
          id: item.id,
          label: `${item.label} · ${item.code}${item.archived ? ' (archived)' : ''}`,
        })}
        value={value}
        selectedLabel={selectedLabel}
        onSelect={onSelect}
        required={required}
      />
      {onClear && value !== '' ? (
        <button type="button" className={styles.clearLink} onClick={onClear}>
          Show all
        </button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Print and export
// ---------------------------------------------------------------------------

export async function fetchExportFile(job: Pick<ReportExport, 'id' | 'fileName' | 'number'>) {
  const file = await apiRequestFile(`${EXPORTS_API}/${job.id}/content`, { method: 'GET' });
  return { blob: file.blob, fileName: file.fileName ?? job.fileName ?? `${job.number}.pdf` };
}

export function exportKey(id: string) {
  return [EXPORTS_API, 'detail', id] as const;
}

/** One export job, polled while it is queued or running. */
export function useExportJob(id: string | null) {
  return useQuery({
    queryKey: exportKey(id ?? ''),
    queryFn: ({ signal }) =>
      apiRequest(`${EXPORTS_API}/${id ?? ''}`, { schema: ReportExportSchema, signal }),
    enabled: id !== null,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'QUEUED' || status === 'RUNNING' ? 1500 : false;
    },
  });
}

/**
 * Print renders the report at once for the browser's print dialog; Export
 * PDF queues a job (Generated reports), follows its progress and downloads
 * the file when it is ready.
 */
export function useReportOutput() {
  const queryClient = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(null);
  /** Jobs whose outcome was already handled. */
  const finished = useRef(new Set<string>());
  /** Jobs requested for the share sheet: they are not downloaded automatically. */
  const forSharing = useRef(new Set<string>());
  const job = useExportJob(jobId);

  const print = useMutation({
    mutationFn: async (request: CreateReportExportRequest) => {
      const file = await apiRequestFile(`${REPORTS_API}/print`, { method: 'POST', body: request });
      printBlob(file.blob);
    },
    onMutate: clearErrorToasts,
    onError: (error) => {
      showToast({ tone: 'error', text: reportError(error, 'The report could not be printed') });
    },
  });
  const exportPdf = useMutation({
    mutationFn: (input: {
      readonly request: CreateReportExportRequest;
      readonly intent: 'download' | 'share';
    }) =>
      apiRequest(EXPORTS_API, { method: 'POST', body: input.request, schema: ReportExportSchema }),
    onSuccess: (created, input) => {
      if (input.intent === 'share') forSharing.current.add(created.id);
      else forSharing.current.delete(created.id);
      queryClient.setQueryData(exportKey(created.id), created);
      void queryClient.invalidateQueries({ queryKey: [EXPORTS_API] });
      setJobId(created.id);
    },
    onMutate: clearErrorToasts,
    onError: (error) => {
      showToast({ tone: 'error', text: reportError(error, 'The export failed') });
    },
  });
  const download = useMutation({
    mutationFn: async (target: ReportExport) => {
      const file = await fetchExportFile(target);
      downloadBlob(file.blob, file.fileName);
    },
    onSuccess: (_result, target) => {
      showToast({ tone: 'success', text: `${target.number} was downloaded.` });
    },
    onError: (error) => {
      showToast({ tone: 'error', text: reportError(error, 'The download failed') });
    },
  });

  const current = job.data;
  useEffect(() => {
    if (current?.status !== 'READY' && current?.status !== 'FAILED') return;
    if (finished.current.has(current.id)) return;
    finished.current.add(current.id);
    if (current.status === 'FAILED') {
      showToast({
        tone: 'error',
        text: `${current.number}: ${current.failureMessage ?? 'The export failed.'}`,
      });
    } else if (forSharing.current.has(current.id)) {
      showToast({ tone: 'success', text: `${current.number} is ready: use Device share.` });
    } else {
      download.mutate(current);
    }
    void queryClient.invalidateQueries({ queryKey: [EXPORTS_API] });
  }, [current, download, queryClient]);

  return {
    print,
    exportPdf,
    download,
    job: current ?? null,
    /** The ready job was prepared for the share sheet (not downloaded). */
    preparedForSharing: current ? forSharing.current.has(current.id) : false,
  };
}

/** Print and Export PDF buttons of a report (disabled until its required filters are chosen). */
export function OutputButtons({
  output,
  request,
}: {
  readonly output: ReturnType<typeof useReportOutput>;
  readonly request: CreateReportExportRequest | null;
}) {
  const busy = output.job?.status === 'QUEUED' || output.job?.status === 'RUNNING';
  return (
    <>
      <button
        type="button"
        className="button button-secondary"
        disabled={request === null || output.print.isPending}
        onClick={() => {
          if (request) output.print.mutate(request);
        }}
      >
        <PrinterIcon size={22} />
        {output.print.isPending ? 'Preparing…' : 'Print'}
      </button>
      <button
        type="button"
        className="button button-primary"
        disabled={request === null || output.exportPdf.isPending || busy}
        onClick={() => {
          if (request) output.exportPdf.mutate({ request, intent: 'download' });
        }}
      >
        <DownloadIcon size={22} />
        Export PDF
      </button>
    </>
  );
}

/** Progress of the last export of this page. */
export function OutputStatus({ output }: { readonly output: ReturnType<typeof useReportOutput> }) {
  const { job } = output;
  return (
    <>
      {job ? (
        <div className={styles.exportStatus} role="status" aria-live="polite">
          <FileIcon size={22} />
          <strong>{job.number}</strong>
          <span className={`status ${EXPORT_STATUS_CLASS[job.status]}`}>
            {exportStatusLabel(job.status, job.progress)}
          </span>
          {job.status === 'QUEUED' || job.status === 'RUNNING' ? (
            <ProgressBar value={job.progress} label={`${job.number} progress`} />
          ) : null}
          <span className={styles.muted}>
            {job.reused
              ? 'The same export was already in progress; no new job was created.'
              : job.status === 'READY'
                ? output.preparedForSharing
                  ? 'Ready to share: use Device share.'
                  : 'Downloaded. The PDF stays available in Generated reports.'
                : job.status === 'FAILED'
                  ? (job.failureMessage ?? 'The export failed.')
                  : 'Generating in the background; you can leave this page.'}
          </span>
          {job.status === 'READY' ? (
            <button
              type="button"
              className={`button button-secondary ${styles.smallButton}`}
              onClick={() => {
                output.download.mutate(job);
              }}
            >
              <DownloadIcon size={18} />
              Download again
            </button>
          ) : null}
          <Link
            href={`${REPORT_ROUTES.generated}?selected=${job.id}`}
            className={styles.sectionLink}
          >
            <ExternalLinkIcon size={18} />
            Generated reports
          </Link>
        </div>
      ) : null}
    </>
  );
}

/** Opens the device share sheet with a ready export (proposal: device share only). */
export async function shareExport(job: ReportExport): Promise<boolean> {
  const file = await fetchExportFile(job);
  return shareBlob(file.blob, file.fileName, job.title);
}

// ---------------------------------------------------------------------------
// Dashboard pieces
// ---------------------------------------------------------------------------

export function ActionCenter({
  title,
  actions,
  noun,
  children,
}: {
  readonly title: string;
  readonly actions: readonly DashboardAction[];
  /** Singular and plural: ["item needs review", "items need review"]. */
  readonly noun: readonly [string, string];
  readonly children?: ReactNode;
}) {
  const open = actions.filter((action) => action.count > 0).reduce((sum, a) => sum + a.count, 0);
  return (
    <section className={`panel ${styles.section}`} aria-label={title}>
      <h2 className={styles.sectionTitle}>
        <InfoIcon size={26} />
        {title}
      </h2>
      <p className={styles.actionHeadline}>
        {open === 0
          ? 'Nothing needs attention'
          : `${String(open)} ${open === 1 ? noun[0] : noun[1]}`}
      </p>
      <ul className={styles.actionCenter}>
        {actions.map((action) => (
          <li key={action.key} className={styles.actionItem}>
            <span
              className={`${styles.dot} ${styles[`severity_${action.severity}`] ?? ''}`}
              aria-hidden="true"
            />
            <span>
              <span className={styles.actionTitle}>{action.title}</span>
              <br />
              <span className={styles.actionText}>{action.description}</span>
            </span>
            {action.href && action.count > 0 ? (
              <Link href={action.href} className={`button button-secondary ${styles.smallButton}`}>
                <ExternalLinkIcon size={18} />
                Review
              </Link>
            ) : (
              <span />
            )}
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}

const AREA_ICONS: Readonly<Record<string, ReactNode>> = {
  Orders: <LayersIcon size={24} />,
  Operations: <FileIcon size={24} />,
  Waybills: <TruckIcon size={24} />,
  Finance: <CoinsIcon size={24} />,
  Reports: <FileIcon size={24} />,
  Admin: <UsersIcon size={24} />,
};

export function ActivityStrip({
  title,
  items,
}: {
  readonly title: string;
  readonly items: readonly DashboardActivity[];
}) {
  const today = businessToday();
  return (
    <section className={`panel ${styles.section}`} aria-label={title}>
      <h2 className={styles.sectionTitle}>
        <ClockIcon size={26} />
        {title}
      </h2>
      {items.length === 0 ? (
        <p className={styles.empty}>No recent activity.</p>
      ) : (
        <ul className={styles.activity}>
          {items.map((item) => (
            <li key={item.id}>
              <span className={styles.activityIcon} aria-hidden="true">
                {AREA_ICONS[item.area] ?? <CheckCircleIcon size={24} />}
              </span>
              <span>
                <span className={styles.activityTitle}>
                  {item.href ? <Link href={item.href}>{item.title}</Link> : item.title}
                </span>
                <br />
                <span className={styles.activityMeta}>
                  {activityTime(item.occurredAt, today)} · {item.area}
                  {item.actor ? ` · ${item.actor}` : ''}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Period
// ---------------------------------------------------------------------------

/**
 * The report period in the address (`from`, `to`: first and last day). Without
 * them the default applies: the current month to date for financial reports,
 * all dates for the order dashboard (ADR 0010), today for the admin dashboard. Clearing the range to all
 * dates is remembered as `range=all`.
 */
export function usePeriod(defaultPeriod: 'month' | 'today' | 'all') {
  const params = useSearchParams();
  const write = useParamWriter();
  const explicit = parseDayRange(params.get('from'), params.get('to'));
  const all = params.get('range') === 'all';
  const today = businessToday();
  const range: DayRange | null =
    explicit ??
    (all || defaultPeriod === 'all'
      ? null
      : defaultPeriod === 'today'
        ? { from: today, to: today }
        : monthToDate(today));
  return {
    range,
    /** The API's form: inclusive `from`, exclusive `to`. */
    api: { from: range?.from, to: range ? addDays(range.to, 1) : undefined },
    set: (next: DayRange | null) => {
      write(
        next
          ? { from: next.from, to: next.to, range: null, page: null }
          : { from: null, to: null, range: defaultPeriod === 'all' ? null : 'all', page: null },
      );
    },
  };
}

// ---------------------------------------------------------------------------
// Filter controls (applied at once and kept in the address)
// ---------------------------------------------------------------------------

/** A filter value in the address; empty means "all". Changing it returns to page 1. */
export function useParamValue(name: string): [string, (value: string | null) => void] {
  const params = useSearchParams();
  const write = useParamWriter();
  return [
    params.get(name) ?? '',
    (value) => {
      write({ [name]: value === '' ? null : value, page: null });
    },
  ];
}

/**
 * A picked record kept in the address with its label (shown in the box;
 * only the id is sent to the API).
 */
export function usePickedParam(name: string) {
  const params = useSearchParams();
  const write = useParamWriter();
  const id = params.get(name) ?? '';
  const label = params.get(`${name}Label`) ?? '';
  return {
    id,
    label,
    set: (option: { readonly id: string; readonly label: string } | null) => {
      write({
        [name]: option?.id ?? null,
        [`${name}Label`]: option?.label ?? null,
        page: null,
        selected: null,
      });
    },
  };
}

/** Labelled native select for a filter bar. */
export function FilterSelect({
  id,
  label,
  value,
  onChange,
  options,
  anyLabel,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly anyLabel: string;
}) {
  return (
    <div className={styles.filterField}>
      <label className="form-label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className={styles.select}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        <option value="">{anyLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

const SEARCH_DELAY_MS = 350;

/** Search box applied after a short pause in typing. */
export function SearchField({
  id,
  label,
  placeholder,
  value,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const [text, setText] = useSearchText(value, onChange, SEARCH_DELAY_MS);
  return (
    <div className={styles.filterField}>
      <label className="form-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="search"
        className={styles.select}
        placeholder={placeholder}
        maxLength={100}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
    </div>
  );
}

/** Drops empty values, so export parameters stay canonical. */
export function compact<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined && item !== '' && item !== null),
  ) as Partial<T>;
}

// ---------------------------------------------------------------------------
// Dashboard header
// ---------------------------------------------------------------------------

/** Role dashboard header (templates): title, subtitle, "Updated", Refresh and the main action. */
export function DashboardHeader({
  title,
  subtitle,
  generatedAt,
  refreshing,
  onRefresh,
  action,
  switcher,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly generatedAt: string | undefined;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly action?: ReactNode;
  readonly switcher?: ReactNode;
}) {
  return (
    <>
      <header className={styles.pageHeader}>
        <div className={styles.titleBlock}>
          <h1>{title}</h1>
          <p className={styles.subtitle}>{subtitle}</p>
        </div>
        <div className={styles.headerActions}>
          {generatedAt ? (
            <span className={styles.updated}>Updated {timeOfDay(generatedAt)}</span>
          ) : null}
          <button
            type="button"
            className="button button-secondary"
            onClick={onRefresh}
            disabled={refreshing}
          >
            <UndoIcon size={20} />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          {action}
        </div>
      </header>
      {switcher}
    </>
  );
}
