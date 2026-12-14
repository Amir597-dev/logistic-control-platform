import {
  type AdminDashboard,
  type AdminDashboardQuery,
  type AdminEventArea,
  CURRENCIES,
  type DashboardAction,
  type FinanceDashboard,
  type FinanceDashboardQuery,
  INACTIVE_USER_DAYS,
  type LedgerAccountType,
  type NegativeBalance,
  type OperationsDashboard,
  type OperationsDashboardQuery,
  ORDER_STATUSES,
  PERMISSION_CODES,
  type QueueItem,
  type RecentTransaction,
  type ServiceState,
  STALE_ORDER_HOURS,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { businessDayStart, dateOnlyFromDb } from '../../lib/dates.js';
import { type DbClient, Prisma, type PrismaClient } from '../../lib/prisma.js';
import { entryTypeLabel, totalBalance } from '../finance/index.js';
import type { HealthService } from '../health/index.js';
import type { LoginThrottleService } from '../identity/index.js';
import type { ExchangeRateService } from '../master-data/index.js';
import { loadActivity, visibleEntityTypes } from './dashboard-activity.js';
import { classificationTotals, loadOrderFacts, type OrderFact } from './order-facts.js';
import { dateRangeSql, EFFECTIVE_KIND, money, SIGNED_USD } from './report-sql.js';
import { expensesInPeriod, orderFilterSql } from './report-queries.js';

interface DashboardServiceDeps {
  readonly prisma: PrismaClient;
  readonly clock: Clock;
  readonly health: HealthService;
  readonly throttle: LoginThrottleService;
  readonly exchangeRates: ExchangeRateService;
}

const QUEUE_SIZE = 8;
const ACTIVITY_SIZE = 5;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** A queued export waiting longer than this means the report worker is not keeping up. */
const STALLED_EXPORT_MS = 5 * 60 * 1000;

function instantRange(range: {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}) {
  return {
    ...(range.from ? { gte: businessDayStart(range.from) } : {}),
    ...(range.to ? { lt: businessDayStart(range.to) } : {}),
  };
}

function hasRange(range: { readonly from?: string | undefined; readonly to?: string | undefined }) {
  return Boolean(range.from || range.to);
}

function severity(count: number, level: 'high' | 'medium'): DashboardAction['severity'] {
  return count > 0 ? level : 'ok';
}

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** The next step of an incomplete order (operational queue). */
export function nextActionOf(fact: OrderFact): Pick<QueueItem, 'nextAction' | 'nextActionLabel'> {
  if (fact.status === 'PENDING') {
    return { nextAction: 'CREATE_FIRST_OPERATION', nextActionLabel: 'Create first operation' };
  }
  const { progress } = fact;
  const planned = Number(progress.planned);
  if (
    progress.shipmentType === 'CONTAINER' &&
    fact.recordedContainers < planned &&
    fact.unshippedRecorded === 0
  ) {
    return {
      nextAction: 'RECORD_CONTAINERS',
      nextActionLabel: `Record containers (${String(fact.recordedContainers)} of ${progress.planned})`,
    };
  }
  if (progress.waybilled === '0') {
    return { nextAction: 'CREATE_WAYBILL', nextActionLabel: 'Create waybill' };
  }
  const unit = progress.shipmentType === 'BULK' ? ` ${progress.bulkUnit ?? ''}`.trimEnd() : '';
  return {
    nextAction: 'CREATE_REMAINING_WAYBILL',
    nextActionLabel: `Create remaining waybill (${progress.remaining} of ${progress.planned}${unit} left)`,
  };
}

/**
 * Role dashboards on the home page (approved "Role-Specific Dashboards"
 * templates; ADR 0010). Every figure is derived from committed records; each
 * panel is returned only when the user may view its records.
 */
export class DashboardService {
  constructor(private readonly deps: DashboardServiceDeps) {}

  // -------------------------------------------------------------------------
  // Operations
  // -------------------------------------------------------------------------

  async operations(
    query: OperationsDashboardQuery,
    context: CommandContext,
  ): Promise<OperationsDashboard> {
    const { prisma, clock } = this.deps;
    const now = clock.now();
    const can = (code: Parameters<typeof context.permissions.has>[0]) =>
      context.permissions.has(code);
    const ownerId =
      query.owner === 'me' ? context.actor.id : query.owner === 'all' ? undefined : query.owner;
    const where = Prisma.sql`${orderFilterSql(query)}
      ${ownerId ? Prisma.sql`AND o."created_by_user_id" = ${ownerId}::uuid` : Prisma.empty}`;
    const incompleteWhere = Prisma.sql`${where} AND o."status" <> 'COMPLETED'`;
    const actions: DashboardAction[] = [];

    let orders: OperationsDashboard['orders'] = null;
    if (can('orders.view')) {
      const [totals, facts] = await Promise.all([
        classificationTotals(prisma, where),
        loadOrderFacts(prisma, {
          where: incompleteWhere,
          orderBy: Prisma.sql`o."order_date", o."order_number"`,
          limit: null,
        }),
      ]);
      const staleBefore = now.getTime() - STALE_ORDER_HOURS * HOUR_MS;
      const queue = facts.rows
        .map((fact) => ({
          orderId: fact.id,
          orderNumber: fact.orderNumber,
          customerName: fact.customer.name,
          status: fact.status,
          shipmentType: fact.shipmentType,
          priority:
            fact.lastActivityAt.getTime() < staleBefore ? ('HIGH' as const) : ('MEDIUM' as const),
          ...nextActionOf(fact),
          owner: fact.createdBy,
          lastActivityAt: fact.lastActivityAt.toISOString(),
        }))
        .sort(
          (a, b) =>
            (a.priority === b.priority ? 0 : a.priority === 'HIGH' ? -1 : 1) ||
            a.lastActivityAt.localeCompare(b.lastActivityAt),
        );
      const readyForWaybill = facts.rows.filter(
        (fact) =>
          (fact.status === 'PROCESSING' || fact.status === 'GOODS_IN_FREEZONE') &&
          fact.progress.waybilled === '0',
      ).length;
      const containersNotRecorded = facts.rows.filter(
        (fact) =>
          fact.shipmentType === 'CONTAINER' &&
          fact.recordedContainers < Number(fact.progress.planned),
      ).length;
      const stale = queue.filter((item) => item.priority === 'HIGH').length;
      orders = {
        totals,
        waitingFirstOperation: totals.byStatus.PENDING,
        readyForWaybill,
        partiallyShipped: totals.byStatus.PARTIALLY_SHIPPED,
        containersNotRecorded,
        queue: queue.slice(0, QUEUE_SIZE),
        queueTotal: queue.length,
      };
      actions.push(
        {
          key: 'stale-orders',
          count: stale,
          title: `${plural(stale, 'order', 'orders')} without activity for over ${String(STALE_ORDER_HOURS)} hours`,
          description: 'Listed first in the operational queue as High priority.',
          severity: severity(stale, 'high'),
          href: null,
        },
        {
          key: 'waiting-first-operation',
          count: totals.byStatus.PENDING,
          title: `${plural(totals.byStatus.PENDING, 'order', 'orders')} waiting for the first operation`,
          description: 'Post the first operation to start fulfilment.',
          severity: severity(totals.byStatus.PENDING, 'medium'),
          href: '/orders?status=PENDING',
        },
        {
          key: 'ready-for-waybill',
          count: readyForWaybill,
          title: `${plural(readyForWaybill, 'order', 'orders')} ready for a first waybill`,
          description: 'Processing or Goods in Freezone with nothing shipped yet.',
          severity: severity(readyForWaybill, 'medium'),
          href: '/waybills/new',
        },
        {
          key: 'partially-shipped',
          count: totals.byStatus.PARTIALLY_SHIPPED,
          title: `${plural(totals.byStatus.PARTIALLY_SHIPPED, 'partially shipped order needs', 'partially shipped orders need')} the remaining waybill`,
          description: 'Create the remaining waybill(s) to complete the shipment.',
          severity: severity(totals.byStatus.PARTIALLY_SHIPPED, 'medium'),
          href: '/orders?status=PARTIALLY_SHIPPED',
        },
        {
          key: 'containers-not-recorded',
          count: containersNotRecorded,
          title: `${plural(containersNotRecorded, 'container order has', 'container orders have')} planned containers not yet recorded`,
          description: 'Record container numbers, seals and weights on the order.',
          severity: severity(containersNotRecorded, 'medium'),
          href: null,
        },
      );
    }

    let operations: OperationsDashboard['operations'] = null;
    if (can('operations.view')) {
      const rows = await prisma.$queryRaw<{ active: number; complete: number }[]>`
        SELECT COUNT(*)::int AS "active",
          COUNT(*) FILTER (WHERE (
            SELECT COUNT(DISTINCT d."category") FROM "operation_documents" d
            WHERE d."operation_id" = op."id" AND d."replaced_at" IS NULL
              AND d."category" <> 'INVOICE_ATTACHMENT'
          ) = 3)::int AS "complete"
        FROM "operations" op JOIN "orders" o ON o."id" = op."order_id"
        WHERE TRUE ${incompleteWhere}`;
      const active = rows[0]?.active ?? 0;
      const complete = rows[0]?.complete ?? 0;
      operations = { active, allDocuments: complete, missingOptional: active - complete };
      actions.push({
        key: 'optional-documents',
        count: active - complete,
        title: `${plural(active - complete, 'operation lacks', 'operations lack')} optional documents`,
        description:
          'Commercial Invoice, Packing List or Certificate of Origin not uploaded (the Invoice Attachment is required at posting).',
        severity: severity(active - complete, 'medium'),
        href: '/operations',
      });
    }

    const owners = can('orders.view')
      ? await prisma.user.findMany({
          where: { createdOrders: { some: {} } },
          select: { id: true, displayName: true },
          orderBy: { displayName: 'asc' },
          take: 100,
        })
      : [];

    const entityTypes = visibleEntityTypes(['order', 'operation', 'waybill'], context.permissions);
    const activity =
      entityTypes.length > 0
        ? await loadActivity(prisma, { entityType: { in: entityTypes } }, ACTIVITY_SIZE)
        : [];

    return {
      orders,
      operations,
      actions,
      activity,
      owners,
      owner: query.owner,
      generatedAt: now.toISOString(),
    };
  }

  // -------------------------------------------------------------------------
  // Finance
  // -------------------------------------------------------------------------

  async finance(query: FinanceDashboardQuery, context: CommandContext): Promise<FinanceDashboard> {
    const { prisma, clock } = this.deps;
    const can = (code: Parameters<typeof context.permissions.has>[0]) =>
      context.permissions.has(code);
    const actions: DashboardAction[] = [];

    let ledger: FinanceDashboard['ledger'] = null;
    if (can('finance.view')) {
      const accountFilter = query.accountType ? { accountType: query.accountType } : {};
      const postedWindow = hasRange(query) ? { postedAt: instantRange(query) } : {};
      const [
        customers,
        employees,
        posted,
        reversals,
        customerExpenses,
        employeeExpenses,
        negative,
        recent,
      ] = await Promise.all([
        totalBalance(prisma, 'CUSTOMER'),
        totalBalance(prisma, 'EMPLOYEE'),
        prisma.ledgerTransaction.aggregate({
          where: { kind: { not: 'REVERSAL' }, ...accountFilter, ...postedWindow },
          _sum: { amountUsd: true },
          _count: true,
        }),
        prisma.ledgerTransaction.count({
          where: { kind: 'REVERSAL', ...accountFilter, ...postedWindow },
        }),
        expensesInPeriod(prisma, 'CUSTOMER', query),
        expensesInPeriod(prisma, 'EMPLOYEE', query),
        negativeBalances(prisma, query.accountType),
        recentTransactions(prisma, query.accountType),
      ]);
      ledger = {
        customerBalancesUsd: customers.totalUsd,
        employeeBalancesUsd: employees.totalUsd,
        customerAccounts: customers.accounts,
        employeeAccounts: employees.accounts,
        postedUsd: money(posted._sum.amountUsd),
        postedCount: posted._count,
        customerExpensesUsd: customerExpenses,
        employeeExpensesUsd: employeeExpenses,
        reversals,
        negativeBalances: negative,
        recent,
      };
      actions.push(
        {
          key: 'negative-balances',
          count: negative.length,
          title: `${plural(negative.length, 'account has', 'accounts have')} a negative balance`,
          description: 'Listed below; open the transaction report to review each one.',
          severity: severity(negative.length, 'high'),
          href: null,
        },
        {
          key: 'reversals',
          count: reversals,
          title: `${plural(reversals, 'reversal', 'reversals')} posted in the period`,
          description: 'Check the reason and the balance effect of each reversal.',
          severity: severity(reversals, 'medium'),
          href: `/finance/ledger?kind=REVERSAL${query.from ? `&from=${query.from}` : ''}${query.to ? `&to=${previousDay(query.to)}` : ''}`,
        },
      );
    }

    let invoices: FinanceDashboard['invoices'] = null;
    if (can('invoices.view')) {
      const issuedWindow = hasRange(query)
        ? {
            issueDate: {
              ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
              ...(query.to ? { lt: new Date(`${query.to}T00:00:00.000Z`) } : {}),
            },
          }
        : {};
      const [issued, open, paid] = await Promise.all([
        prisma.invoice.aggregate({
          where: { status: { not: 'CANCELLED' }, ...issuedWindow },
          _sum: { totalUsd: true },
          _count: true,
        }),
        prisma.invoice.findMany({
          where: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } },
          select: { status: true, totalUsd: true, paidUsd: true },
        }),
        prisma.$queryRaw<{ total: Prisma.Decimal | null }[]>`
          SELECT SUM(${SIGNED_USD}) AS "total" FROM "ledger_transactions" lt
          LEFT JOIN "ledger_transactions" orig ON orig."id" = lt."reverses_id"
          WHERE ${EFFECTIVE_KIND} = 'INVOICE_PAYMENT'
            ${dateRangeSql(Prisma.sql`lt."transaction_date"`, query)}`,
      ]);
      const outstanding = open.reduce(
        (sum, invoice) => sum.plus(Prisma.Decimal.max(invoice.totalUsd.minus(invoice.paidUsd), 0)),
        new Prisma.Decimal(0),
      );
      const partiallyPaid = open.filter((invoice) => invoice.status === 'PARTIALLY_PAID').length;
      const unpaid = open.length - partiallyPaid;
      invoices = {
        issuedUsd: money(issued._sum.totalUsd),
        issuedCount: issued._count,
        outstandingUsd: money(outstanding),
        outstandingCount: open.length,
        paidUsd: money(paid[0]?.total),
        partiallyPaid,
        unpaid,
      };
      actions.unshift(
        {
          key: 'partially-paid',
          count: partiallyPaid,
          title: `${plural(partiallyPaid, 'invoice is', 'invoices are')} partially paid`,
          description: 'Follow up the outstanding amount with the customer.',
          severity: severity(partiallyPaid, 'medium'),
          href: '/finance/invoices?status=PARTIALLY_PAID',
        },
        {
          key: 'unpaid',
          count: unpaid,
          title: `${plural(unpaid, 'issued invoice has', 'issued invoices have')} no payment yet`,
          description: 'Issued invoices waiting for their first payment.',
          severity: severity(unpaid, 'medium'),
          href: '/finance/invoices?status=ISSUED',
        },
      );
    }

    let rates: FinanceDashboard['rates'] = null;
    if (can('exchange-rates.view')) {
      const current = await this.deps.exchangeRates.current();
      rates = [
        {
          currency: 'ETB',
          unitsPerUsd: current.rates.ETB?.unitsPerUsd ?? null,
          effectiveDate: current.rates.ETB?.effectiveDate ?? null,
        },
        {
          currency: 'DJF',
          unitsPerUsd: current.rates.DJF?.unitsPerUsd ?? null,
          effectiveDate: current.rates.DJF?.effectiveDate ?? null,
        },
        { currency: 'USD', unitsPerUsd: '1.00000000', effectiveDate: null },
      ];
    }

    const entityTypes = visibleEntityTypes(
      ['ledger-transaction', 'invoice', 'exchange-rate'],
      context.permissions,
    );
    const activity =
      entityTypes.length > 0
        ? await loadActivity(prisma, { entityType: { in: entityTypes } }, ACTIVITY_SIZE)
        : [];
    return { ledger, invoices, rates, actions, activity, generatedAt: clock.now().toISOString() };
  }

  // -------------------------------------------------------------------------
  // Admin
  // -------------------------------------------------------------------------

  async admin(query: AdminDashboardQuery, context: CommandContext): Promise<AdminDashboard> {
    const { prisma, clock, health, throttle } = this.deps;
    const now = clock.now();
    const can = (code: Parameters<typeof context.permissions.has>[0]) =>
      context.permissions.has(code);
    const departmentFilter = query.departmentId ? { departmentId: query.departmentId } : {};
    const actions: DashboardAction[] = [];

    let users: AdminDashboard['users'] = null;
    if (can('users.view')) {
      const cutoff = new Date(now.getTime() - INACTIVE_USER_DAYS * DAY_MS);
      const lockedNames = await throttle.lockedAccounts();
      const [active, disabled, temporary, inactive, locked, sessions, departments, recent] =
        await Promise.all([
          prisma.user.count({ where: { status: 'ACTIVE', ...departmentFilter } }),
          prisma.user.count({ where: { status: 'DISABLED', ...departmentFilter } }),
          prisma.user.count({
            where: { status: 'ACTIVE', mustChangePassword: true, ...departmentFilter },
          }),
          prisma.user.count({
            where: {
              status: 'ACTIVE',
              ...departmentFilter,
              OR: [
                { lastLoginAt: { lt: cutoff } },
                { lastLoginAt: null, createdAt: { lt: cutoff } },
              ],
            },
          }),
          lockedNames.length === 0
            ? Promise.resolve(0)
            : prisma.user.count({
                where: { usernameNormalized: { in: lockedNames }, ...departmentFilter },
              }),
          prisma.session.count({
            where: {
              revokedAt: null,
              idleExpiresAt: { gt: now },
              absoluteExpiresAt: { gt: now },
              user: { status: 'ACTIVE', ...departmentFilter },
            },
          }),
          prisma.department.findMany({
            where: {
              archivedAt: null,
              ...(query.departmentId ? { id: query.departmentId } : {}),
            },
            select: {
              id: true,
              name: true,
              _count: { select: { users: { where: { status: 'ACTIVE' } } } },
            },
            orderBy: { name: 'asc' },
          }),
          prisma.user.findMany({
            where: departmentFilter,
            select: {
              id: true,
              displayName: true,
              username: true,
              status: true,
              lastLoginAt: true,
              department: { select: { name: true } },
            },
            orderBy: [{ lastLoginAt: { sort: 'desc', nulls: 'last' } }, { displayName: 'asc' }],
            take: 5,
          }),
        ]);
      users = {
        active,
        disabled,
        temporaryPasswords: temporary,
        inactive,
        lockedOut: locked,
        activeSessions: sessions,
        byDepartment: departments.map((department) => ({
          departmentId: department.id,
          name: department.name,
          activeUsers: department._count.users,
        })),
        recent: recent.map((user) => ({
          id: user.id,
          displayName: user.displayName,
          username: user.username,
          department: user.department.name,
          status: user.status,
          lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
        })),
      };
      actions.push(
        {
          key: 'locked-out',
          count: locked,
          title: `${plural(locked, 'account is', 'accounts are')} locked by failed sign-ins`,
          description: 'Confirm with the user; a password reset clears the lockout.',
          severity: severity(locked, 'high'),
          href: '/admin/users',
        },
        {
          key: 'temporary-passwords',
          count: temporary,
          title: `${plural(temporary, 'user has', 'users have')} not replaced a temporary password`,
          description: 'They must change it at their next sign-in.',
          severity: severity(temporary, 'medium'),
          href: '/admin/users',
        },
        {
          key: 'inactive-users',
          count: inactive,
          title: `${plural(inactive, 'active user has', 'active users have')} not signed in for ${String(INACTIVE_USER_DAYS)} days`,
          description: 'Review whether the account is still needed and disable it if not.',
          severity: severity(inactive, 'medium'),
          href: '/admin/users',
        },
      );
    }

    const [departmentCount, auditEvents, exportStats, readiness] = await Promise.all([
      prisma.department.count({ where: { archivedAt: null } }),
      can('audit.view')
        ? prisma.auditEvent.count({
            where: hasRange(query) ? { occurredAt: instantRange(query) } : {},
          })
        : Promise.resolve(null),
      exportHealth(prisma, now),
      health.readiness(),
    ]);
    const state = (check: 'ok' | 'failed'): ServiceState =>
      check === 'ok' ? 'OPERATIONAL' : 'DOWN';
    const reportWorker: ServiceState =
      exportStats.stalled > 0 ? 'DOWN' : exportStats.failedLastDay > 0 ? 'DEGRADED' : 'OPERATIONAL';
    const services = {
      database: state(readiness.checks.database),
      migrations: state(readiness.checks.migrations),
      storage: state(readiness.checks.storage),
      reportWorker,
    };
    const servicesDown = Object.values(services).filter((value) => value === 'DOWN').length;
    actions.push({
      key: 'failed-exports',
      count: exportStats.failedLastDay,
      title: `${plural(exportStats.failedLastDay, 'report export', 'report exports')} failed in the last 24 hours`,
      description:
        exportStats.stalled > 0
          ? `${plural(exportStats.stalled, 'export is', 'exports are')} also waiting longer than expected.`
          : 'The requester can retry a failed export from Generated reports.',
      severity: severity(exportStats.failedLastDay + exportStats.stalled, 'high'),
      href: '/reports/generated?status=FAILED',
    });

    const activity = can('audit.view')
      ? await loadActivity(
          prisma,
          {
            ...(hasRange(query) ? { occurredAt: instantRange(query) } : {}),
            ...areaFilter(query.area),
          },
          ACTIVITY_SIZE,
        )
      : [];

    return {
      users,
      departments: can('departments.view') ? departmentCount : null,
      auditEvents,
      exports: exportStats,
      services,
      systemExceptions: exportStats.failedLastDay + exportStats.stalled + servicesDown,
      governance: {
        departments: departmentCount,
        permissionCodes: PERMISSION_CODES.length,
        currencies: [...CURRENCIES],
        requiredDocument: 'Invoice Attachment (PDF)',
        orderStates: ORDER_STATUSES.length,
      },
      actions,
      activity,
      generatedAt: now.toISOString(),
    };
  }
}

