'use client';

import styles from '../../../../components/records/records.module.css';
import { useHasPermission } from '../../../../lib/session/session-provider';
import { BankAccountsPanel } from './bank-accounts-panel';
import { CompanyProfilePanel } from './company-profile-panel';

/** Client "Setup > Company Detail": the profile and the company's bank accounts. */
export function CompanyScreen() {
  const canManage = useHasPermission('company.manage');
  return (
    <div className={styles.workspace}>
      <CompanyProfilePanel canManage={canManage} />
      <BankAccountsPanel canManage={canManage} />
    </div>
  );
}
