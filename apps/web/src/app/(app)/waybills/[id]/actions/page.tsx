import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { z } from 'zod';

import { requireSection } from '../../../../../lib/session/require-section';
import { WaybillActionsScreen } from '../../waybill-actions-screen';

export const metadata = { title: 'Correct & reissue waybill' };

/** Correction, reprint and reversal; each tab checks its own permission (the API again). */
export default async function WaybillActionsPage(props: PageProps<'/waybills/[id]/actions'>) {
  await requireSection({ module: 'waybills', anyOf: ['waybills.view'] });
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();
  return (
    <Suspense>
      <WaybillActionsScreen waybillId={id} />
    </Suspense>
  );
}