function previousDay(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

const AREA_PREFIXES: Readonly<Record<Exclude<AdminEventArea, 'all'>, readonly string[]>> = {
  access: ['auth.', 'user.sessions.'],
  users: ['user.', 'department.'],
  records: ['order.', 'operation.', 'waybill.'],
  finance: ['ledger.', 'invoice.', 'exchange-rate.', 'order-charge-rate.'],
  reports: ['report.'],
};

function areaFilter(area: AdminEventArea): Prisma.AuditEventWhereInput {
  if (area === 'all') return {};
  return { OR: AREA_PREFIXES[area].map((prefix) => ({ action: { startsWith: prefix } })) };
}

/** Export queue health for the Report worker service line. */
async function exportHealth(db: DbClient, now: Date) {
  const [failedLastDay, waiting, stalled] = await Promise.all([
    db.reportExport.count({
      where: { status: 'FAILED', failedAt: { gte: new Date(now.getTime() - DAY_MS) } },
    }),
    db.reportExport.count({ where: { status: { in: ['QUEUED', 'RUNNING'] } } }),
    db.reportExport.count({
      where: {
        OR: [
          {
            status: 'QUEUED',
            nextAttemptAt: { lt: new Date(now.getTime() - STALLED_EXPORT_MS) },
          },
          { status: 'RUNNING', leaseExpiresAt: { lt: now } },
        ],
      },
    }),
  ]);
  return { failedLastDay, waiting, stalled };
}

/** Accounts whose balance is below zero at cent precision, most negative first (at most 10). */
async function negativeBalances(
  db: DbClient,
  accountType: LedgerAccountType | undefined,
): Promise<NegativeBalance[]> {
  const rows = await db.$queryRaw<
    {
      account_type: LedgerAccountType;
      id: string;
      code: string;
      name: string;
      balance: Prisma.Decimal;
    }[]
  >`
    SELECT * FROM (
      SELECT 'CUSTOMER'::text AS "account_type", c."id"::text AS "id", c."code", c."company_name" AS "name",
        SUM(${SIGNED_USD}) AS "balance"
      FROM "ledger_transactions" lt JOIN "customers" c ON c."id" = lt."customer_id"
      GROUP BY c."id"
      UNION ALL
      SELECT 'EMPLOYEE'::text, e."id"::text, e."code", e."full_name", SUM(${SIGNED_USD})
      FROM "ledger_transactions" lt JOIN "employees" e ON e."id" = lt."employee_id"
      GROUP BY e."id"
    ) balances
    WHERE "balance" <= -0.005
      ${accountType ? Prisma.sql`AND "account_type" = ${accountType}` : Prisma.empty}
    ORDER BY "balance" ASC, "code" ASC
    LIMIT 10`;
  return rows.map((row) => ({
    accountType: row.account_type,
    id: row.id,
    code: row.code,
    name: row.name,
    balanceUsd: money(row.balance),
  }));
}

async function recentTransactions(
  db: DbClient,
  accountType: LedgerAccountType | undefined,
): Promise<RecentTransaction[]> {
  const rows = await db.ledgerTransaction.findMany({
    where: accountType ? { accountType } : {},
    orderBy: { sequence: 'desc' },
    take: 5,
    select: {
      id: true,
      number: true,
      kind: true,
      accountType: true,
      direction: true,
      amountUsd: true,
      transactionDate: true,
      customer: { select: { companyName: true } },
      employee: { select: { fullName: true } },
      orderCharge: { select: { kind: true } },
      reverses: {
        select: { kind: true, accountType: true, orderCharge: { select: { kind: true } } },
      },
      reversedBy: { select: { id: true } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    accountType: row.accountType,
    accountName: row.customer?.companyName ?? row.employee?.fullName ?? '',
    typeLabel: entryTypeLabel({
      kind: row.kind,
      accountType: row.accountType,
      chargeKind: row.orderCharge?.kind ?? null,
      reverses: row.reverses
        ? {
            kind: row.reverses.kind,
            accountType: row.reverses.accountType,
            chargeKind: row.reverses.orderCharge?.kind ?? null,
          }
        : null,
    }),
    signedUsd: money(row.direction === 'CREDIT' ? row.amountUsd : row.amountUsd.negated()),
    reversed: row.reversedBy !== null,
    transactionDate: dateOnlyFromDb(row.transactionDate),
  }));
}
