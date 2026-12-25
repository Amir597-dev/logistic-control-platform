'use client';

import { permittedReportTypes, REPORT_TYPE_LABELS, type ReportType } from '@lcs/contracts';
import Link from 'next/link';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import {
  ChevronDownIcon,
  ContainerIcon,
  FileIcon,
  LayersIcon,
  PlusIcon,
  UserIcon,
  UsersIcon,
} from '../../../components/icons';
import { useSession } from '../../../lib/session/session-provider';
import { REPORT_ROUTES } from './report-display';
import styles from './reports.module.css';

export interface CatalogueEntry {
  readonly type: ReportType;
  readonly href: string;
  readonly icon: ReactNode;
  readonly description: string;
}

/** Reports that open as a page (the customer operation report needs an order, so it is not listed). */
export const REPORT_CATALOGUE: readonly CatalogueEntry[] = [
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

/** The catalogue entries of the reports the signed-in user may open. */
export function usePermittedCatalogue(): readonly CatalogueEntry[] {
  const session = useSession();
  const permitted = permittedReportTypes(session.permissions);
  return REPORT_CATALOGUE.filter((item) => permitted.includes(item.type));
}

/**
 * "New report export" menu of the export center. An export is made from a
 * report's own page (its filters decide what the PDF holds), so each entry
 * opens that page, where Export PDF starts the job. Menu-button pattern as
 * in the header Create menu: focus moves to the first item, arrow keys move
 * between items, Escape or a click outside closes it.
 */
export function NewExportMenu() {
  const items = usePermittedCatalogue();
  const menuId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const links = () => [
      ...(containerRef.current?.querySelectorAll<HTMLAnchorElement>('[role="menuitem"]') ?? []),
    ];
    links()[0]?.focus();

    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const all = links();
      const index = all.indexOf(document.activeElement as HTMLAnchorElement);
      if (index === -1) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      all[(index + step + all.length) % all.length]?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (items.length === 0) {
    return (
      <button
        type="button"
        className="button button-primary"
        disabled
        title="You cannot open any report with your current permissions"
      >
        <PlusIcon size={22} />
        New report export
      </button>
    );
  }

  return (
    <div ref={containerRef} className={styles.exportMenu}>
      <button
        ref={buttonRef}
        type="button"
        className="button button-primary"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          setOpen((current) => !current);
        }}
      >
        <PlusIcon size={22} />
        New report export
        <ChevronDownIcon size={16} />
      </button>
      {open ? (
        <div id={menuId} className={styles.exportMenuList} role="menu" aria-label="Choose a report">
          <p className={styles.exportMenuHint}>
            Choose a report, set its filters, then Export PDF.
          </p>
          {items.map((item) => (
            <Link
              key={item.type}
              href={item.href}
              role="menuitem"
              className={styles.exportMenuItem}
              onClick={() => {
                setOpen(false);
              }}
            >
              <span className={styles.catalogueIcon} aria-hidden="true">
                {item.icon}
              </span>
              <span className={styles.exportMenuText}>
                <span className={styles.exportMenuName}>{REPORT_TYPE_LABELS[item.type]}</span>
                <span className={styles.exportMenuDescription}>{item.description}</span>
              </span>
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
