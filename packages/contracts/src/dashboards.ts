import { z } from 'zod';

import { CurrencySchema, DateOnlySchema } from './fields.js';
import { LedgerAccountTypeSchema } from './finance.js';
import { OrderStatusSchema, ShipmentTypeSchema } from './orders.js';
import type { PermissionCode } from './permissions.js';
import { OrderClassificationTotalsSchema } from './reports.js';

/**
 * Role dashboards on the home page (Phase 8; approved "Role-Specific
 * Dashboards" templates; ADR 0010). A user sees each dashboard whose code
 * they hold (several: a switcher); every panel additionally needs the view
 * permission of its records and is null without it. Only figures the system
 * can derive from committed records are shown.
 */

export const DASHBOARD_KINDS = ['operations', 'finance', 'admin'] as const;
export type DashboardKind = (typeof DASHBOARD_KINDS)[number];
export const DashboardKindSchema = z.enum(DASHBOARD_KINDS);

export const DASHBOARD_LABELS: Readonly<Record<DashboardKind, string>> = {
  operations: 'Operations',
  finance: 'Finance',
  admin: 'Admin',
};

export const DASHBOARD_PERMISSIONS: Readonly<Record<DashboardKind, PermissionCode>> = {
  operations: 'dashboard.operations',
  finance: 'dashboard.finance',
  admin: 'dashboard.admin',
};

export function permittedDashboards(permissions: Iterable<string>): DashboardKind[] {
  const held = new Set(permissions);
  return DASHBOARD_KINDS.filter((kind) => held.has(DASHBOARD_PERMISSIONS[kind]));
}

/** An order without activity for longer than this is High priority in the operational queue. */
export const STALE_ORDER_HOURS = 48;
/** Active users who have not signed in for this many days are listed for review. */
export const INACTIVE_USER_DAYS = 30;

const RANGE_ERROR = { error: 'The end date must be after the start date', path: ['to'] };
const rangeOk = (query: { from?: string | undefined; to?: string | undefined }) =>
  !query.from || !query.to || query.from < query.to;

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

export const ACTION_SEVERITIES = ['high', 'medium', 'ok'] as const;
export type ActionSeverity = (typeof ACTION_SEVERITIES)[number];

/** One line of an action centre: a count, what it means and where to review it. */
export const DashboardActionSchema = z.object({
  key: z.string(),
  count: z.number().int(),
  title: z.string(),
  description: z.string(),
  severity: z.enum(ACTION_SEVERITIES),
  /** Screen to review the items; null when they are listed on the dashboard itself. */
  href: z.string().nullable(),
});
export type DashboardAction = z.infer<typeof DashboardActionSchema>;

/** A recent audit event as a dashboard shows it (no before/after values). */
export const DashboardActivitySchema = z.object({
  id: z.uuid(),
  action: z.string(),
  /** "WB-000089 committed". */
  title: z.string(),
  entityType: z.string(),
  href: z.string().nullable(),
  occurredAt: z.iso.datetime(),
  actor: z.string().nullable(),
  /** Short area label: "Waybills", "Finance". */
  area: z.string(),
});
export type DashboardActivity = z.infer<typeof DashboardActivitySchema>;

const userRef = z.object({ id: z.uuid(), displayName: z.string() });

// ---------------------------------------------------------------------------
// Operations dashboard
// ---------------------------------------------------------------------------

export const OperationsDashboardQuerySchema = z
  .strictObject({
    /** Order dates. */
    from: DateOnlySchema.optional(),
    to: DateOnlySchema.optional(),
    shipmentType: ShipmentTypeSchema.optional(),
    /** Orders created by this user, `me`, or `all`. */
    owner: z.union([z.literal('me'), z.literal('all'), z.uuid()]).default('all'),
  })
  .refine(rangeOk, RANGE_ERROR);
export type OperationsDashboardQuery = z.infer<typeof OperationsDashboardQuerySchema>;

