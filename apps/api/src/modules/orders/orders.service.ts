import {
  type ContainerInput,
  containerNumberKey,
  type CreateOrderCommand,
  misplacedCategoryFields,
  ORDER_CATEGORY_NOT_SET,
  type OrderCategoryFilter,
  type OrderDetail,
  type OrderListQuery,
  type OrderSummary,
  type Page,
  type UpdateOrderCommand,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { dateOnlyFromDb, dateOnlyToDb } from '../../lib/dates.js';
import { errors } from '../../lib/errors.js';
import {
  assertVersion,
  containsText,
  isUniqueViolation,
  lockRow,
  moneyToString,
  updateVersioned,
} from '../../lib/persistence.js';
import { type DbClient, Prisma, type PrismaClient } from '../../lib/prisma.js';
import { type AuditService, diffFields } from '../audit/index.js';
import { assertNotInFuture, pageWindow } from '../master-data/index.js';
import type { OrderChargeCalculator } from './charge-calculator.js';
import type { OrderChargeLedger } from './charge-ledger.js';
import { containerSearch } from './container-search.js';
import type { ChargeBasis, ChargeLine } from './order-charges.js';
import {
  type ContainerRow,
  containerSummary,
  DETAIL_INCLUDE,
  SUMMARY_INCLUDE,
  toSummary,
  toDetail,
} from './order-mapping.js';
import { orderEditRules } from './order-status.js';
import type { ShipmentReader } from './shipments.js';

interface OrderServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly charges: OrderChargeCalculator;
  /** Shipped totals and container waybills, from the waybills module (Phase 6). */
  readonly shipments: ShipmentReader;
  /** Posts the charge lines in force to the customer's ledger (Phase 7, ADR 0009). */
  readonly ledger: OrderChargeLedger;
}

