import { Suspense } from 'react';

import { requireSection } from '../../../../lib/session/require-section';
import { OrderDashboardScreen } from './order-dashboard-screen';

export const metadata = { title: 'Order dashboard' };

export default async function Page() {
  await requireSection({ module: 'reports', anyOf: ['reports.order-dashboard'] });
  return (
    <Suspense>
      <OrderDashboardScreen />
    </Suspense>
  );
}
