import { redirect } from 'next/navigation';

import styles from '../../components/auth/auth.module.css';
import { AuthLayout } from '../../components/auth/auth-layout';
import { getServerSession } from '../../lib/api/server';
import { ChangePasswordForm } from './change-password-form';

export const metadata = { title: 'Change password' };

/**
 * Change-password page. Users created by an administrator (including the
 * first administrator) sign in with a temporary password and are sent here
 * before they can use the application; the API refuses every other request
 * until the password is replaced. Signed-in users may also open it directly.
 */
export default async function ChangePasswordPage() {
  const session = await getServerSession();
  if (!session) redirect('/login');

  const required = session.user.mustChangePassword;

  return (
    <AuthLayout>
      <h1 className={styles.heading}>{required ? 'Set a new password' : 'Change password'}</h1>
      <p className={styles.intro}>
        {required
          ? 'Your account uses a temporary password. Choose your own password to continue.'
          : 'Enter your current password and choose a new one.'}
      </p>
      <p className={styles.account}>
        Signed in as <strong>{session.user.displayName}</strong> ({session.user.username})
      </p>
      <ChangePasswordForm
        csrfToken={session.csrfToken}
        username={session.user.username}
        required={required}
      />
    </AuthLayout>
  );
}