export const NEXT_ACTIONS = [
  'CREATE_FIRST_OPERATION',
  'RECORD_CONTAINERS',
  'CREATE_WAYBILL',
  'CREATE_REMAINING_WAYBILL',
] as const;
export type NextAction = (typeof NEXT_ACTIONS)[number];

export const QueueItemSchema = z.object({
  orderId: z.uuid(),
  orderNumber: z.string(),
  customerName: z.string(),
  status: OrderStatusSchema,
  shipmentType: ShipmentTypeSchema,
  priority: z.enum(['HIGH', 'MEDIUM']),
  nextAction: z.enum(NEXT_ACTIONS),
  /** "Create remaining waybill (1 of 2)". */
  nextActionLabel: z.string(),
  owner: userRef,
  lastActivityAt: z.iso.datetime(),
});
export type QueueItem = z.infer<typeof QueueItemSchema>;

export const OperationsDashboardSchema = z.object({
  /** Null without orders.view. */
  orders: z
    .object({
      totals: OrderClassificationTotalsSchema,
      waitingFirstOperation: z.number().int(),
      readyForWaybill: z.number().int(),
      partiallyShipped: z.number().int(),
      containersNotRecorded: z.number().int(),
      queue: z.array(QueueItemSchema),
      queueTotal: z.number().int(),
    })
    .nullable(),
  /** Null without operations.view. */
  operations: z
    .object({
      /** Operations of incomplete orders. */
      active: z.number().int(),
      /** Of those, with every optional document (Commercial Invoice, Packing List, CoO). */
      allDocuments: z.number().int(),
      missingOptional: z.number().int(),
    })
    .nullable(),
  actions: z.array(DashboardActionSchema),
  activity: z.array(DashboardActivitySchema),
  /** Users who created orders, for the owner filter. */
  owners: z.array(userRef),
  owner: z.union([z.literal('me'), z.literal('all'), z.uuid()]),
  generatedAt: z.iso.datetime(),
});
export type OperationsDashboard = z.infer<typeof OperationsDashboardSchema>;

// ---------------------------------------------------------------------------
// Finance dashboard
// ---------------------------------------------------------------------------

export const FinanceDashboardQuerySchema = z
  .strictObject({
    /** Transaction dates (posted, paid, reversed in the period). */
    from: DateOnlySchema.optional(),
    to: DateOnlySchema.optional(),
    accountType: LedgerAccountTypeSchema.optional(),
  })
  .refine(rangeOk, RANGE_ERROR);
export type FinanceDashboardQuery = z.infer<typeof FinanceDashboardQuerySchema>;

export const NegativeBalanceSchema = z.object({
  accountType: LedgerAccountTypeSchema,
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  balanceUsd: z.string(),
});
export type NegativeBalance = z.infer<typeof NegativeBalanceSchema>;

export const RecentTransactionSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  accountType: LedgerAccountTypeSchema,
  accountName: z.string(),
  typeLabel: z.string(),
  signedUsd: z.string(),
  reversed: z.boolean(),
  transactionDate: DateOnlySchema,
});
export type RecentTransaction = z.infer<typeof RecentTransactionSchema>;

export const FinanceDashboardSchema = z.object({
  /** Null without finance.view. */
  ledger: z
    .object({
      customerBalancesUsd: z.string(),
      employeeBalancesUsd: z.string(),
      customerAccounts: z.number().int(),
      employeeAccounts: z.number().int(),
      postedUsd: z.string(),
      postedCount: z.number().int(),
      customerExpensesUsd: z.string(),
      employeeExpensesUsd: z.string(),
      reversals: z.number().int(),
      negativeBalances: z.array(NegativeBalanceSchema),
      recent: z.array(RecentTransactionSchema),
    })
    .nullable(),
  /** Null without invoices.view. */
  invoices: z
    .object({
      issuedUsd: z.string(),
      issuedCount: z.number().int(),
      outstandingUsd: z.string(),
      outstandingCount: z.number().int(),
      paidUsd: z.string(),
      partiallyPaid: z.number().int(),
      unpaid: z.number().int(),
    })
    .nullable(),
  /** Null without exchange-rates.view. */
  rates: z
    .array(
      z.object({
        currency: CurrencySchema,
        unitsPerUsd: z.string().nullable(),
        effectiveDate: DateOnlySchema.nullable(),
      }),
    )
    .nullable(),
  actions: z.array(DashboardActionSchema),
  activity: z.array(DashboardActivitySchema),
  generatedAt: z.iso.datetime(),
});
export type FinanceDashboard = z.infer<typeof FinanceDashboardSchema>;

