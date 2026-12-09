import { Suspense } from 'react';

import { requireSection } from '../../../lib/session/require-section';
import { OrdersScreen } from './orders-screen';

export const metadata = { title: 'Orders' };

export default async function OrdersPage() {
  await requireSection({ module: 'orders', anyOf: ['orders.view'] });
  return (
    <Suspense>
      <OrdersScreen />
    </Suspense>
  );
}
