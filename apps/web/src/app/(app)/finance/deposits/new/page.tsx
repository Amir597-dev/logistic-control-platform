import { Suspense } from 'react';

import { requireSection } from '../../../../../lib/session/require-section';
import { PostingFormScreen } from '../../posting-form-screen';

export const metadata = { title: 'New deposit' };

export default async function NewDepositPage() {
  await requireSection({ module: 'finance', anyOf: ['finance.post'] });
  return (
    <Suspense>
      <PostingFormScreen mode="deposit" />
    </Suspense>
  );
}
