'use client';

import {
  ADMIN_EVENT_AREA_LABELS,
  ADMIN_EVENT_AREAS,
  AdminDashboardSchema,
  type ServiceState,
} from '@lcs/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useId } from 'react';

import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
  CoinsIcon,
  ContainerIcon,
  ExternalLinkIcon,
  FileIcon,
  LayersIcon,
  LockIcon,
  PlusIcon,
  UserIcon,
  UsersIcon,
} from '../../../components/icons';
import { DateRangeButton } from '../../../components/records/filters/date-range-button';
import { Notice } from '../../../components/records/notice';
import { describeApiError } from '../../../lib/api/form-errors';
import { formatDateTime } from '../../../lib/format';
import { useHasPermission } from '../../../lib/session/session-provider';
import { DASHBOARDS_API, share } from '../reports/report-display';
import {
  ActionCenter,
  ActivityStrip,
  DashboardHeader,
  FilterSelect,
  StatCard,
  useParamValue,
  usePeriod,
  useReport,
} from '../reports/report-parts';
import styles from '../reports/reports.module.css';
import { ScrollArea } from '../../../components/records/scroll-area';

const SERVICE_CLASS: Readonly<Record<ServiceState, string>> = {
  OPERATIONAL: 'status-completed',
  DEGRADED: 'status-warning',
  DOWN: 'status-danger',
};
const SERVICE_LABEL: Readonly<Record<ServiceState, string>> = {
  OPERATIONAL: 'Operational',
  DEGRADED: 'Degraded',
  DOWN: 'Down',
};
const BAR_CLASSES = [
  'color_PROCESSING',
  'color_GOODS_IN_FREEZONE',
  'color_COMPLETED',
  'color_PENDING',
] as const;

/**
 * Admin dashboard (approved template): users by department, sign-in risks
 * (locked accounts, temporary passwords, inactive users), system services
 * from the readiness checks and the report worker, governance figures and the
 * audit trail. There is no approval workflow for permission changes nor
 * periodic access reviews in the approved scope, so those items are not
 * shown (ADR 0010).
 */
