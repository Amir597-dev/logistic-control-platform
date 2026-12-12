import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { z } from 'zod';

import { requireSection } from '../../../../lib/session/require-section';
import { WaybillDetailScreen } from '../waybill-detail-screen';

export const metadata = { title: 'Waybill' };

export default async function WaybillPage(props: PageProps<'/waybills/[id]'>) {
  await requireSection({ module: 'waybills', anyOf: ['waybills.view'] });
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();
  return (
    <Suspense>
      <WaybillDetailScreen waybillId={id} />
    </Suspense>
  );
}
