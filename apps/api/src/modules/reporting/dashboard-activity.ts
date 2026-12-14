import type { DashboardActivity, PermissionCode } from '@lcs/contracts';

import type { DbClient, Prisma } from '../../lib/prisma.js';

/**
 * Recent audit events as the dashboards show them (ADR 0010): an area, a
 * short title naming the record by its business number, the time and the
 * actor; never the before / after values. Each record type is shown only to
 * users who may view such records (the admin dashboard needs audit.view).
 */
interface EntityRule {
  readonly area: string;
  /** View permission needed to see these events outside the audit log; null: anyone on the dashboard. */
  readonly permission: PermissionCode | null;
  readonly href: ((id: string) => string) | null;
}

export const ACTIVITY_ENTITIES: Readonly<Record<string, EntityRule>> = {
  order: { area: 'Orders', permission: 'orders.view', href: (id) => `/orders/${id}` },
  operation: {
    area: 'Operations',
    permission: 'operations.view',
    href: (id) => `/operations/${id}`,
  },
  waybill: { area: 'Waybills', permission: 'waybills.view', href: (id) => `/waybills/${id}` },
  'ledger-transaction': {
    area: 'Finance',
    permission: 'finance.view',
    href: (id) => `/finance/ledger/${id}`,
  },
  invoice: {
    area: 'Finance',
    permission: 'invoices.view',
    href: (id) => `/finance/invoices/${id}`,
  },
  'exchange-rate': { area: 'Finance', permission: 'exchange-rates.view', href: null },
  'report-export': {
    area: 'Reports',
    permission: null,
    href: (id) => `/reports/generated?selected=${id}`,
  },
  report: { area: 'Reports', permission: null, href: null },
  user: { area: 'Admin', permission: 'users.view', href: null },
  department: { area: 'Admin', permission: 'departments.view', href: null },
  customer: { area: 'Master data', permission: 'customers.view', href: null },
  employee: { area: 'Master data', permission: 'employees.view', href: null },
  agent: { area: 'Master data', permission: 'agents.view', href: null },
  'expense-type': { area: 'Master data', permission: 'expense-types.view', href: null },
  company: { area: 'Admin', permission: 'company.view', href: null },
  'bank-account': { area: 'Admin', permission: 'company.view', href: null },
  'order-charge-rate': { area: 'Finance', permission: 'charge-rates.view', href: null },
  system: { area: 'System', permission: null, href: null },
};

