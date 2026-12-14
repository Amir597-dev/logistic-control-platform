import { Suspense } from 'react';

import { requireSection } from '../../../../../lib/session/require-section';
import { InvoiceEditorScreen } from '../../invoice-editor-screen';

export const metadata = { title: 'New invoice' };

export default async function NewInvoicePage() {
  await requireSection({ module: 'finance', anyOf: ['invoices.manage'] });
  return (
    <Suspense>
      <InvoiceEditorScreen />
    </Suspense>
  );
}
