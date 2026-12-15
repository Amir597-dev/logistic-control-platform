'use client';

import {
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  permittedReportTypes,
  REPORT_TYPE_LABELS,
  type ReportExport,
  type ReportType,
  ReportsOverviewSchema,
} from '@lcs/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  CheckCircleIcon,
  ClockIcon,
  CoinsIcon,
  ContainerIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  LayersIcon,
  UserIcon,
  UsersIcon,
} from '../../../../components/icons';
import { DateRangeButton } from '../../../../components/records/filters/date-range-button';
import { Notice } from '../../../../components/records/notice';
import { describeApiError } from '../../../../lib/api/form-errors';
import { useSession } from '../../../../lib/session/session-provider';
import {
  EXPORT_STATUS_CLASS,
  exportStatusLabel,
  formatUsd,
  REPORT_ROUTES,
  REPORTS_API,
} from '../report-display';
import {
  fetchExportFile,
  ProgressBar,
  ReportFooter,
  ReportsHeader,
  SplitBar,
  StatCard,
  usePeriod,
  useReport,
} from '../report-parts';
import styles from '../reports.module.css';
import { downloadBlob } from '../../../../lib/pdf-files';
import { ScrollArea } from '../../../../components/records/scroll-area';

/** Reports that open as a page from the catalogue (the customer operation report needs an order). */
const CATALOGUE: readonly {
  readonly type: ReportType;
  readonly href: string;
  readonly icon: ReactNode;
  readonly description: string;
}[] = [
  {
    type: 'CUSTOMER_TRANSACTIONS',
    href: REPORT_ROUTES.customerTransactions,
    icon: <UsersIcon size={24} />,
    description: 'Customer deposits, payments, expenses and reconciled balances.',
  },
  {
    type: 'EMPLOYEE_TRANSACTIONS',
    href: REPORT_ROUTES.employeeTransactions,
    icon: <UserIcon size={24} />,
    description: 'Employee deposits, expenses and balances.',
  },
  {
    type: 'OPERATION_EXPENSES',
    href: REPORT_ROUTES.operationExpenses,
    icon: <LayersIcon size={24} />,
    description: 'Operations with their amounts, employees and documents.',
  },
  {
    type: 'EXPENSES_BY_ORDER',
    href: REPORT_ROUTES.expensesByOrder,
    icon: <FileIcon size={24} />,
    description: 'Everything charged to the customer, grouped by order.',
  },
  {
    type: 'ORDER_DASHBOARD',
    href: REPORT_ROUTES.orderDashboard,
    icon: <ContainerIcon size={24} />,
    description: 'Incomplete and completed orders with their shipment progress.',
  },
];

