'use client';

import {
  type CreateReportExportRequest,
  CustomerOperationReportSchema,
  ORDER_STATUS_LABELS,
} from '@lcs/contracts';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useId, useState } from 'react';

import {
  CheckCircleIcon,
  ChevronLeftIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  InfoIcon,
  LayersIcon,
  PrinterIcon,
  ShieldCheckIcon,
} from '../../../../components/icons';
import { clearErrorToasts, showToast } from '../../../../components/toast/toast-store';
import { Notice } from '../../../../components/records/notice';
import { useParamWriter } from '../../../../components/records/url-state';
import { OrderStatusBadge } from '../../../../components/status-badge';
import { formatDate, formatDateTime } from '../../../../lib/format';
import { canShareFiles } from '../../../../lib/pdf-files';
import { useSession } from '../../../../lib/session/session-provider';
import { Breadcrumb } from '../../finance/finance-parts';
import {
  formatCents,
  formatUsd,
  REPORT_ROUTES,
  REPORTS_API,
  shipmentText,
} from '../report-display';
import {
  OutputStatus,
  Pairs,
  ReportHead,
  ReportsHeader,
  reportError,
  shareExport,
  useReport,
  useReportOutput,
} from '../report-parts';
import styles from '../reports.module.css';
import { ScrollArea } from '../../../../components/records/scroll-area';

const SECTIONS = [
  { key: 'orderDetails', label: 'Order details' },
  { key: 'operationExpenses', label: 'Operation expenses' },
  { key: 'attachmentReferences', label: 'Attachment references' },
] as const;
type SectionKey = (typeof SECTIONS)[number]['key'];

/**
 * Reports › Expenses by order › Customer operation report (client "Operation
 * Expense": "a Company Report for the customer … formatted similar to an
 * invoice"; approved template): a preview of the controlled PDF, the sections
 * to include, and Print, Download PDF and the device's share sheet (no
 * automated e-mail or WhatsApp delivery).
 */