/** What an audit entry records about an order. */
const AUDIT_INCLUDE = {
  customer: { select: { code: true } },
  agent: { select: { code: true } },
  containers: {
    where: { removedAt: null },
    orderBy: [{ size: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  },
} as const satisfies Prisma.OrderInclude;

type AuditRow = Prisma.OrderGetPayload<{ include: typeof AUDIT_INCLUDE }>;

const AUDIT_FIELDS = [
  'orderNumber',
  'orderDate',
  'customer',
  'agent',
  'goodsDescription',
  'remarks',
  'category',
  'atdRtaOperation',
  'eslOperation',
  'partialShipment',
  'shipmentType',
  'bulkQuantity',
  'bulkQuantityUnit',
  'bulkWeightTons',
  'planned20ft',
  'planned40ft',
  'containers',
] as const;

const NUMBER_TAKEN = 'This B/L number already exists. Enter a unique Order Number.';
const FUTURE_DATE = 'The order date cannot be in the future';
const COMPLETED_LOCKED =
  'Completed orders are locked. Reversing one of its waybills reopens an order';
const TOTALS_LOCKED =
  'Locked: a committed waybill ships part of this order. Reverse its waybills to change it';
const CATEGORY_KEPT = 'The category can change but not be cleared';
const PENDING_ONLY = 'Can only change while the order is Pending';

/**
 * Orders (client "New > Order"; spec section 3.3). Every write runs in one
 * transaction with its containers, automatic charges, status history and
 * audit entry, and carries the version that was read (spec ORD 09).
 */
export class OrderService {
  constructor(private readonly deps: OrderServiceDeps) {}

  async list(query: OrderListQuery): Promise<Page<OrderSummary>> {
    const { prisma } = this.deps;
    const where: Prisma.OrderWhereInput = {
      ...(query.status.length > 0 ? { status: { in: query.status } } : {}),
      ...(query.shipmentType ? { shipmentType: query.shipmentType } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.agentId.length > 0 ? { agentId: { in: query.agentId } } : {}),
      ...(query.from || query.to
        ? {
            orderDate: {
              ...(query.from ? { gte: dateOnlyToDb(query.from) } : {}),
              ...(query.to ? { lt: dateOnlyToDb(query.to) } : {}),
            },
          }
        : {}),
      ...(query.search ? { OR: searchConditions(query.search) } : {}),
      // Under AND, so its OR never replaces the search's.
      ...(query.category.length > 0 ? { AND: [categoryCondition(query.category)] } : {}),
    };
    const orderBy: Prisma.OrderOrderByWithRelationInput[] =
      query.sort === 'createdAt'
        ? [{ createdAt: query.order }, { id: query.order }]
        : [{ [query.sort]: query.order }, { createdAt: 'desc' }, { id: 'desc' }];

    const [rows, total] = await Promise.all([
      prisma.order.findMany({ where, orderBy, include: SUMMARY_INCLUDE, ...pageWindow(query) }),
      prisma.order.count({ where }),
    ]);
    const totals = await prisma.orderCharge.groupBy({
      by: ['orderId'],
      where: { orderId: { in: rows.map((row) => row.id) }, supersededAt: null },
      _sum: { amountUsd: true },
    });
    const totalByOrder = new Map(totals.map((row) => [row.orderId, row._sum.amountUsd]));
    const shipped = await this.deps.shipments.shippedByOrder(
      prisma,
      rows.map((row) => row.id),
    );
    return {
      items: rows.map((row) =>
        toSummary(row, totalByOrder.get(row.id) ?? new Prisma.Decimal(0), shipped.get(row.id)),
      ),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async get(id: string): Promise<OrderDetail> {
    const { prisma, shipments } = this.deps;
    const row = await prisma.order.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    if (!row) throw errors.notFound();
    const [shipped, waybills] = await Promise.all([
      shipments.shippedByOrder(prisma, [id]),
      shipments.waybillsByContainer(
        prisma,
        row.containers.map((container) => container.id),
      ),
    ]);
    return toDetail(row, shipped.get(id), waybills);
  }

  /**
   * Creates a Pending order with its containers, the first status-history
   * entry and the automatic charges at the rates in force on the order date.
   */
  async create(input: CreateOrderCommand, context: CommandContext): Promise<OrderDetail> {
    const { prisma, audit, clock, charges } = this.deps;
    assertNotInFuture(clock, input.orderDate, 'orderDate', FUTURE_DATE);
    assertCategoryFields(input);
    const containers = input.shipmentType === 'CONTAINER' ? input.containers : [];

    const id = await this.mapConflicts(input.orderNumber, containers, undefined, () =>
      prisma.$transaction(async (tx) => {
        const fields: Record<string, string> = {};
        containers.forEach((container, index) => {
          if (container.id !== undefined) {
            fields[`containers.${String(index)}.id`] = 'A new order has no existing containers';
          }
        });
        if (Object.keys(fields).length > 0) throw errors.validation(fields);

        await assertOrderNumberAvailable(tx, input.orderNumber, undefined);
        await assertActiveParty(tx, 'customers', input.customerId);
        await assertActiveParty(tx, 'agents', input.agentId);
        await assertContainersAvailable(tx, containers, undefined);

        const order = await tx.order.create({
          data: {
            orderNumber: input.orderNumber,
            customerId: input.customerId,
            agentId: input.agentId,
            orderDate: dateOnlyToDb(input.orderDate),
            goodsDescription: input.goodsDescription,
            remarks: input.remarks ?? null,
            ...categoryColumns(input),
            shipmentType: input.shipmentType,
            ...shipmentColumns(input),
            createdByUserId: context.actor.id,
            updatedByUserId: context.actor.id,
            statusChanges: {
              create: { fromStatus: null, toStatus: 'PENDING', changedByUserId: context.actor.id },
            },
            containers: { create: containers.map(containerColumns) },
          },
          include: AUDIT_INCLUDE,
        });

        const calculation = await charges.calculate(tx, chargeBasis(order), input.orderDate);
        await tx.orderCharge.createMany({
          data: calculation.lines.map((line) => chargeColumns(order.id, line, context.actor.id)),
        });
        await this.deps.ledger.syncOrderCharges(tx, order.id, context);

        await audit.record(
          {
            action: 'order.created',
            entityType: 'order',
            entityId: order.id,
            actor: context.actor,
            request: context.request,
            changes: diffFields<Record<string, unknown>>(emptyAuditView(), auditView(order), [
              ...AUDIT_FIELDS,
            ]),
            metadata: {
              orderNumber: order.orderNumber,
              status: order.status,
              charges: calculation.lines.map(chargeAuditView),
              chargesTotalUsd: moneyToString(calculation.totalUsd),
            },
          },
          tx,
        );
        return order.id;
      }),
    );
    return this.get(id);
  }

  /**
   * Saves the order as edited. What may change depends on the status (ADR
   * 0006); containers left out of the list are removed (kept as history);
   * the charges are recalculated and lines that changed are superseded.
   */
  async update(
    id: string,
    input: UpdateOrderCommand,
    context: CommandContext,
  ): Promise<OrderDetail> {
    const { prisma, audit, clock } = this.deps;
    assertNotInFuture(clock, input.orderDate, 'orderDate', FUTURE_DATE);
    assertCategoryFields(input);
    const wanted = input.shipmentType === 'CONTAINER' ? input.containers : [];

    await this.mapConflicts(input.orderNumber, wanted, id, () =>
      prisma.$transaction(async (tx) => {
        if (!(await lockRow(tx, 'orders', id, 'update'))) throw errors.notFound();
        const current = await tx.order.findUniqueOrThrow({ where: { id }, include: AUDIT_INCLUDE });
        assertVersion(current.version, input.version);

        const shipped = (await this.deps.shipments.shippedByOrder(tx, [id])).get(id);
        const rules = orderEditRules(current.status, shipped !== undefined && !shipped.isZero());
        if (!rules.order) throw errors.conflict(COMPLETED_LOCKED);
        const locked: Record<string, string> = {};
        if (input.orderNumber !== current.orderNumber && !rules.orderNumber) {
          locked.orderNumber = PENDING_ONLY;
        }
        if (input.customerId !== current.customerId && !rules.customer) {
          locked.customerId = PENDING_ONLY;
        }
        if (input.shipmentType !== current.shipmentType && !rules.shipmentType) {
          locked.shipmentType = PENDING_ONLY;
        }
        if (Object.keys(locked).length > 0) {
          throw errors.conflict(
            'The order number, customer and shipment type can only change while the order is Pending',
            locked,
          );
        }
        if (!rules.shipmentTotals) assertShipmentTotalsKept(current, input);
        if (current.category !== null && input.category === null) {
          throw errors.validation({ category: CATEGORY_KEPT });
        }

        if (input.orderNumber !== current.orderNumber) {
          await assertOrderNumberAvailable(tx, input.orderNumber, id);
        }
        if (input.customerId !== current.customerId) {
          await assertActiveParty(tx, 'customers', input.customerId);
        }
        if (input.agentId !== current.agentId) {
          await assertActiveParty(tx, 'agents', input.agentId);
        }
        const changes = reconcileContainers(current.containers, wanted);
        await this.assertWaybilledContainersKept(tx, current.containers, wanted, changes);
        await assertContainersAvailable(tx, wanted, id);

        await updateVersioned(() =>
          tx.order.update({
            where: { id, version: input.version },
            data: {
              orderNumber: input.orderNumber,
              customerId: input.customerId,
              agentId: input.agentId,
              orderDate: dateOnlyToDb(input.orderDate),
              goodsDescription: input.goodsDescription,
              remarks: input.remarks ?? null,
              ...categoryColumns(input),
              shipmentType: input.shipmentType,
              ...shipmentColumns(input),
              updatedByUserId: context.actor.id,
              version: { increment: 1 },
            },
          }),
        );
        // Removals first, so a number freed by one row can be taken by another.
        if (changes.remove.length > 0) {
          await tx.orderContainer.updateMany({
            where: { id: { in: [...changes.remove] } },
            data: { removedAt: clock.now() },
          });
        }
        for (const update of changes.update) {
          await tx.orderContainer.update({
            where: { id: update.id },
            data: containerColumns(update.container),
          });
        }
        if (changes.create.length > 0) {
          await tx.orderContainer.createMany({
            data: changes.create.map((container) => ({
              orderId: id,
              ...containerColumns(container),
            })),
          });
        }

        const updated = await tx.order.findUniqueOrThrow({ where: { id }, include: AUDIT_INCLUDE });
        const fieldChanges = diffFields(auditView(current), auditView(updated), [...AUDIT_FIELDS]);
        if (Object.keys(fieldChanges).length > 0) {
          await audit.record(
            {
              action: 'order.updated',
              entityType: 'order',
              entityId: id,
              actor: context.actor,
              request: context.request,
              changes: fieldChanges,
              metadata: { orderNumber: updated.orderNumber, status: updated.status },
            },
            tx,
          );
        }
        await this.recalculateCharges(tx, updated, context);
        // Also after a customer change with unchanged charges: the lines move to the new customer.
        await this.deps.ledger.syncOrderCharges(tx, id, context);
      }),
    );
    return this.get(id);
  }

  /**
   * Brings the charge lines in force in line with the order: a line whose
   * quantity, rate or amount changed (or that no longer applies) is
   * superseded, and the new line is added. Unchanged lines stay as they are.
   */
  private async recalculateCharges(
    tx: Prisma.TransactionClient,
    order: AuditRow,
    context: CommandContext,
  ): Promise<void> {
    const { audit, clock, charges } = this.deps;
    const calculation = await charges.calculate(
      tx,
      chargeBasis(order),
      dateOnlyFromDb(order.orderDate),
    );
    const active = await tx.orderCharge.findMany({
      where: { orderId: order.id, supersededAt: null },
    });
    const desired = new Map(calculation.lines.map((line) => [line.kind, line]));
    const superseded = active.filter((row) => {
      const line = desired.get(row.kind);
      return (
        !line ||
        !row.quantity.equals(line.quantity) ||
        !row.amountUsd.equals(line.amountUsd) ||
        row.orderChargeRateId !== line.rate.id
      );
    });
    const kept = new Set(active.filter((row) => !superseded.includes(row)).map((row) => row.kind));
    const added = calculation.lines.filter((line) => !kept.has(line.kind));
    if (superseded.length === 0 && added.length === 0) return;

    if (superseded.length > 0) {
      await tx.orderCharge.updateMany({
        where: { id: { in: superseded.map((row) => row.id) } },
        data: { supersededAt: clock.now(), supersededByUserId: context.actor.id },
      });
    }
    await tx.orderCharge.createMany({
      data: added.map((line) => chargeColumns(order.id, line, context.actor.id)),
    });
    const previousTotal = active.reduce(
      (total, row) => total.plus(row.amountUsd),
      new Prisma.Decimal(0),
    );
    await audit.record(
      {
        action: 'order.charges.recalculated',
        entityType: 'order',
        entityId: order.id,
        actor: context.actor,
        request: context.request,
        changes: {
          chargesTotalUsd: {
            from: moneyToString(previousTotal),
            to: moneyToString(calculation.totalUsd),
          },
        },
        metadata: {
          orderNumber: order.orderNumber,
          superseded: superseded.map((row) => ({
            kind: row.kind,
            quantity: row.quantity.toFixed(),
            rateUsd: moneyToString(row.rateUsd),
            amountUsd: moneyToString(row.amountUsd),
          })),
          added: added.map(chargeAuditView),
        },
      },
      tx,
    );
  }

  /**
   * A container on a committed waybill cannot change or be removed (ADR 0006,
   * ADR 0008): the waybill printed its details. Names the waybill.
   */
  private async assertWaybilledContainersKept(
    tx: DbClient,
    existing: readonly ContainerRow[],
    wanted: readonly ContainerInput[],
    changes: ContainerChanges,
  ): Promise<void> {
    const touched = [...changes.remove, ...changes.update.map((update) => update.id)];
    if (touched.length === 0) return;
    const waybills = await this.deps.shipments.waybillsByContainer(tx, touched);
    if (waybills.size === 0) return;
    const fields: Record<string, string> = {};
    const messages: string[] = [];
    for (const [containerId, waybill] of waybills) {
      const index = wanted.findIndex((container) => container.id === containerId);
      const number = existing.find((row) => row.id === containerId)?.containerNumber ?? '';
      if (index >= 0) {
        fields[`containers.${String(index)}.containerNumber`] =
          `On waybill ${waybill.waybillNumber}; it cannot change`;
      } else {
        messages.push(`${number} is on waybill ${waybill.waybillNumber}`);
      }
    }
    if (messages.length > 0) fields.containers = `${messages.join('; ')}. It cannot be removed`;
    throw errors.conflict('A container on a committed waybill cannot change or be removed', fields);
  }

  /**
   * Runs a write; a unique violation means a concurrent request took the
   * order number or a container first. The checks are repeated outside the
   * failed transaction to name the field, as the checks inside would have.
   */
  private async mapConflicts<T>(
    orderNumber: string,
    containers: readonly ContainerInput[],
    exceptId: string | undefined,
    operation: () => Promise<T>,
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const { prisma } = this.deps;
      await assertOrderNumberAvailable(prisma, orderNumber, exceptId);
      await assertContainersAvailable(prisma, containers, exceptId);
      throw errors.conflict('Another change was saved at the same time. Reload and try again');
    }
  }
}

/**
 * The planned container counts and the bulk quantity and unit lock once a
 * committed waybill ships part of the order (ADR 0008). The shipment type
 * itself is fixed from Processing on, before any waybill exists.
 */
function assertShipmentTotalsKept(current: AuditRow, input: UpdateOrderCommand): void {
  const fields: Record<string, string> = {};
  if (input.shipmentType === 'CONTAINER') {
    if (input.containerPlan.planned20ft !== current.planned20ft) {
      fields['containerPlan.planned20ft'] = TOTALS_LOCKED;
    }
    if (input.containerPlan.planned40ft !== current.planned40ft) {
      fields['containerPlan.planned40ft'] = TOTALS_LOCKED;
    }
  } else {
    if (current.bulkQuantity === null || !current.bulkQuantity.equals(input.bulk.quantity)) {
      fields['bulk.quantity'] = TOTALS_LOCKED;
    }
    if (input.bulk.quantityUnit !== current.bulkQuantityUnit) {
      fields['bulk.quantityUnit'] = TOTALS_LOCKED;
    }
  }
  if (Object.keys(fields).length > 0) {
    throw errors.conflict(
      'The planned containers and the bulk quantity lock once a waybill ships part of the order',
      fields,
    );
  }
}

function searchConditions(search: string): Prisma.OrderWhereInput[] {
  const text = containsText(search);
  return [
    { orderNumber: text },
    { goodsDescription: text },
    { customer: { is: { code: text } } },
    { customer: { is: { customerName: text } } },
    { customer: { is: { companyName: text } } },
    { agent: { is: { name: text } } },
    { containers: { some: containerSearch(search) } },
  ];
}

async function assertOrderNumberAvailable(
  tx: DbClient,
  orderNumber: string,
  exceptId: string | undefined,
): Promise<void> {
  const holder = await tx.order.findUnique({ where: { orderNumber }, select: { id: true } });
  if (holder && holder.id !== exceptId) {
    throw errors.conflict(NUMBER_TAKEN, { orderNumber: NUMBER_TAKEN });
  }
}

/**
 * The customer or agent must exist and be active (spec ORD 02). Its row is
 * locked FOR SHARE until commit, so it cannot be archived meanwhile.
 */
async function assertActiveParty(tx: DbClient, table: 'customers' | 'agents', id: string) {
  const field = table === 'customers' ? 'customerId' : 'agentId';
  const noun = table === 'customers' ? 'customer' : 'agent';
  const row = await lockRow(tx, table, id, 'share');
  if (!row) throw errors.validation({ [field]: `Select an existing ${noun}` });
  if (row.archivedAt !== null) {
    throw errors.validation({ [field]: `This ${noun} is archived. Select an active ${noun}` });
  }
}

/**
 * A container may be on one open order at a time (ADR 0006). Names the open
 * order that already has each conflicting container.
 */
async function assertContainersAvailable(
  tx: DbClient,
  containers: readonly ContainerInput[],
  exceptOrderId: string | undefined,
): Promise<void> {
  if (containers.length === 0) return;
  const keys = containers.map((container) => containerNumberKey(container.containerNumber));
  const taken = await tx.orderContainer.findMany({
    where: {
      numberKey: { in: keys },
      removedAt: null,
      orderOpen: true,
      ...(exceptOrderId ? { orderId: { not: exceptOrderId } } : {}),
    },
    select: { numberKey: true, order: { select: { orderNumber: true } } },
  });
  if (taken.length === 0) return;
  const holders = new Map(taken.map((row) => [row.numberKey, row.order.orderNumber]));
  const fields: Record<string, string> = {};
  keys.forEach((key, index) => {
    const holder = holders.get(key);
    if (holder !== undefined) {
      fields[`containers.${String(index)}.containerNumber`] = `Already on open order ${holder}`;
    }
  });
  throw errors.conflict('A container is already on another open order', fields);
}

interface ContainerChanges {
  readonly remove: readonly string[];
  readonly update: readonly { readonly id: string; readonly container: ContainerInput }[];
  readonly create: readonly ContainerInput[];
}

/**
 * Compares the order's active containers with the edited list. Rows not
 * listed are removed; listed rows that changed are updated in place, except
 * when their new number is another row's current number (two numbers
 * swapped): such a row is removed and recorded again, because the database
 * refuses the same number on two active rows of an order even for a moment.
 */
export function reconcileContainers(
  existing: readonly ContainerRow[],
  wanted: readonly ContainerInput[],
): ContainerChanges {
  const byId = new Map(existing.map((row) => [row.id, row]));
  const fields: Record<string, string> = {};
  wanted.forEach((container, index) => {
    if (container.id !== undefined && !byId.has(container.id)) {
      fields[`containers.${String(index)}.id`] =
        'This container is no longer on the order. Reload the order';
    }
  });
  if (Object.keys(fields).length > 0) throw errors.validation(fields);

  const listed = new Set(wanted.flatMap((container) => (container.id ? [container.id] : [])));
  const remove = existing.filter((row) => !listed.has(row.id)).map((row) => row.id);
  const update: { id: string; container: ContainerInput }[] = [];
  const create: ContainerInput[] = [];

  for (const container of wanted) {
    const row = container.id === undefined ? undefined : byId.get(container.id);
    if (!row) {
      create.push(container);
      continue;
    }
    const key = containerNumberKey(container.containerNumber);
    const changed =
      row.containerNumber !== container.containerNumber ||
      row.sealNumber !== container.sealNumber ||
      row.size !== container.size ||
      !row.weightKg.equals(container.weightKg);
    if (!changed) continue;
    const takesAnotherRowsNumber =
      key !== row.numberKey &&
      existing.some((other) => other.id !== row.id && other.numberKey === key);
    if (takesAnotherRowsNumber) {
      remove.push(row.id);
      create.push({ ...container, id: undefined });
    } else {
      update.push({ id: row.id, container });
    }
  }
  return { remove, update, create };
}

/** Each category takes only its own fields (ADR 0016), also for callers inside the API. */
function assertCategoryFields(input: CreateOrderCommand | UpdateOrderCommand): void {
  const misplaced = misplacedCategoryFields(input);
  if (misplaced.length === 0) return;
  throw errors.validation(
    Object.fromEntries(misplaced.map(({ field, message }) => [field, message])),
  );
}

function categoryColumns(input: CreateOrderCommand | UpdateOrderCommand) {
  return {
    category: input.category,
    atdRtaOperation: input.atdRtaOperation ?? null,
    eslOperation: input.eslOperation ?? null,
    partialShipment: input.partialShipment ?? null,
  };
}

/** Orders of any chosen category; "Not set" finds the orders without one. */
function categoryCondition(filters: readonly OrderCategoryFilter[]): Prisma.OrderWhereInput {
  const categories = filters.filter((filter) => filter !== ORDER_CATEGORY_NOT_SET);
  return {
    OR: [
      { category: { in: categories } },
      ...(filters.includes(ORDER_CATEGORY_NOT_SET) ? [{ category: null }] : []),
    ],
  };
}

function shipmentColumns(input: CreateOrderCommand | UpdateOrderCommand) {
  return input.shipmentType === 'BULK'
    ? {
        bulkQuantity: input.bulk.quantity,
        bulkQuantityUnit: input.bulk.quantityUnit,
        bulkWeightTons: input.bulk.weightTons,
        planned20ft: null,
        planned40ft: null,
      }
    : {
        bulkQuantity: null,
        bulkQuantityUnit: null,
        bulkWeightTons: null,
        planned20ft: input.containerPlan.planned20ft,
        planned40ft: input.containerPlan.planned40ft,
      };
}

function containerColumns(container: ContainerInput) {
  return {
    containerNumber: container.containerNumber,
    numberKey: containerNumberKey(container.containerNumber),
    sealNumber: container.sealNumber,
    size: container.size,
    weightKg: container.weightKg,
  };
}

function chargeBasis(order: AuditRow): ChargeBasis {
  return {
    shipmentType: order.shipmentType,
    planned20ft: order.planned20ft ?? 0,
    planned40ft: order.planned40ft ?? 0,
    weightTons: order.bulkWeightTons?.toFixed() ?? null,
  };
}

function chargeColumns(orderId: string, line: ChargeLine, userId: string) {
  return {
    orderId,
    kind: line.kind,
    quantity: line.quantity,
    rateUsd: line.rateUsd,
    amountUsd: line.amountUsd,
    orderChargeRateId: line.rate.id,
    createdByUserId: userId,
  };
}

function chargeAuditView(line: ChargeLine) {
  return {
    kind: line.kind,
    quantity: line.quantity.toFixed(),
    rateUsd: moneyToString(line.rateUsd),
    amountUsd: moneyToString(line.amountUsd),
    rateEffectiveDate: line.rate.effectiveDate,
  };
}

/** Audit view of an order: dates as `YYYY-MM-DD`, parties by code, containers as text. */
function auditView(row: AuditRow) {
  return {
    orderNumber: row.orderNumber,
    orderDate: dateOnlyFromDb(row.orderDate),
    customer: row.customer.code,
    agent: row.agent.code,
    goodsDescription: row.goodsDescription,
    remarks: row.remarks,
    category: row.category,
    atdRtaOperation: row.atdRtaOperation,
    eslOperation: row.eslOperation,
    partialShipment: row.partialShipment,
    shipmentType: row.shipmentType,
    bulkQuantity: row.bulkQuantity?.toFixed() ?? null,
    bulkQuantityUnit: row.bulkQuantityUnit,
    bulkWeightTons: row.bulkWeightTons?.toFixed() ?? null,
    planned20ft: row.planned20ft,
    planned40ft: row.planned40ft,
    containers: row.containers.map(containerSummary),
  };
}

function emptyAuditView(): Record<(typeof AUDIT_FIELDS)[number], null> {
  return {
    orderNumber: null,
    orderDate: null,
    customer: null,
    agent: null,
    goodsDescription: null,
    remarks: null,
    category: null,
    atdRtaOperation: null,
    eslOperation: null,
    partialShipment: null,
    shipmentType: null,
    bulkQuantity: null,
    bulkQuantityUnit: null,
    bulkWeightTons: null,
    planned20ft: null,
    planned40ft: null,
    containers: null,
  };
}
