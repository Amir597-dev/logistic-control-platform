'use client';

import { REPORT_PERMISSIONS, REPORT_TYPE_LABELS, type ReportType } from '@lcs/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useId, useState } from 'react';

import {
  ExternalLinkIcon,
  FileIcon,
  LayersIcon,
  UserIcon,
  UsersIcon,
} from '../../../../components/icons';
import { useSession } from '../../../../lib/session/session-provider';
import { REPORT_ROUTES } from '../report-display';
import { OptionPicker, ReportFooter, ReportsHeader } from '../report-parts';
import styles from '../reports.module.css';
import { ScrollArea } from '../../../../components/records/scroll-area';

const FINANCIAL_REPORTS: readonly {
  readonly type: ReportType;
  readonly href: string;
  readonly icon: ReactNode;
  readonly description: string;
}[] = [
  {
    type: 'CUSTOMER_TRANSACTIONS',
    href: REPORT_ROUTES.customerTransactions,
    icon: <UsersIcon size={24} />,
    description:
      'Deposits, invoice payments, order-related expenses per order and other expenses, from the opening to the closing balance.',
  },
  {
    type: 'EMPLOYEE_TRANSACTIONS',
    href: REPORT_ROUTES.employeeTransactions,
    icon: <UserIcon size={24} />,
    description:
      'Cash given to an employee and the operations and expenses they paid, with the balance.',
  },
  {
    type: 'OPERATION_EXPENSES',
    href: REPORT_ROUTES.operationExpenses,
    icon: <LayersIcon size={24} />,
    description: 'Operations with order, File Number, employee, expense type and documents.',
  },
  {
    type: 'EXPENSES_BY_ORDER',
    href: REPORT_ROUTES.expensesByOrder,
    icon: <FileIcon size={24} />,
    description:
      'Everything charged to the customer for each order: order charges, operations and other order expenses.',
  },
];

/** Reports › Financial reports: the reports of the client's "Report" menu the user may open. */
export function FinancialReportsScreen() {
  const session = useSession();
  const router = useRouter();
  const orderPicker = useId();
  const [order, setOrder] = useState({ id: '', label: '' });
  const held = new Set(session.permissions);
  const reports = FINANCIAL_REPORTS.filter((report) => held.has(REPORT_PERMISSIONS[report.type]));
  const canOpenCustomerOperation = held.has(REPORT_PERMISSIONS.CUSTOMER_OPERATION);

  return (
    <div className="page-container">
      <ReportsHeader title="Financial reports" />
      <section
        className={`panel ${styles.section} ${styles.spaced}`}
        aria-labelledby="financial-heading"
      >
        <h2 id="financial-heading" className={styles.sectionTitle}>
          <FileIcon size={28} />
          Available reports
        </h2>
        <p className={`${styles.muted} ${styles.lead}`}>
          Every report reads the posted ledger and operations; printed and exported PDFs carry the
          same totals as the screen.
        </p>
        <ScrollArea className={styles.tableScroll}>
          <table className={styles.catalogue}>
            <tbody>
              {reports.map((report) => (
                <tr key={report.type}>
                  <td>
                    <span className={styles.catalogueName}>
                      <span className={styles.catalogueIcon} aria-hidden="true">
                        {report.icon}
                      </span>
                      {REPORT_TYPE_LABELS[report.type]}
                    </span>
                  </td>
                  <td className={`${styles.notMobile} ${styles.muted}`}>{report.description}</td>
                  <td className={styles.numeric}>
                    <Link
                      href={report.href}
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

      {canOpenCustomerOperation ? (
        <section
          className={`panel ${styles.section} ${styles.spaced}`}
          aria-labelledby="formal-heading"
        >
          <h2 id="formal-heading" className={styles.sectionTitle}>
            <FileIcon size={28} />
            {REPORT_TYPE_LABELS.CUSTOMER_OPERATION}
          </h2>
          <p className={`${styles.muted} ${styles.lead}`}>
            The invoice-style report of one order and all its expenses, for the customer.
          </p>
          <div className={styles.filterBar}>
            <OptionPicker
              id={orderPicker}
              label="Order"
              kind="orders"
              placeholder="Search Bill of Lading"
              value={order.id}
              selectedLabel={order.label}
              onSelect={setOrder}
            />
            <div className={styles.filterActions}>
              <button
                type="button"
                className="button button-primary"
                disabled={order.id === ''}
                onClick={() => {
                  router.push(`${REPORT_ROUTES.expensesByOrder}/${order.id}`);
                }}
              >
                <ExternalLinkIcon size={20} />
                Open report
              </button>
            </div>
          </div>
        </section>
      ) : null}

      <ReportFooter>
        Report totals use the same committed records as the Finance ledger.
      </ReportFooter>
    </div>
  );
}