export function AdminDashboard({ switcher }: { readonly switcher: ReactNode }) {
  const ids = { department: useId(), area: useId() };
  const canManageUsers = useHasPermission('users.manage');
  const canSeeUsers = useHasPermission('users.view');
  const period = usePeriod('today');
  const [departmentId, setDepartment] = useParamValue('departmentId');
  const [area, setArea] = useParamValue('area');
  const query = useReport(
    `${DASHBOARDS_API}/admin`,
    { ...period.api, departmentId: departmentId || undefined, area: area || undefined },
    AdminDashboardSchema,
  );
  const data = query.data;
  const users = data?.users ?? null;
  const largestDepartment = Math.max(
    1,
    ...(users?.byDepartment.map((item) => item.activeUsers) ?? []),
  );

  return (
    <div className="page-container">
      <DashboardHeader
        title="Admin Dashboard"
        subtitle="Control access, monitor audit activity and protect system integrity."
        generatedAt={data?.generatedAt}
        refreshing={query.isFetching}
        onRefresh={() => {
          void query.refetch();
        }}
        action={
          canManageUsers ? (
            <Link href="/admin/users" className="button button-primary">
              <PlusIcon size={22} />
              Manage users
            </Link>
          ) : null
        }
        switcher={switcher}
      />

      <section className={`panel ${styles.filterBar}`} aria-label="Dashboard filters">
        <div className={styles.filterField}>
          <span className="form-label">Date</span>
          <DateRangeButton value={period.range} onChange={period.set} subject="Audit period" />
        </div>
        {users ? (
          <FilterSelect
            id={ids.department}
            label="Department"
            value={departmentId}
            onChange={setDepartment}
            anyLabel="All departments"
            options={users.byDepartment.map((item) => ({
              value: item.departmentId,
              label: item.name,
            }))}
          />
        ) : null}
        <div className={styles.filterField}>
          <label className="form-label" htmlFor={ids.area}>
            Event
          </label>
          <select
            id={ids.area}
            className={styles.select}
            value={area || 'all'}
            onChange={(event) => {
              setArea(event.target.value === 'all' ? null : event.target.value);
            }}
          >
            {ADMIN_EVENT_AREAS.map((value) => (
              <option key={value} value={value}>
                {ADMIN_EVENT_AREA_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
      </section>

      <Notice
        message={
          query.error
            ? {
                tone: 'error',
                text: describeApiError(query.error, 'The dashboard could not be loaded'),
              }
            : null
        }
      />

      <div className={styles.cards}>
        {users ? (
          <StatCard icon={<UsersIcon size={28} />} label="Active users" value={users.active} />
        ) : null}
        {data?.departments !== null && data?.departments !== undefined ? (
          <StatCard
            icon={<LayersIcon size={28} />}
            label="Configured roles"
            value={data.departments}
            caption="Active departments"
          />
        ) : null}
        {data?.auditEvents !== null && data?.auditEvents !== undefined ? (
          <StatCard
            icon={<FileIcon size={28} />}
            label="Audit events in period"
            value={data.auditEvents}
          />
        ) : null}
        <StatCard
          icon={<AlertTriangleIcon size={28} />}
          label="System exceptions"
          value={data?.systemExceptions ?? '—'}
          tone={data && data.systemExceptions > 0 ? 'danger' : undefined}
        />
      </div>

      <div className={styles.splitEven}>
        {users ? (
          <section className={`panel ${styles.section}`} aria-labelledby="access-heading">
            <div className={styles.sectionHeader}>
              <h2 id="access-heading" className={styles.sectionTitle}>
                <LayersIcon size={28} />
                Access overview
              </h2>
              <Link href="/admin/user-roles" className={styles.sectionLink}>
                Open access control
                <ExternalLinkIcon size={18} />
              </Link>
            </div>
            <ul className={styles.bars} aria-label="Active users by department">
              {users.byDepartment.map((item, index) => (
                <li key={item.departmentId} className={styles.barRow}>
                  <span className={styles.barLabel}>
                    <span
                      className={`${styles.dot} ${styles[BAR_CLASSES[index % BAR_CLASSES.length] ?? ''] ?? ''}`}
                      aria-hidden="true"
                    />
                    {item.name}
                  </span>
                  <span className={styles.track} aria-hidden="true">
                    <span
                      className={`${styles.fill} ${styles[BAR_CLASSES[index % BAR_CLASSES.length] ?? ''] ?? ''}`}
                      style={{ width: `${String(share(item.activeUsers, largestDepartment))}%` }}
                    />
                  </span>
                  <span className={styles.barValue}>{item.activeUsers}</span>
                </li>
              ))}
            </ul>
            <div className={styles.splitBar}>
              <span className={styles.splitIncomplete} style={{ width: '100%' }}>
                Active users: {users.active}
              </span>
            </div>
            <ul className={`${styles.factList} ${styles.spaced}`}>
              <li>
                <span>
                  <ClockIcon size={22} />
                  Active sessions
                </span>
                <strong>{users.activeSessions}</strong>
              </li>
              <li>
                <span>
                  <UserIcon size={22} />
                  Disabled accounts
                </span>
                <strong>{users.disabled}</strong>
              </li>
              <li>
                <span>
                  <LockIcon size={22} />
                  Temporary passwords pending
                </span>
                <strong>{users.temporaryPasswords}</strong>
              </li>
            </ul>
          </section>
        ) : null}
        <ActionCenter
          title="Admin action center"
          actions={data?.actions ?? []}
          noun={['item needs review', 'items need review']}
        />
      </div>

      <div className={`${styles.splitThree} ${styles.spaced}`}>
        {users ? (
          <section className={`panel ${styles.section}`} aria-labelledby="users-heading">
            <h2 id="users-heading" className={styles.sectionTitle}>
              <UserIcon size={28} />
              User access
            </h2>
            <ScrollArea className={`${styles.tableScroll} ${styles.spaced}`}>
              <table className={`data-table ${styles.compactTable}`}>
                <thead>
                  <tr>
                    <th scope="col">User</th>
                    <th scope="col" className={styles.notMobile}>
                      Department
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col">Last sign-in</th>
                  </tr>
                </thead>
                <tbody>
                  {users.recent.map((user) => (
                    <tr key={user.id}>
                      <td>
                        {user.displayName}
                        <br />
                        <span className={styles.muted}>{user.username}</span>
                      </td>
                      <td className={styles.notMobile}>{user.department}</td>
                      <td>
                        <span
                          className={`status ${user.status === 'ACTIVE' ? 'status-completed' : 'status-danger'}`}
                        >
                          {user.status === 'ACTIVE' ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td>{user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Never'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollArea>
            {canSeeUsers ? (
              <Link href="/admin/users" className={`${styles.sectionLink} ${styles.spaced}`}>
                <ExternalLinkIcon size={18} />
                View all users
              </Link>
            ) : null}
          </section>
        ) : null}

        <section className={`panel ${styles.section}`} aria-labelledby="services-heading">
          <h2 id="services-heading" className={styles.sectionTitle}>
            <LayersIcon size={28} />
            System services
          </h2>
          {data ? (
            <ul className={`${styles.serviceList} ${styles.spaced}`}>
              {(
                [
                  ['Database', data.services.database, <ContainerIcon key="db" size={22} />],
                  ['Migrations', data.services.migrations, <CheckCircleIcon key="mg" size={22} />],
                  ['Document storage', data.services.storage, <FileIcon key="st" size={22} />],
                  ['Report worker', data.services.reportWorker, <ClockIcon key="rw" size={22} />],
                ] as const
              ).map(([label, state, icon]) => (
                <li key={label}>
                  <span>
                    {icon}
                    {label}
                  </span>
                  <span className={`status ${SERVICE_CLASS[state]}`}>{SERVICE_LABEL[state]}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {data ? (
            <p className={`${styles.muted} ${styles.spaced}`}>
              Report exports: {data.exports.waiting} in progress, {data.exports.failedLastDay}{' '}
              failed in the last 24 hours.
            </p>
          ) : null}
        </section>

        <section className={`panel ${styles.section}`} aria-labelledby="governance-heading">
          <h2 id="governance-heading" className={styles.sectionTitle}>
            <LayersIcon size={28} />
            Governance configuration
          </h2>
          {data ? (
            <ul className={`${styles.factList} ${styles.spaced}`}>
              <li>
                <span>
                  <UsersIcon size={22} />
                  Departments
                </span>
                <strong>{data.governance.departments}</strong>
              </li>
              <li>
                <span>
                  <LockIcon size={22} />
                  Permission codes
                </span>
                <strong>{data.governance.permissionCodes}</strong>
              </li>
              <li>
                <span>
                  <CoinsIcon size={22} />
                  Currencies
                </span>
                <strong>{data.governance.currencies.join(' / ')}</strong>
              </li>
              <li>
                <span>
                  <FileIcon size={22} />
                  Required document
                </span>
                <strong>{data.governance.requiredDocument}</strong>
              </li>
              <li>
                <span>
                  <ContainerIcon size={22} />
                  Order states
                </span>
                <strong>{data.governance.orderStates}</strong>
              </li>
            </ul>
          ) : null}
        </section>
      </div>

      {data?.auditEvents !== null && data?.auditEvents !== undefined ? (
        <div className={styles.spaced}>
          <ActivityStrip title="Recent audit activity" items={data.activity} />
        </div>
      ) : null}
    </div>
  );
}
