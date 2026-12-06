import Link from 'next/link';

export const metadata = { title: 'No access' };

/** Shown when a page needs a permission the user's department does not have. */
export default function ForbiddenPage() {
  return (
    <div className="page-container">
      <h1>No access</h1>
      <p className="helper-text" style={{ marginTop: 'var(--space-3)', maxWidth: 640 }}>
        Your department does not have permission to open this page. If you need it for your work,
        ask an administrator to grant the permission on the User roles screen.
      </p>
      <p style={{ marginTop: 'var(--space-6)' }}>
        <Link href="/" className="button button-secondary">
          Back to the dashboard
        </Link>
      </p>
    </div>
  );
}