// ---------------------------------------------------------------------------
// Admin dashboard
// ---------------------------------------------------------------------------

export const ADMIN_EVENT_AREAS = [
  'all',
  'access',
  'users',
  'records',
  'finance',
  'reports',
] as const;
export type AdminEventArea = (typeof ADMIN_EVENT_AREAS)[number];

export const ADMIN_EVENT_AREA_LABELS: Readonly<Record<AdminEventArea, string>> = {
  all: 'All activity',
  access: 'Sign-in and sessions',
  users: 'Users and roles',
  records: 'Orders, operations and waybills',
  finance: 'Finance',
  reports: 'Reports',
};

export const AdminDashboardQuerySchema = z
  .strictObject({
    /** Audit events in the period (days in Africa/Addis_Ababa). */
    from: DateOnlySchema.optional(),
    to: DateOnlySchema.optional(),
    departmentId: z.uuid().optional(),
    area: z.enum(ADMIN_EVENT_AREAS).default('all'),
  })
  .refine(rangeOk, RANGE_ERROR);
export type AdminDashboardQuery = z.infer<typeof AdminDashboardQuerySchema>;

export const SERVICE_STATES = ['OPERATIONAL', 'DEGRADED', 'DOWN'] as const;
export type ServiceState = (typeof SERVICE_STATES)[number];

export const AdminUserRowSchema = z.object({
  id: z.uuid(),
  displayName: z.string(),
  username: z.string(),
  department: z.string(),
  status: z.enum(['ACTIVE', 'DISABLED']),
  lastLoginAt: z.iso.datetime().nullable(),
});
export type AdminUserRow = z.infer<typeof AdminUserRowSchema>;

export const AdminDashboardSchema = z.object({
  /** Null without users.view. */
  users: z
    .object({
      active: z.number().int(),
      disabled: z.number().int(),
      temporaryPasswords: z.number().int(),
      inactive: z.number().int(),
      lockedOut: z.number().int(),
      activeSessions: z.number().int(),
      byDepartment: z.array(
        z.object({ departmentId: z.uuid(), name: z.string(), activeUsers: z.number().int() }),
      ),
      recent: z.array(AdminUserRowSchema),
    })
    .nullable(),
  /** Active departments; null without departments.view. */
  departments: z.number().int().nullable(),
  /** Audit events in the period; null without audit.view. */
  auditEvents: z.number().int().nullable(),
  exports: z.object({
    failedLastDay: z.number().int(),
    waiting: z.number().int(),
    stalled: z.number().int(),
  }),
  services: z.object({
    database: z.enum(SERVICE_STATES),
    migrations: z.enum(SERVICE_STATES),
    storage: z.enum(SERVICE_STATES),
    reportWorker: z.enum(SERVICE_STATES),
  }),
  systemExceptions: z.number().int(),
  governance: z.object({
    departments: z.number().int(),
    permissionCodes: z.number().int(),
    currencies: z.array(CurrencySchema),
    requiredDocument: z.string(),
    orderStates: z.number().int(),
  }),
  actions: z.array(DashboardActionSchema),
  activity: z.array(DashboardActivitySchema),
  generatedAt: z.iso.datetime(),
});
export type AdminDashboard = z.infer<typeof AdminDashboardSchema>;
