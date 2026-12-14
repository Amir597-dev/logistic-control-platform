import {
  type BulkQuantityUnit,
  ORDER_STATUSES,
  type OrderClassificationTotals,
  type OrderProgress,
  type OrderStatus,
  type ShipmentType,
} from '@lcs/contracts';

import { type DbClient, Prisma } from '../../lib/prisma.js';
import { percent, plainDecimal } from './report-sql.js';

/**
 * What the dashboards and reports show about orders (REP 02): the status of
 * the order state machine, planned / waybilled / remaining from the
 * unreleased waybill lines (ADR 0008), operations and the last activity.
 * Alias `o` is the orders table in every `where` fragment.
 */
export interface OrderFact {
  readonly id: string;
  readonly orderNumber: string;
  readonly orderDate: Date;
  readonly status: OrderStatus;
  readonly shipmentType: ShipmentType;
  readonly goodsDescription: string;
  readonly customer: { readonly id: string; readonly code: string; readonly name: string };
  readonly agent: { readonly id: string; readonly name: string };
  readonly createdBy: { readonly id: string; readonly displayName: string };
  readonly progress: OrderProgress;
  /** Active containers recorded on a container order. */
  readonly recordedContainers: number;
  /** Recorded containers no unreleased waybill line carries. */
  readonly unshippedRecorded: number;
  readonly operations: number;
  readonly lastActivityAt: Date;
}

interface FactRow {
  id: string;
  order_number: string;
  order_date: Date;
  status: OrderStatus;
  shipment_type: ShipmentType;
  goods_description: string;
  planned_20ft: number | null;
  planned_40ft: number | null;
  bulk_quantity: Prisma.Decimal | null;
  bulk_quantity_unit: BulkQuantityUnit | null;
  customer_id: string;
  customer_code: string;
  customer_name: string;
  agent_id: string;
  agent_name: string;
  created_by_id: string;
  created_by_name: string;
  shipped: Prisma.Decimal | null;
  recorded: number;
  unshipped_recorded: number;
  operations: number;
  last_activity_at: Date;
  total: number;
}

/**
 * Orders matching `where` with their facts, one page at a time (`limit`
 * null: all). Returns the rows and the number of matching orders.
 */
export async function loadOrderFacts(
  db: DbClient,
  options: {
    readonly where: Prisma.Sql;
    readonly orderBy: Prisma.Sql;
    readonly limit: number | null;
    readonly offset?: number;
  },
): Promise<{ readonly rows: OrderFact[]; readonly total: number }> {
  const window =
    options.limit === null
      ? Prisma.empty
      : Prisma.sql`LIMIT ${options.limit} OFFSET ${options.offset ?? 0}`;
  const rows = await db.$queryRaw<FactRow[]>`
    SELECT o."id"::text AS "id", o."order_number", o."order_date", o."status", o."shipment_type",
      o."goods_description", o."planned_20ft", o."planned_40ft", o."bulk_quantity", o."bulk_quantity_unit",
      c."id"::text AS "customer_id", c."code" AS "customer_code", c."company_name" AS "customer_name",
      a."id"::text AS "agent_id", a."name" AS "agent_name",
      u."id"::text AS "created_by_id", u."display_name" AS "created_by_name",
      shipped."quantity" AS "shipped",
      COALESCE(containers."recorded", 0)::int AS "recorded",
      COALESCE(containers."unshipped", 0)::int AS "unshipped_recorded",
      COALESCE(ops."count", 0)::int AS "operations",
      GREATEST(o."updated_at", history."last", ops."last", docs."last", bills."last") AS "last_activity_at",
      COUNT(*) OVER ()::int AS "total"
    FROM "orders" o
    JOIN "customers" c ON c."id" = o."customer_id"
    JOIN "agents" a ON a."id" = o."agent_id"
    JOIN "users" u ON u."id" = o."created_by_user_id"
    LEFT JOIN LATERAL (
      SELECT SUM(l."quantity") AS "quantity" FROM "waybill_lines" l
      WHERE l."order_id" = o."id" AND l."released_at" IS NULL
    ) shipped ON TRUE
    LEFT JOIN LATERAL (
      SELECT COUNT(*) AS "recorded",
        COUNT(*) FILTER (WHERE NOT EXISTS (
          SELECT 1 FROM "waybill_lines" l
          WHERE l."container_id" = ct."id" AND l."released_at" IS NULL
        )) AS "unshipped"
      FROM "order_containers" ct
      WHERE ct."order_id" = o."id" AND ct."removed_at" IS NULL
    ) containers ON TRUE
    LEFT JOIN LATERAL (
      SELECT COUNT(*) AS "count", MAX(op."updated_at") AS "last"
      FROM "operations" op WHERE op."order_id" = o."id"
    ) ops ON TRUE
    LEFT JOIN LATERAL (
      SELECT MAX(d."uploaded_at") AS "last"
      FROM "operation_documents" d JOIN "operations" op ON op."id" = d."operation_id"
      WHERE op."order_id" = o."id"
    ) docs ON TRUE
    LEFT JOIN LATERAL (
      SELECT MAX(h."changed_at") AS "last"
      FROM "order_status_changes" h WHERE h."order_id" = o."id"
    ) history ON TRUE
    LEFT JOIN LATERAL (
      SELECT MAX(w."updated_at") AS "last"
      FROM "waybills" w WHERE w."order_id" = o."id"
    ) bills ON TRUE
    WHERE TRUE ${options.where}
    ORDER BY ${options.orderBy}
    ${window}`;
  return {
    rows: rows.map(toFact),
    total: rows[0]?.total ?? (await countOrders(db, options.where)),
  };
}

