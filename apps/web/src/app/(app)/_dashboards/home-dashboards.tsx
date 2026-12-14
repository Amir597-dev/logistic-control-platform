'use client';

import { DASHBOARD_LABELS, type DashboardKind } from '@lcs/contracts';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { useParamWriter } from '../../../components/records/url-state';
import styles from '../reports/reports.module.css';
import { AdminDashboard } from './admin-dashboard';
import { FinanceDashboard } from './finance-dashboard';
import { OperationsDashboard } from './operations-dashboard';

const STORAGE_KEY = 'lcs.dashboard';

/**
 * The role dashboards the user may open. With several, a switcher; the last
 * choice is remembered on this device, and `?view=` links open one directly.
 */
export function HomeDashboards({ kinds }: { readonly kinds: readonly DashboardKind[] }) {
  const params = useSearchParams();
  const write = useParamWriter();
  const requested = params.get('view') as DashboardKind | null;
  const [remembered, setRemembered] = useState<DashboardKind | null>(null);
  useEffect(() => {
    const stored = window.localStorage.getItem(STORAGE_KEY) as DashboardKind | null;
    if (stored && kinds.includes(stored)) setRemembered(stored);
  }, [kinds]);
  const first = kinds[0] ?? 'operations';
  const current = requested && kinds.includes(requested) ? requested : (remembered ?? first);

  const switcher =
    kinds.length > 1 ? (
      <div className={styles.switcher} role="group" aria-label="Dashboard">
        {kinds.map((kind) => (
          <button
            key={kind}
            type="button"
            aria-pressed={current === kind}
            onClick={() => {
              window.localStorage.setItem(STORAGE_KEY, kind);
              setRemembered(kind);
              write({ view: null, from: null, to: null, range: null });
            }}
          >
            {DASHBOARD_LABELS[kind]}
          </button>
        ))}
      </div>
    ) : null;

  switch (current) {
    case 'finance':
      return <FinanceDashboard switcher={switcher} />;
    case 'admin':
      return <AdminDashboard switcher={switcher} />;
    case 'operations':
      return <OperationsDashboard switcher={switcher} />;
  }
}
