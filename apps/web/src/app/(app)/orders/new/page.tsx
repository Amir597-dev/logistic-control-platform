import { requireSection } from '../../../../lib/session/require-section';
import { OrderFormScreen } from '../order-form-screen';

export const metadata = { title: 'New order' };

export default async function NewOrderPage() {
  await requireSection({ module: 'orders', anyOf: ['orders.manage'] });
  return <OrderFormScreen />;
}
