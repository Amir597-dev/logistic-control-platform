'use client';

import {
  permittedReportTypes,
  REPORT_EXPORT_STATUS_LABELS,
  REPORT_EXPORT_STATUSES,
  REPORT_TYPE_LABELS,
  type ReportExport,
  ReportExportOverviewSchema,
  ReportExportSchema,
} from '@lcs/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useId } from 'react';

import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
  CloseIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  InfoIcon,
  LayersIcon,
  UndoIcon,
} from '../../../../components/icons';
import { clearErrorToasts, showToast } from '../../../../components/toast/toast-store';
import { DateRangeButton } from '../../../../components/records/filters/date-range-button';
import { Notice } from '../../../../components/records/notice';
import { MobileList } from '../../../../components/records/mobile-list';
import { Pagination } from '../../../../components/records/pagination';
import { useParamWriter } from '../../../../components/records/url-state';
import { useDetailReveal } from '../../../../components/records/use-detail-reveal';
import { useIsMobile } from '../../../../components/records/use-is-mobile';
import { useListState } from '../../../../components/records/use-list-state';
import { useRecordList } from '../../../../components/records/use-record-list';
import { apiRequest, queryString } from '../../../../lib/api/client';
import { formatDateTime } from '../../../../lib/format';
import { downloadBlob } from '../../../../lib/pdf-files';
import { useSession } from '../../../../lib/session/session-provider';
import orderStyles from '../../orders/orders.module.css';
import {
  EXPORT_STATUS_CLASS,
  EXPORTS_API,
  exportStatusLabel,
  reportRoute,
} from '../report-display';
import {
  exportKey,
  fetchExportFile,
  FilterSelect,
  Pairs,
  ProgressBar,
  ReportFooter,
  ReportsHeader,
  reportError,
  SearchField,
  StatCard,
  useExportJob,
  useParamValue,
  usePeriod,
} from '../report-parts';
import { NewExportMenu } from '../report-catalogue';
import styles from '../reports.module.css';
import { ScrollArea } from '../../../../components/records/scroll-area';

const SORT_FIELDS = ['requestedAt'] as const;

/**
 * Reports › Generated reports (approved "Export center" templates; spec REP
 * 04, REP 05): every export of the reports the user may open, with status
 * and progress, download of ready PDFs (the permission is checked again by
 * the API) and retry of a failed export by its requester.
 */