/** Reports › Overview (approved "Reports hub" templates). */
export function OverviewScreen() {
  const session = useSession();
  const period = usePeriod('month');
  const overview = useReport(`${REPORTS_API}/overview`, period.api, ReportsOverviewSchema);
  const permitted = permittedReportTypes(session.permissions);
  const data = overview.data;

  return (
    <div className="page-container">
      <ReportsHeader
        actions={
          <Link href={REPORT_ROUTES.generated} className="button button-primary">
            <DownloadIcon size={22} />
            Export center
          </Link>
        }
      />

      <div className={styles.periodRow}>
        <DateRangeButton value={period.range} onChange={period.set} subject="Report period" />
      </div>

      <Notice
        message={
          overview.error
            ? {
                tone: 'error',
                text: describeApiError(overview.error, 'The overview could not be loaded'),
              }
            : null
        }
      />

      <div className={styles.cards}>
        {data?.orders ? (
          <>
            <StatCard
              icon={<ContainerIcon size={28} />}
              label="Total orders"
              value={data.orders.total}
            />
            <StatCard
              icon={<ClockIcon size={28} />}
              label="Incomplete"
              value={data.orders.incomplete}
            />
            <StatCard
              icon={<CheckCircleIcon size={28} />}
              label="Completed"
              value={data.orders.completed}
            />
          </>
        ) : null}
        {data?.customerExpensesUsd !== null && data?.customerExpensesUsd !== undefined ? (
          <StatCard
            icon={<LayersIcon size={28} />}
            label="Customer expenses"
            value={formatUsd(data.customerExpensesUsd)}
          />
        ) : null}
        {data?.employeeExpensesUsd !== null && data?.employeeExpensesUsd !== undefined ? (
          <StatCard
            icon={<CoinsIcon size={28} />}
            label="Employee expenses"
            value={formatUsd(data.employeeExpensesUsd)}
          />
        ) : null}
      </div>

      <div className={data?.orders ? styles.splitEven : undefined}>
        {data?.orders ? (
          <section className={`panel ${styles.section}`} aria-labelledby="completion-heading">
            <div className={styles.sectionHeader}>
              <h2 id="completion-heading" className={styles.sectionTitle}>
                <ContainerIcon size={28} />
                Order completion
              </h2>
              <span className={styles.pill}>
                {data.orders.total} {data.orders.total === 1 ? 'order' : 'orders'}
              </span>
            </div>
            <SplitBar totals={data.orders} />
            <h3 className={styles.subheading}>Order status breakdown</h3>
            <table className={`data-table ${styles.compactTable}`}>
              <thead>
                <tr>
                  <th scope="col">Status</th>
                  <th scope="col" className={styles.numeric}>
                    Orders
                  </th>
                </tr>
              </thead>
              <tbody>
                {ORDER_STATUSES.map((status) => (
                  <tr key={status}>
                    <td>
                      <span className={styles.barLabel}>
                        <span
                          className={`${styles.dot} ${styles[`color_${status}`] ?? ''}`}
                          aria-hidden="true"
                        />
                        {ORDER_STATUS_LABELS[status]}
                      </span>
                    </td>
                    <td className={styles.numeric}>{data.orders?.byStatus[status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}

        <section className={`panel ${styles.section}`} aria-labelledby="catalogue-heading">
          <h2 id="catalogue-heading" className={styles.sectionTitle}>
            <FileIcon size={28} />
            Report catalogue
          </h2>
          <p className={`${styles.muted} ${styles.lead}`}>
            Run key operational and financial reports from committed records.
          </p>
          <ScrollArea className={styles.tableScroll}>
            <table className={styles.catalogue}>
              <thead>
                <tr>
                  <th scope="col">Report</th>
                  <th scope="col" className={styles.notMobile}>
                    Description
                  </th>
                  <th scope="col">
                    <span className="visually-hidden">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {CATALOGUE.filter((item) => permitted.includes(item.type)).map((item) => (
                  <tr key={item.type}>
                    <td>
                      <span className={styles.catalogueName}>
                        <span className={styles.catalogueIcon} aria-hidden="true">
                          {item.icon}
                        </span>
                        {REPORT_TYPE_LABELS[item.type]}
                      </span>
                    </td>
                    <td className={`${styles.notMobile} ${styles.muted}`}>{item.description}</td>
                    <td className={styles.numeric}>
                      <Link
                        href={item.href}
                        className={`button button-secondary ${styles.smallButton}`}
                      >
                        <ExternalLinkIcon size={18} />
                        View report
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollArea>
        </section>
      </div>

      <section
        className={`panel ${styles.section} ${styles.spaced}`}
        aria-labelledby="recent-heading"
      >
        <div className={styles.sectionHeader}>
          <h2 id="recent-heading" className={styles.sectionTitle}>
            <FileIcon size={28} />
            Recent generated reports
          </h2>
          <Link href={REPORT_ROUTES.generated} className={styles.sectionLink}>
            <ExternalLinkIcon size={18} />
            All generated reports
          </Link>
        </div>
        <RecentExports items={data?.recentExports ?? []} />
      </section>

      <ReportFooter>
        Dashboard counts and report totals use the same committed records.
      </ReportFooter>
    </div>
  );
}

function RecentExports({ items }: { readonly items: readonly ReportExport[] }) {
  if (items.length === 0) {
    return <p className={styles.empty}>No report has been exported yet.</p>;
  }
  return (
    <ScrollArea className={styles.tableScroll}>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Report name</th>
            <th scope="col" className={styles.notMobile}>
              Filters
            </th>
            <th scope="col" className={styles.notMobile}>
              Created by
            </th>
            <th scope="col">Status</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>
                <strong>{item.number}</strong>
                <br />
                <span className={styles.muted}>{item.title}</span>
              </td>
              <td className={`${styles.notMobile} ${styles.muted}`}>{item.filterSummary}</td>
              <td className={styles.notMobile}>{item.requestedBy.displayName}</td>
              <td>
                <span className={`status ${EXPORT_STATUS_CLASS[item.status]}`}>
                  {exportStatusLabel(item.status, item.progress)}
                </span>
                {item.status === 'RUNNING' ? (
                  <div className={styles.inlineProgress}>
                    <ProgressBar value={item.progress} label={`${item.number} progress`} />
                  </div>
                ) : null}
              </td>
              <td>
                <button
                  type="button"
                  className={`button button-secondary ${styles.smallButton}`}
                  disabled={item.status !== 'READY'}
                  onClick={() => {
                    void fetchExportFile(item).then((file) => {
                      downloadBlob(file.blob, file.fileName);
                    });
                  }}
                >
                  <DownloadIcon size={18} />
                  Download
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollArea>
  );
}
