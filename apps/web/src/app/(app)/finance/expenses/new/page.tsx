import { Suspense } from 'react';

import { requireSection } from '../../../../../lib/session/require-section';
import { PostingFormScreen } from '../../posting-form-screen';

export const metadata = { title: 'New expense' };

export default async function NewExpensePage() {
  await requireSection({ module: 'finance', anyOf: ['finance.post'] });
  return (
    <Suspense>
      <PostingFormScreen mode="expense" />
    </Suspense>
  );
}
