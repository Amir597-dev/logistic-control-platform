import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { z } from 'zod';

import { requireSection } from '../../../../../../lib/session/require-section';
import { CustomerOperationScreen } from '../../customer-operation-screen';

export const metadata = { title: 'Customer operation report' };

export default async function CustomerOperationPage(
  props: PageProps<'/reports/financial/expenses-by-order/[orderId]'>,
) {
  await requireSection({ module: 'reports', anyOf: ['reports.customer-operation'] });
  const { orderId } = await props.params;
  if (!z.uuid().safeParse(orderId).success) notFound();
  return (
    <Suspense>
      <CustomerOperationScreen orderId={orderId} />
    </Suspense>
  );
}
