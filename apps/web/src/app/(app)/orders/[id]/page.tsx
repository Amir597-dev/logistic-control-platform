import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { z } from 'zod';

import { requireSection } from '../../../../lib/session/require-section';
import { OrderDetailScreen } from '../order-detail-screen';

export const metadata = { title: 'Order' };

export default async function OrderPage(props: PageProps<'/orders/[id]'>) {
  await requireSection({ module: 'orders', anyOf: ['orders.view'] });
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();
  return (
    <Suspense>
      <OrderDetailScreen orderId={id} />
    </Suspense>
  );
}
