import { notFound } from 'next/navigation';
import { z } from 'zod';

import { requireSection } from '../../../../../lib/session/require-section';
import { OrderFormScreen } from '../../order-form-screen';

export const metadata = { title: 'Edit order' };

export default async function EditOrderPage(props: PageProps<'/orders/[id]/edit'>) {
  await requireSection({ module: 'orders', anyOf: ['orders.manage'] });
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();
  return <OrderFormScreen orderId={id} />;
}