async function countOrders(db: DbClient, where: Prisma.Sql): Promise<number> {
  // A page past the end has no rows to carry the window count.
  const rows = await db.$queryRaw<{ total: number }[]>`
    SELECT COUNT(*)::int AS "total" FROM "orders" o WHERE TRUE ${where}`;
  return rows[0]?.total ?? 0;
}

function toFact(row: FactRow): OrderFact {
  return {
    id: row.id,
    orderNumber: row.order_number,
    orderDate: row.order_date,
    status: row.status,
    shipmentType: row.shipment_type,
    goodsDescription: row.goods_description,
    customer: { id: row.customer_id, code: row.customer_code, name: row.customer_name },
    agent: { id: row.agent_id, name: row.agent_name },
    createdBy: { id: row.created_by_id, displayName: row.created_by_name },
    progress: progressOf(row),
    recordedContainers: row.recorded,
    unshippedRecorded: row.unshipped_recorded,
    operations: row.operations,
    lastActivityAt: row.last_activity_at,
  };
}

/**
 * Planned, waybilled and remaining: containers (20 ft + 40 ft planned) for a
 * container order, the order's quantity in its own unit for bulk (ADR 0008).
 */
export function progressOf(row: {
  readonly shipment_type: ShipmentType;
  readonly planned_20ft: number | null;
  readonly planned_40ft: number | null;
  readonly bulk_quantity: Prisma.Decimal | null;
  readonly bulk_quantity_unit: BulkQuantityUnit | null;
  readonly shipped: Prisma.Decimal | null;
}): OrderProgress {
  const planned =
    row.shipment_type === 'CONTAINER'
      ? new Prisma.Decimal((row.planned_20ft ?? 0) + (row.planned_40ft ?? 0))
      : new Prisma.Decimal(row.bulk_quantity ?? 0);
  const waybilled = new Prisma.Decimal(row.shipped ?? 0);
  const remaining = Prisma.Decimal.max(planned.minus(waybilled), 0);
  return {
    shipmentType: row.shipment_type,
    planned20ft: row.shipment_type === 'CONTAINER' ? (row.planned_20ft ?? 0) : null,
    planned40ft: row.shipment_type === 'CONTAINER' ? (row.planned_40ft ?? 0) : null,
    bulkUnit: row.shipment_type === 'BULK' ? row.bulk_quantity_unit : null,
    planned: plainDecimal(planned),
    waybilled: plainDecimal(waybilled),
    remaining: plainDecimal(remaining),
  };
}

/** Status counts and the incomplete / completed split of the orders matching `where`. */
export async function classificationTotals(
  db: DbClient,
  where: Prisma.Sql,
): Promise<OrderClassificationTotals> {
  const rows = await db.$queryRaw<{ status: OrderStatus; count: number }[]>`
    SELECT o."status", COUNT(*)::int AS "count" FROM "orders" o
    WHERE TRUE ${where} GROUP BY o."status"`;
  const byStatus = Object.fromEntries(ORDER_STATUSES.map((status) => [status, 0])) as Record<
    OrderStatus,
    number
  >;
  for (const row of rows) byStatus[row.status] = row.count;
  const total = ORDER_STATUSES.reduce((sum, status) => sum + byStatus[status], 0);
  const completed = byStatus.COMPLETED;
  return {
    total,
    incomplete: total - completed,
    completed,
    completionRate: percent(completed, total),
    byStatus,
  };
}

/** "2 × 20 ft, 1 × 40 ft" or "1,000 MT" (PDF and filter summaries). */
export function shipmentSummary(progress: OrderProgress): string {
  if (progress.shipmentType === 'CONTAINER') {
    const parts: string[] = [];
    if (progress.planned20ft) parts.push(`${String(progress.planned20ft)} x 20 ft`);
    if (progress.planned40ft) parts.push(`${String(progress.planned40ft)} x 40 ft`);
    return parts.join(', ') || 'Container';
  }
  return `Bulk ${groupDigits(progress.planned)} ${progress.bulkUnit ?? ''}`.trim();
}

function groupDigits(value: string): string {
  const [whole = '0', fraction] = value.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? `${grouped}.${fraction}` : grouped;
}