const VERBS: Readonly<Record<string, string>> = {
  'waybill.created': 'committed',
  'operation.created': 'posted',
  'auth.login.succeeded': 'signed in',
  'auth.login.failed': 'sign-in failed',
  'auth.login.blocked': 'sign-in blocked',
  'auth.logout': 'signed out',
  'auth.password.changed': 'changed the password',
  'auth.password.change_failed': 'password change failed',
  'department.permissions.updated': 'role updated',
  'report.export.completed': 'export ready',
  'report.printed': 'Report printed',
  'invoice.pdf.generated': 'PDF generated',
  'ledger.reversal.posted': 'reversal posted',
  'system.reference-data.synchronized': 'Reference data synchronised',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Entity types whose events the user may see on an operations or finance dashboard. */
export function visibleEntityTypes(
  candidates: readonly string[],
  permissions: ReadonlySet<PermissionCode>,
): string[] {
  return candidates.filter((type) => {
    const rule = ACTIVITY_ENTITIES[type];
    return rule !== undefined && (rule.permission === null || permissions.has(rule.permission));
  });
}

function verbOf(action: string, entityType: string): string {
  const known = VERBS[action];
  if (known) return known;
  const withoutEntity = action.startsWith(`${entityType}.`)
    ? action.slice(entityType.length + 1)
    : action.split('.').slice(1).join('.');
  return withoutEntity.replace(/[._-]+/g, ' ');
}

async function referencesFor(
  db: DbClient,
  events: readonly { entityType: string; entityId: string | null }[],
): Promise<Map<string, string>> {
  const idsOf = (type: string) => [
    ...new Set(
      events
        .filter((event) => event.entityType === type && event.entityId && UUID.test(event.entityId))
        .map((event) => event.entityId as string),
    ),
  ];
  const result = new Map<string, string>();
  const add = (rows: readonly { id: string }[], label: (row: never) => string) => {
    for (const row of rows) result.set(row.id, label(row as never));
  };
  const [
    orders,
    operations,
    waybills,
    entries,
    invoices,
    exports,
    users,
    customers,
    employees,
    agents,
    departments,
  ] = await Promise.all([
    db.order.findMany({
      where: { id: { in: idsOf('order') } },
      select: { id: true, orderNumber: true },
    }),
    db.operation.findMany({
      where: { id: { in: idsOf('operation') } },
      select: { id: true, fileNumber: true },
    }),
    db.waybill.findMany({
      where: { id: { in: idsOf('waybill') } },
      select: { id: true, waybillNumber: true },
    }),
    db.ledgerTransaction.findMany({
      where: { id: { in: idsOf('ledger-transaction') } },
      select: { id: true, number: true },
    }),
    db.invoice.findMany({
      where: { id: { in: idsOf('invoice') } },
      select: { id: true, number: true },
    }),
    db.reportExport.findMany({
      where: { id: { in: idsOf('report-export') } },
      select: { id: true, number: true },
    }),
    db.user.findMany({
      where: { id: { in: idsOf('user') } },
      select: { id: true, username: true },
    }),
    db.customer.findMany({
      where: { id: { in: idsOf('customer') } },
      select: { id: true, code: true },
    }),
    db.employee.findMany({
      where: { id: { in: idsOf('employee') } },
      select: { id: true, code: true },
    }),
    db.agent.findMany({ where: { id: { in: idsOf('agent') } }, select: { id: true, code: true } }),
    db.department.findMany({
      where: { id: { in: idsOf('department') } },
      select: { id: true, name: true },
    }),
  ]);
  add(orders, (row: { orderNumber: string }) => row.orderNumber);
  add(operations, (row: { fileNumber: string }) => row.fileNumber);
  add(waybills, (row: { waybillNumber: string }) => row.waybillNumber);
  add(entries, (row: { number: string }) => row.number);
  add(invoices, (row: { number: string }) => row.number);
  add(exports, (row: { number: string }) => row.number);
  add(users, (row: { username: string }) => row.username);
  add(customers, (row: { code: string }) => row.code);
  add(employees, (row: { code: string }) => row.code);
  add(agents, (row: { code: string }) => row.code);
  add(departments, (row: { name: string }) => row.name);
  return result;
}

/** The latest events matching `where`, newest first. */
export async function loadActivity(
  db: DbClient,
  where: Prisma.AuditEventWhereInput,
  take: number,
): Promise<DashboardActivity[]> {
  const events = await db.auditEvent.findMany({
    where,
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    take,
    select: {
      id: true,
      action: true,
      entityType: true,
      entityId: true,
      occurredAt: true,
      actorUsername: true,
      metadata: true,
    },
  });
  const references = await referencesFor(db, events);
  return events.map((event) => {
    const rule = ACTIVITY_ENTITIES[event.entityType];
    const verb = verbOf(event.action, event.entityType);
    const metadata = (event.metadata ?? {}) as Record<string, unknown>;
    const reference =
      (event.entityId ? references.get(event.entityId) : undefined) ??
      (typeof metadata.currency === 'string' ? `${metadata.currency} rate` : undefined);
    const title = reference
      ? `${reference} ${verb}`
      : `${verb.charAt(0).toUpperCase()}${verb.slice(1)}`;
    return {
      id: event.id,
      action: event.action,
      title,
      entityType: event.entityType,
      href:
        rule?.href && event.entityId && UUID.test(event.entityId) && references.has(event.entityId)
          ? rule.href(event.entityId)
          : null,
      occurredAt: event.occurredAt.toISOString(),
      actor: event.actorUsername,
      area: rule?.area ?? 'System',
    };
  });
}
