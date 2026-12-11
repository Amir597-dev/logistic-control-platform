import type { ReactNode } from 'react';

import { LockIcon, MapPinIcon } from '../icons';
import styles from './auth.module.css';

/**
 * Shared frame of the sign-in and change-password pages (approved login
 * template): cobalt brand panel and the form area with the security notice.
 */
export function AuthLayout({ children }: { readonly children: ReactNode }) {
  return (
    <div className={styles.layout}>
      <section className={styles.brand} aria-label="Sora General Logistics Control System">
        <div className={styles.brandContent}>
          <p className={styles.brandTitle}>Sora General Logistics Control System</p>
          <p className={styles.brandSubtitle}>Internal Operations Platform</p>
          <div className={styles.route} aria-hidden="true">
            <MapPinIcon size={44} />
            <span className={styles.routeLine} />
            <span className={styles.routeStop} />
            <span className={styles.routeLine} />
            <span className={styles.routeStop} />
            <span className={styles.routeLine} />
            <MapPinIcon size={44} />
          </div>
          <p className={styles.brandTagline}>Secure control of orders, operations and finance.</p>
        </div>
      </section>

      <main className={styles.formArea}>
        <div className={styles.formWrapper}>{children}</div>

        <footer className={styles.footer}>
          <p className={styles.footerNotice}>
            <LockIcon size={22} />
            Authorized employees only
          </p>
          <p className={styles.footerMeta}>Secure session · Activity audited</p>
        </footer>
      </main>
    </div>
  );
}
