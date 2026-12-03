import { redirect } from 'next/navigation';

import styles from '../../components/auth/auth.module.css';
import { AuthLayout } from '../../components/auth/auth-layout';
import { getServerSession } from '../../lib/api/server';
import { safeNextPath } from '../../lib/navigation';
import { LoginForm } from './login-form';

export const metadata = { title: 'Sign in' };

interface LoginPageProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Sign-in page (approved template: desktop, tablet and mobile). Visitors who
 * already have a valid session go straight to their destination.
 */
export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const nextPath = safeNextPath(firstValue(params.next));

  const session = await getServerSession();
  if (session) redirect(session.user.mustChangePassword ? '/change-password' : nextPath);

  return (
    <AuthLayout>
      <h1 className={styles.heading}>Welcome back</h1>
      <p className={styles.intro}>Sign in to continue to the logistics control workspace.</p>
      <LoginForm nextPath={nextPath} notice={noticeFor(firstValue(params.reason))} />
      <p className={styles.help}>Need help signing in? Contact your system administrator.</p>
    </AuthLayout>
  );
}

function noticeFor(reason: string | undefined): string | undefined {
  switch (reason) {
    case 'session-expired':
      return 'Your session has ended. Sign in again to continue.';
    case 'signed-out':
      return 'You have signed out.';
    default:
      return undefined;
  }
}
