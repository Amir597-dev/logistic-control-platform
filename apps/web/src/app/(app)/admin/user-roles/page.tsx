import { requireSection } from '../../../../lib/session/require-section';
import { UserRolesScreen } from './user-roles-screen';

export const metadata = { title: 'User roles' };

export default async function UserRolesPage() {
  await requireSection({ anyOf: ['department-permissions.manage', 'departments.view'] });
  return <UserRolesScreen />;
}
