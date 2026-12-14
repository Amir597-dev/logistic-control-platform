import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { z } from 'zod';

import { requireSection } from '../../../../../../lib/session/require-section';
import { ReverseScreen } from '../../../reverse-screen';

export const metadata = { title: 'Reverse transaction' };

export default async function ReverseEntryPage(props: PageProps<'/finance/ledger/[id]/reverse'>) {
  await requireSection({ module: 'finance', anyOf: ['finance.reverse'] });
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();
  return (
    <Suspense>
      <ReverseScreen entryId={id} />
    </Suspense>
  );
}
