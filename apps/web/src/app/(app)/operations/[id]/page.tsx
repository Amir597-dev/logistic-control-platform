import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { z } from 'zod';

import { requireSection } from '../../../../lib/session/require-section';
import { OperationDetailScreen } from '../operation-detail-screen';

export const metadata = { title: 'Operation' };

export default async function OperationPage(props: PageProps<'/operations/[id]'>) {
  await requireSection({ module: 'operations', anyOf: ['operations.view'] });
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();
  return (
    <Suspense>
      <OperationDetailScreen operationId={id} />
    </Suspense>
  );
}
