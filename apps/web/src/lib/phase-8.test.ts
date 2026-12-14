import type { ModuleId, PermissionCode } from '@lcs/contracts';
import { describe, expect, it } from 'vitest';

import {
  monthToDate,
  previousDay,
  quantityText,
  reportRoute,
  share,
  shipmentText,
} from '../app/(app)/reports/report-display';
import { canOpenTab, REPORT_TABS } from '../components/records/section-tab-model';
import { NAVIGATION_ITEMS, navigationState } from '../components/shell/navigation-items';

const access = (
  permissions: readonly PermissionCode[],
  modules: readonly ModuleId[] = ['reports'],
) => ({
  permissions,
  modules,
});

describe('reports navigation (one code per report)', () => {
  const reports = NAVIGATION_ITEMS.find((item) => item.href === '/reports');

  it('opens Reports for any report code while the module is on', () => {
    expect(reports && navigationState(reports, access(['reports.employee-transactions']))).toBe(
      'link',
    );
    expect(reports && navigationState(reports, access(['orders.view']))).toBe('hidden');
    expect(reports && navigationState(reports, access(['reports.order-dashboard'], []))).toBe(
      'unavailable',
    );
  });

  it('shows the tabs a user may open', () => {
    const visible = (permissions: readonly PermissionCode[]) =>
      REPORT_TABS.filter((tab) => canOpenTab(tab, access(permissions))).map((tab) => tab.label);
    expect(visible(['reports.order-dashboard'])).toEqual([
      'Overview',
      'Order dashboard',
      'Generated reports',
    ]);
    expect(visible(['reports.customer-operation'])).toEqual([
      'Overview',
      'Financial reports',
      'Generated reports',
    ]);
  });
});

describe('report display helpers', () => {
  it('describes shipments and quantities as the templates do', () => {
    const container = {
      shipmentType: 'CONTAINER' as const,
      planned20ft: 2,
      planned40ft: 1,
      bulkUnit: null,
      planned: '3',
      waybilled: '1',
      remaining: '2',
    };
    expect(shipmentText(container)).toBe('2x20ft, 1x40ft');
    expect(
      shipmentText({
        ...container,
        shipmentType: 'BULK',
        planned20ft: null,
        planned40ft: null,
        bulkUnit: 'MT',
        planned: '1000',
      }),
    ).toBe('Bulk 1,000 MT');
    expect(quantityText('1250.5')).toBe('1,250.5');
    expect(share(3, 0)).toBe(0);
    expect(share(5, 4)).toBe(100);
  });

  it('defaults financial reports to the month to date and links exports to their report', () => {
    expect(monthToDate('2026-12-14')).toEqual({ from: '2026-12-01', to: '2026-12-14' });
    expect(previousDay('2026-03-01')).toBe('2026-02-28');
    expect(
      reportRoute('CUSTOMER_TRANSACTIONS', {
        customerId: 'abc',
        from: '2026-12-01',
        to: '2026-12-15',
      }),
    ).toBe('/reports/financial/customer-transactions?customerId=abc&from=2026-12-01&to=2026-12-14');
    expect(reportRoute('CUSTOMER_OPERATION', { orderId: 'o1' })).toBe(
      '/reports/financial/expenses-by-order/o1',
    );
  });
});