export function CustomerOperationScreen({ orderId }: { readonly orderId: string }) {
  const params = useSearchParams();
  const write = useParamWriter();
  const session = useSession();
  const toggleId = useId();
  const sections: Record<SectionKey, boolean> = {
    orderDetails: params.get('orderDetails') !== 'false',
    operationExpenses: params.get('operationExpenses') !== 'false',
    attachmentReferences: params.get('attachmentReferences') !== 'false',
  };
  const report = useReport(
    `${REPORTS_API}/customer-operation/${orderId}`,
    {
      orderDetails: String(sections.orderDetails),
      operationExpenses: String(sections.operationExpenses),
      attachmentReferences: String(sections.attachmentReferences),
    },
    CustomerOperationReportSchema,
  );
  const output = useReportOutput();
  const [shareSupported, setShareSupported] = useState(false);
  useEffect(() => {
    setShareSupported(canShareFiles());
  }, []);
  const request = {
    reportType: 'CUSTOMER_OPERATION',
    parameters: { orderId, sections },
  } as CreateReportExportRequest;
  const data = report.data;
  const job = output.job;
  const jobMatches =
    job?.reportType === 'CUSTOMER_OPERATION' &&
    JSON.stringify((job.parameters as { sections?: unknown }).sections) ===
      JSON.stringify(sections);
  const readyToShare = job?.status === 'READY' && jobMatches;
  const documents = data?.lines.flatMap((line) =>
    line.documents.map((document) => ({ reference: line.reference, ...document })),
  );

  const actions = (
    <>
      <Link
        href={`${REPORT_ROUTES.expensesByOrder}?selected=${orderId}`}
        className="button button-secondary"
      >
        <ChevronLeftIcon size={20} />
        Back
      </Link>
      <button
        type="button"
        className="button button-secondary"
        disabled={!data || output.print.isPending}
        onClick={() => {
          output.print.mutate(request);
        }}
      >
        <PrinterIcon size={22} />
        Print
      </button>
      <button
        type="button"
        className="button button-secondary"
        disabled={!data || output.exportPdf.isPending}
        onClick={() => {
          output.exportPdf.mutate({ request, intent: 'download' });
        }}
      >
        <DownloadIcon size={22} />
        Download PDF
      </button>
      {shareSupported ? (
        <button
          type="button"
          className="button button-primary"
          disabled={!data || output.exportPdf.isPending}
          onClick={() => {
            clearErrorToasts();
            if (readyToShare) {
              shareExport(job).catch(() => {
                showToast({
                  tone: 'error',
                  text: 'The report could not be shared from this device.',
                });
              });
            } else {
              output.exportPdf.mutate({ request, intent: 'share' });
            }
          }}
        >
          <ExternalLinkIcon size={22} />
          {readyToShare || job?.status !== 'RUNNING' ? 'Device share' : 'Preparing…'}
        </button>
      ) : null}
    </>
  );

  return (
    <div className="page-container">
      <ReportsHeader title="Financial reports" />
      <Breadcrumb
        items={[
          { label: 'Reports', href: REPORT_ROUTES.overview },
          { label: 'Expenses by order', href: REPORT_ROUTES.expensesByOrder },
          {
            label: data?.order.orderNumber ?? 'Order',
            href: `${REPORT_ROUTES.expensesByOrder}?selected=${orderId}`,
          },
          { label: 'Formal report' },
        ]}
      />
      <ReportHead
        icon={<FileIcon size={32} />}
        title="Customer operation report"
        description="Invoice-style presentation of order details and associated expenses."
        actions={actions}
      />
      <OutputStatus output={output} />
      <Notice
        message={
          report.error
            ? { tone: 'error', text: reportError(report.error, 'The report could not be loaded') }
            : null
        }
      />

      {data ? (
        <div className={styles.split}>
          <div className={styles.paperFrame}>
            <p className={styles.paperBar}>
              <FileIcon size={20} />
              Customer operation report · {data.order.orderNumber} · preview of the PDF
            </p>
            <article className={styles.paper} aria-label="Report preview">
              <header className={styles.paperHeader}>
                <div>
                  <p className={styles.paperCompany}>{data.company.name}</p>
                  {data.company.address ? <p>{data.company.address}</p> : null}
                  {data.company.telephone ? <p>Tel: {data.company.telephone}</p> : null}
                  {data.company.tin ? <p>TIN: {data.company.tin}</p> : null}
                </div>
                <div className={styles.paperMeta}>
                  <Pairs
                    rows={[
                      [
                        'Report ID:',
                        job?.status === 'READY' && jobMatches ? job.number : 'On export',
                      ],
                      ['Generated:', formatDateTime(data.generatedAt)],
                    ]}
                  />
                </div>
              </header>
              <h2 className={styles.paperTitle}>CUSTOMER OPERATION &amp; EXPENSE REPORT</h2>
              {sections.orderDetails ? (
                <div className={styles.paperBoxes}>
                  <section className={styles.paperBox}>
                    <h3>Bill To</h3>
                    <Pairs
                      rows={[
                        ['Customer:', data.customer.name],
                        ['Customer No.:', data.customer.code],
                        ['Contact:', data.customer.contactName],
                      ]}
                    />
                  </section>
                  <section className={styles.paperBox}>
                    <h3>Order details</h3>
                    <Pairs
                      rows={[
                        ['Order No.:', data.order.orderNumber],
                        ['Order date:', formatDate(data.order.orderDate)],
                        ['Shipment:', shipmentText(data.order.progress)],
                        ['Status:', <OrderStatusBadge key="status" status={data.order.status} />],
                        ['Agent:', data.order.agent],
                      ]}
                    />
                  </section>
                </div>
              ) : null}
              {sections.operationExpenses ? (
                <section className={styles.paperBox}>
                  <h3>Operation expenses</h3>
                  <ScrollArea className={styles.tableScroll}>
                    <table className={`data-table ${styles.compactTable}`}>
                      <thead>
                        <tr>
                          <th scope="col">Reference</th>
                          <th scope="col">Description</th>
                          <th scope="col">Expense type</th>
                          <th scope="col" className={styles.numeric}>
                            Amount (USD)
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.lines.map((line) => (
                          <tr key={`${line.source}-${line.reference}-${line.referenceId ?? ''}`}>
                            <td>{line.reference}</td>
                            <td>{line.description}</td>
                            <td>{line.expenseType ?? '—'}</td>
                            <td className={styles.numeric}>{formatUsd(line.amountUsd)}</td>
                          </tr>
                        ))}
                        <tr className={styles.totalRow}>
                          <td colSpan={3}>Total associated expenses</td>
                          <td className={styles.numeric}>{formatUsd(data.totalUsd)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </ScrollArea>
                </section>
              ) : null}
              {sections.attachmentReferences ? (
                <section className={`${styles.paperBox} ${styles.spaced}`}>
                  <h3>Attachment references ({documents?.length ?? 0})</h3>
                  {documents && documents.length > 0 ? (
                    <table className={`data-table ${styles.compactTable}`}>
                      <tbody>
                        {documents.map((document) => (
                          <tr
                            key={`${document.reference}-${document.category}-${document.fileName}`}
                          >
                            <td>{document.reference}</td>
                            <td>{document.category}</td>
                            <td>{document.fileName}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p className={styles.empty}>No documents are attached to these expenses.</p>
                  )}
                </section>
              ) : null}
              <footer className={styles.paperFooter}>
                <span>Generated from committed records.</span>
                <span>Template {data.templateVersion}</span>
              </footer>
            </article>
          </div>

          <div className={styles.stack}>
            <section className={`panel ${styles.section}`} aria-labelledby="overview-heading">
              <div className={styles.sectionHeader}>
                <h2 id="overview-heading" className={styles.sectionTitle}>
                  <InfoIcon size={26} />
                  Report overview
                </h2>
                <span className="status status-completed">
                  <CheckCircleIcon size={14} />{' '}
                  {job?.status === 'READY' && jobMatches ? 'Ready' : 'Preview'}
                </span>
              </div>
              <Pairs
                rows={[
                  ['Data snapshot:', formatDateTime(data.generatedAt)],
                  ['Customer:', `${data.customer.name} (${data.customer.code})`],
                  ['Order:', data.order.orderNumber],
                  ['Status:', ORDER_STATUS_LABELS[data.order.status]],
                  ['Operations:', String(data.order.operations)],
                  ['Attachments:', String(data.attachments)],
                  ['Total expenses:', formatUsd(data.totalUsd)],
                ]}
              />
              <p className={`${styles.authorized} ${styles.spaced}`}>
                <CheckCircleIcon size={22} />
                Reconciled to Expenses by order (all dates): USD {formatCents(data.totalUsd)}.
              </p>
              <div className={styles.spaced}>
                <Pairs
                  rows={[
                    ['Template version:', data.templateVersion],
                    ['Prepared by:', session.user.displayName],
                    [
                      'Report permission:',
                      <span key="permission" className="status status-completed">
                        <ShieldCheckIcon size={14} /> Authorized
                      </span>,
                    ],
                  ]}
                />
              </div>
            </section>

            <section className={`panel ${styles.section}`} aria-labelledby="sections-heading">
              <h2 id="sections-heading" className={styles.sectionTitle}>
                <LayersIcon size={26} />
                Sections included
              </h2>
              <p className={`${styles.muted} ${styles.lead}`}>
                Select the content to include in the report.
              </p>
              <ul className={styles.toggleList}>
                {SECTIONS.map((section) => (
                  <li key={section.key}>
                    <label className={styles.toggle} htmlFor={`${toggleId}-${section.key}`}>
                      <input
                        id={`${toggleId}-${section.key}`}
                        type="checkbox"
                        role="switch"
                        checked={sections[section.key]}
                        onChange={(event) => {
                          write({ [section.key]: event.target.checked ? null : 'false' });
                        }}
                      />
                      {section.label}
                    </label>
                  </li>
                ))}
              </ul>
            </section>

            <p className={styles.infoStrip}>
              <InfoIcon size={22} />
              Device share only; no automated email or WhatsApp.
            </p>
          </div>
        </div>
      ) : (
        <p className={styles.empty}>{report.isFetching ? 'Loading the report…' : ''}</p>
      )}
    </div>
  );
}