export function GeneratedReportsScreen() {
  const params = useSearchParams();
  const write = useParamWriter();
  const session = useSession();
  const queryClient = useQueryClient();
  const ids = { type: useId(), status: useId(), creator: useId(), search: useId() };
  const list = useListState({ sort: 'requestedAt', order: 'desc', sortFields: SORT_FIELDS });
  const period = usePeriod('month');
  const [reportType, setReportType] = useParamValue('reportType');
  const [status, setStatus] = useParamValue('status');
  const [creatorParam, setCreator] = useParamValue('createdBy');
  const createdBy = creatorParam === 'all' ? 'all' : 'me';
  const selectedId = params.get('selected');
  const detail = useDetailReveal(selectedId);
  const mobile = useIsMobile();
  const select = (id: string) => {
    detail.reveal(id);
    write({ selected: id });
  };
  const permitted = permittedReportTypes(session.permissions);

  const filters = {
    search: list.state.search || undefined,
    reportType: reportType || undefined,
    status: status || undefined,
    createdBy,
    ...period.api,
  };
  const exports = useRecordList<ReportExport>({
    path: EXPORTS_API,
    schema: ReportExportSchema,
    params: filters,
    page: list.state.page,
    pageSize: list.state.pageSize,
    loadMore: mobile,
  });
  const anyRunning = exports.items.some(
    (item) => item.status === 'QUEUED' || item.status === 'RUNNING',
  );
  const overview = useQuery({
    queryKey: [EXPORTS_API, 'overview', filters],
    queryFn: ({ signal }) =>
      apiRequest(`${EXPORTS_API}/overview${queryString(filters)}`, {
        schema: ReportExportOverviewSchema,
        signal,
      }),
  });
  // While a job is queued or running, the list, cards and details follow it.
  useEffect(() => {
    if (!anyRunning) return undefined;
    const timer = setInterval(() => {
      void queryClient.invalidateQueries({ queryKey: [EXPORTS_API] });
    }, 2000);
    return () => {
      clearInterval(timer);
    };
  }, [anyRunning, queryClient]);

  const download = useMutation({
    mutationFn: async (item: ReportExport) => {
      const file = await fetchExportFile(item);
      downloadBlob(file.blob, file.fileName);
    },
    onMutate: clearErrorToasts,
    onSuccess: (_result, item) => {
      showToast({ tone: 'success', text: `${item.number} was downloaded.` });
    },
    onError: (error) => {
      showToast({ tone: 'error', text: reportError(error, 'The download failed') });
    },
  });
  const retry = useMutation({
    mutationFn: (item: ReportExport) =>
      apiRequest(`${EXPORTS_API}/${item.id}/retry`, { method: 'POST', schema: ReportExportSchema }),
    onSuccess: (updated) => {
      queryClient.setQueryData(exportKey(updated.id), updated);
      void queryClient.invalidateQueries({ queryKey: [EXPORTS_API] });
      showToast({ tone: 'success', text: `${updated.number} was started again.` });
    },
    onMutate: clearErrorToasts,
    onError: (error) => {
      showToast({ tone: 'error', text: reportError(error, 'The export could not be retried') });
    },
  });

  return (
    <div className="page-container">
      <ReportsHeader
        title="Generated reports"
        subtitle="Track long-running PDF exports and download authorized results"
        actions={<NewExportMenu />}
      />

      <section className={`panel ${styles.filterBar} ${styles.spaced}`} aria-label="Export filters">
        <SearchField
          id={ids.search}
          label="Search"
          placeholder="Search report"
          value={list.state.search}
          onChange={list.setSearch}
        />
        <FilterSelect
          id={ids.type}
          label="Report type"
          value={reportType}
          onChange={setReportType}
          anyLabel="All"
          options={permitted.map((type) => ({ value: type, label: REPORT_TYPE_LABELS[type] }))}
        />
        <FilterSelect
          id={ids.status}
          label="Status"
          value={status}
          onChange={setStatus}
          anyLabel="All"
          options={REPORT_EXPORT_STATUSES.map((value) => ({
            value,
            label: REPORT_EXPORT_STATUS_LABELS[value],
          }))}
        />
        <div className={styles.filterField}>
          <span className="form-label">Requested</span>
          <DateRangeButton value={period.range} onChange={period.set} subject="Requested date" />
        </div>
        <div className={styles.filterField}>
          <label className="form-label" htmlFor={ids.creator}>
            Created by
          </label>
          <select
            id={ids.creator}
            className={styles.select}
            value={createdBy}
            onChange={(event) => {
              setCreator(event.target.value === 'all' ? 'all' : null);
            }}
          >
            <option value="me">Me</option>
            <option value="all">Anyone</option>
          </select>
        </div>
      </section>

      <Notice
        message={
          exports.error
            ? { tone: 'error', text: reportError(exports.error, 'The exports could not be loaded') }
            : null
        }
      />

      <div className={styles.cards}>
        <StatCard
          icon={<CheckCircleIcon size={28} />}
          label="Ready"
          value={overview.data?.ready ?? '—'}
          tone="success"
        />
        <StatCard
          icon={<ClockIcon size={28} />}
          label="Generating"
          value={overview.data?.generating ?? '—'}
        />
        <StatCard
          icon={<AlertTriangleIcon size={28} />}
          label="Failed"
          value={overview.data?.failed ?? '—'}
          tone={overview.data && overview.data.failed > 0 ? 'danger' : undefined}
        />
        <StatCard
          icon={<LayersIcon size={28} />}
          label="Exports this period"
          value={overview.data?.inPeriod ?? '—'}
        />
      </div>

      <div className={styles.split}>
        {mobile ? (
          <MobileList
            caption="Report exports"
            records={exports}
            noun="exports"
            idPrefix={ids.search}
            emptyText="No exports match these filters."
            selectedId={selectedId}
            onSelect={(item) => {
              select(item.id);
            }}
            title={(item) => item.number}
            card={(item) => ({
              leading: <FileIcon size={26} />,
              badge: (
                <span className={`status ${EXPORT_STATUS_CLASS[item.status]}`}>
                  {exportStatusLabel(item.status, item.progress)}
                </span>
              ),
              lines: [
                { label: 'Report', value: REPORT_TYPE_LABELS[item.reportType] },
                { label: 'Filters', value: item.filterSummary },
                {
                  label: 'Requested',
                  icon: <ClockIcon size={18} />,
                  value: formatDateTime(item.requestedAt),
                },
                {
                  label: 'Action',
                  value: (
                    <>
                      {item.status === 'RUNNING' || item.status === 'QUEUED' ? (
                        <div className={styles.inlineProgress}>
                          <ProgressBar value={item.progress} label={`${item.number} progress`} />
                        </div>
                      ) : null}
                      <RowAction
                        item={item}
                        mine={item.requestedBy.id === session.user.id}
                        onDownload={() => {
                          download.mutate(item);
                        }}
                        onRetry={() => {
                          retry.mutate(item);
                        }}
                      />
                    </>
                  ),
                },
              ],
            })}
          />
        ) : (
          <section className={`panel ${orderStyles.tableCard}`} aria-label="Report exports">
            <ScrollArea className={styles.tableScroll}>
              <table className="data-table" aria-busy={exports.fetching}>
                <thead>
                  <tr>
                    <th scope="col">Job / Report</th>
                    <th scope="col">Filters</th>
                    <th scope="col" className={styles.desktopOnly}>
                      Created by
                    </th>
                    <th scope="col">Requested</th>
                    <th scope="col">Status / Progress</th>
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {exports.items.length === 0 ? (
                    <tr>
                      <td colSpan={6} className={orderStyles.emptyCell}>
                        {exports.fetching ? 'Loading…' : 'No exports match these filters.'}
                      </td>
                    </tr>
                  ) : (
                    exports.items.map((item) => (
                      <tr
                        key={item.id}
                        className={`${orderStyles.clickableRow}${item.id === selectedId ? ' is-selected' : ''}`}
                        onClick={(event) => {
                          if ((event.target as Element).closest('a, button')) return;
                          select(item.id);
                        }}
                      >
                        <td>
                          <button
                            type="button"
                            className={styles.numberButton}
                            aria-current={item.id === selectedId ? 'true' : undefined}
                            onClick={() => {
                              select(item.id);
                            }}
                          >
                            {item.number}
                          </button>
                          <br />
                          <span>{REPORT_TYPE_LABELS[item.reportType]}</span>
                        </td>
                        <td className={styles.muted}>{item.filterSummary}</td>
                        <td className={styles.desktopOnly}>{item.requestedBy.displayName}</td>
                        <td className={orderStyles.dateCell}>{formatDateTime(item.requestedAt)}</td>
                        <td>
                          <span className={`status ${EXPORT_STATUS_CLASS[item.status]}`}>
                            {exportStatusLabel(item.status, item.progress)}
                          </span>
                          {item.status === 'RUNNING' || item.status === 'QUEUED' ? (
                            <div className={styles.inlineProgress}>
                              <ProgressBar
                                value={item.progress}
                                label={`${item.number} progress`}
                              />
                            </div>
                          ) : null}
                        </td>
                        <td>
                          <RowAction
                            item={item}
                            mine={item.requestedBy.id === session.user.id}
                            onDownload={() => {
                              download.mutate(item);
                            }}
                            onRetry={() => {
                              retry.mutate(item);
                            }}
                          />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </ScrollArea>
            {exports.total !== null && exports.total > 0 ? (
              <Pagination
                page={exports.page}
                pageSize={exports.pageSize}
                total={exports.total}
                noun="exports"
                onPage={list.setPage}
                onPageSize={list.setPageSize}
              />
            ) : null}
          </section>
        )}

        <div ref={detail.ref}>
          {selectedId ? (
            <ExportDetails
              id={selectedId}
              mine={(job) => job.requestedBy.id === session.user.id}
              onClose={() => {
                write({ selected: null });
              }}
              onRetry={(job) => {
                retry.mutate(job);
              }}
            />
          ) : (
            <section className={`panel ${styles.section}`} aria-label="Export details">
              <p className={styles.empty}>Select an export to see its timeline.</p>
            </section>
          )}
        </div>
      </div>

      <ReportFooter>
        Authorization is checked at generation and download time. Generated PDFs are kept for good.
      </ReportFooter>
    </div>
  );
}

function RowAction({
  item,
  mine,
  onDownload,
  onRetry,
}: {
  readonly item: ReportExport;
  readonly mine: boolean;
  readonly onDownload: () => void;
  readonly onRetry: () => void;
}) {
  if (item.status === 'FAILED') {
    return mine ? (
      <button
        type="button"
        className={`button button-secondary ${styles.smallButton}`}
        onClick={onRetry}
      >
        <UndoIcon size={18} />
        Retry
      </button>
    ) : (
      <span className={styles.muted}>Failed</span>
    );
  }
  return (
    <button
      type="button"
      className={`button button-secondary ${styles.smallButton}`}
      disabled={item.status !== 'READY'}
      onClick={onDownload}
    >
      <DownloadIcon size={18} />
      Download
    </button>
  );
}

function ExportDetails({
  id,
  mine,
  onClose,
  onRetry,
}: {
  readonly id: string;
  readonly mine: (job: ReportExport) => boolean;
  readonly onClose: () => void;
  readonly onRetry: (job: ReportExport) => void;
}) {
  const query = useExportJob(id);
  if (query.error) {
    return (
      <section className={`panel ${styles.section}`}>
        <Notice
          message={{
            tone: 'error',
            text: reportError(query.error, 'The export could not be loaded'),
          }}
        />
      </section>
    );
  }
  const job = query.data;
  if (!job)
    return (
      <section className={`panel ${styles.section}`}>
        <p className={styles.empty}>Loading…</p>
      </section>
    );

  const steps = [
    { label: 'Queued', at: job.requestedAt, done: true, current: job.status === 'QUEUED' },
    {
      label: 'Query completed',
      at: job.queryCompletedAt,
      done: job.queryCompletedAt !== null,
      current: job.status === 'RUNNING' && job.queryCompletedAt === null,
    },
    {
      label: job.status === 'FAILED' ? 'Failed' : 'Rendering controlled PDF',
      at: job.status === 'FAILED' ? job.failedAt : job.completedAt,
      done: job.status === 'READY',
      current: job.status === 'RUNNING' && job.queryCompletedAt !== null,
    },
    {
      label: 'Ready to download',
      at: job.completedAt,
      done: job.status === 'READY',
      current: false,
    },
  ];

  return (
    <section className={`panel ${styles.section}`} aria-labelledby="export-heading">
      <div className={styles.sectionHeader}>
        <h2 id="export-heading" className={styles.sectionTitle}>
          <FileIcon size={26} />
          {job.number}
        </h2>
        <span className={`status ${EXPORT_STATUS_CLASS[job.status]}`}>
          {exportStatusLabel(job.status, job.progress)}
        </span>
      </div>
      <h3 className={styles.subheading}>{REPORT_TYPE_LABELS[job.reportType]}</h3>
      <Pairs
        rows={[
          ['Requested:', formatDateTime(job.requestedAt)],
          ['Requested by:', job.requestedBy.displayName],
          ['Filters:', job.filterSummary || '—'],
          [
            'Processed:',
            job.totalRows === null
              ? '—'
              : `${String(job.processedRows ?? 0)} of ${String(job.totalRows)} rows`,
          ],
          ['Attempts:', String(job.attempts)],
          ['Data snapshot:', job.dataSnapshotAt ? formatDateTime(job.dataSnapshotAt) : '—'],
          ['Template:', job.templateVersion],
          job.fileName ? ['File:', job.fileName] : null,
        ]}
      />
      <h3 className={styles.subheading}>Export timeline</h3>
      <ol className={styles.timeline}>
        {steps.map((step) => (
          <li key={step.label} className={step.current ? styles.timelineCurrent : undefined}>
            <span
              className={
                step.done ? styles.stepDone : step.current ? styles.stepCurrent : styles.stepPending
              }
              aria-hidden="true"
            >
              {step.done ? <CheckCircleIcon size={20} /> : <ClockIcon size={20} />}
            </span>
            <span>{step.label}</span>
            <span className={styles.muted}>{step.at ? formatDateTime(step.at) : '—'}</span>
          </li>
        ))}
      </ol>
      {job.failureMessage ? (
        <p className={`${styles.infoStrip} ${styles.spaced}`}>
          <AlertTriangleIcon size={22} />
          {job.failureMessage}
        </p>
      ) : null}
      <p className={`${styles.infoStrip} ${styles.spaced}`}>
        <InfoIcon size={22} />
        Repeating the same export request while it runs reuses this job and does not create
        duplicate work.
      </p>
      <div className={styles.asideActions}>
        <Link
          href={reportRoute(job.reportType, job.parameters)}
          className="button button-secondary"
        >
          <ExternalLinkIcon size={20} />
          View source report
        </Link>
        {job.status === 'FAILED' && mine(job) ? (
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              onRetry(job);
            }}
          >
            <UndoIcon size={20} />
            Retry
          </button>
        ) : null}
        <button type="button" className="button button-secondary" onClick={onClose}>
          <CloseIcon size={20} />
          Close details
        </button>
      </div>
    </section>
  );
}
