import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { z } from 'zod';

import { requireSection } from '../../../../../lib/session/require-section';
import { InvoiceDetailScreen } from '../../invoice-detail-screen';

export const metadata = { title: 'Invoice' };

export default async function InvoicePage(props: PageProps<'/finance/invoices/[id]'>) {
  await requireSection({ module: 'finance', anyOf: ['invoices.view'] });
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();
  return (
    <Suspense>
      <InvoiceDetailScreen invoiceId={id} />
    </Suspense>
  );
}
