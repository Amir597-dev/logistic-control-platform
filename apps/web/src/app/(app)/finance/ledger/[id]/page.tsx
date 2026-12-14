import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { z } from 'zod';

import { requireSection } from '../../../../../lib/session/require-section';
import { EntryDetailScreen } from '../../entry-detail-screen';

export const metadata = { title: 'Transaction' };

export default async function LedgerEntryPage(props: PageProps<'/finance/ledger/[id]'>) {
  await requireSection({ module: 'finance', anyOf: ['finance.view'] });
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();
  return (
    <Suspense>
      <EntryDetailScreen entryId={id} />
    </Suspense>
  );
}
