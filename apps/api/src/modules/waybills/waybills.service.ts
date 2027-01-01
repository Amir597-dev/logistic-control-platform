import {
  acceptsWaybills,
  BULK_QUANTITY_UNIT_LABELS,
  type CorrectWaybillCommand,
  type CreateWaybillCommand,
  formatWaybillNumber,
  type Page,
  type ReverseWaybillCommand,
  shipmentStatus,
  type WaybillDetail,
  type WaybillListQuery,
  type WaybillOutputCommand,
  type WaybillReversalPreview,
  type WaybillSummary,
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
import {
  type IdempotencyScope,
  type IdempotencyStore,
  requestFingerprint,
} from '../../platform/idempotency.js';
import type { AuditService } from '../audit/index.js';
import { assertNotInFuture, pageWindow } from '../master-data/index.js';
import { containerSearchKey, type LockedOrder, type OrderProgress } from '../orders/index.js';
import {
  DETAIL_INCLUDE,
  orderShipmentFacts,
  quantityToString,
  SUMMARY_INCLUDE,
  toDetail,
  toSummary,
} from './waybill-mapping.js';
import { allocateWaybillSequence } from './waybill-numbers.js';
import { renderWaybillPdf, type WaybillPdfContent } from './waybill-pdf.js';

interface WaybillServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly idempotency: IdempotencyStore;
  readonly orders: OrderProgress;
}

export interface CreateWaybillResult {
  readonly waybill: WaybillDetail;
  /** True when an identical earlier request (same Idempotency-Key) created it. */
  readonly replayed: boolean;
}

/** A recorded PDF copy, ready to send. */
export interface WaybillPdfCopy {
  readonly fileName: string;
  readonly content: Buffer;
  /** 1 for the first copy of the revision; 2 and above are reprints. */
  readonly sequence: number;
}

const IDEMPOTENCY_SCOPE = 'waybills.create';
const EARLIEST_DATE = '2000-01-01';
const FUTURE_DATE = 'The waybill date cannot be in the future';
const RETURN_TARIFF_REQUIRED = 'Enter the tariff for the return container';
const RETURN_TARIFF_BULK = 'Not applicable for bulk';

/** The waybill detail fields that a correction may change (ADR 0008), in display order. */
const DETAIL_FIELDS = [
  'driverName',
  'vehiclePlate',
  'waybillDate',
  'checkpoint',
  'finalDestination',
  'inspectionLocation',
  'weightKg',
  'tariffDestinationUsd',
  'tariffReturnUsd',
  'goodsDescription',
] as const;
type DetailField = (typeof DETAIL_FIELDS)[number];
type DetailValues = Record<DetailField, string | null>;

/** The shipment requirement and progress of a locked order. */
interface OrderShipment {
  readonly order: LockedOrder;
  readonly shipmentType: 'BULK' | 'CONTAINER';
  readonly unit: 'CONTAINER' | 'MT' | 'BAG' | 'PIECE' | 'UNIT';
  readonly bulkUnit: 'MT' | 'BAG' | 'PIECE' | 'UNIT' | null;
  /** Planned containers, or the bulk quantity. */
  readonly required: Prisma.Decimal;
  /** Unreleased waybill lines. */
  readonly shipped: Prisma.Decimal;
  readonly preShipmentStatus: 'PROCESSING' | 'GOODS_IN_FREEZONE';
  readonly goodsDescription: string;
}

/**
 * Waybills (client "Management > Waybill"; spec WB 01-07, section 5.2; ADR
 * 0008). Creating a waybill commits it: in one transaction the order is
 * locked, the allocation is checked against what remains, the next number is
 * allocated, the order status moves to what the committed waybills call for,
 * and the waybill, its first revision, its lines, the idempotency key and the
 * audit entries are written. Corrections add a revision of the details;
 * a reversal releases the allocation and recalculates the order status.
 */
export class WaybillService {
  constructor(private readonly deps: WaybillServiceDeps) {}

  async list(query: WaybillListQuery): Promise<Page<WaybillSummary>> {
    const { prisma } = this.deps;
    const where: Prisma.WaybillWhereInput = {
      ...(query.orderId ? { orderId: query.orderId } : {}),
      ...(query.status.length > 0 ? { status: { in: query.status } } : {}),
      ...(query.shipmentType ? { shipmentType: query.shipmentType } : {}),
      ...(query.from || query.to
        ? {
            waybillDate: {
              ...(query.from ? { gte: dateOnlyToDb(query.from) } : {}),
              ...(query.to ? { lt: dateOnlyToDb(query.to) } : {}),
            },
          }
        : {}),
      ...(query.search ? { OR: searchConditions(query.search) } : {}),
    };
    const orderBy: Prisma.WaybillOrderByWithRelationInput[] =
      query.sort === 'createdAt'
        ? [{ createdAt: query.order }, { id: query.order }]
        : query.sort === 'waybillNumber'
          ? [{ sequence: query.order }]
          : [{ waybillDate: query.order }, { sequence: query.order }];
    const [rows, total] = await Promise.all([
      prisma.waybill.findMany({ where, orderBy, include: SUMMARY_INCLUDE, ...pageWindow(query) }),
      prisma.waybill.count({ where }),
    ]);
    const outputs = await currentRevisionOutputs(
      prisma,
      rows.map((row) => ({ id: row.id, revision: row.revision })),
    );
    return {
      items: rows.map((row) => toSummary(row, outputs.get(row.id) ?? 0)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async get(id: string): Promise<WaybillDetail> {
    const { prisma } = this.deps;
    const row = await prisma.waybill.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    if (!row) throw errors.notFound();
    const facts = await orderShipmentFacts(prisma, [row.orderId]);
    const fact = facts.get(row.orderId);
    if (!fact) throw new Error('Shipment facts missing for the waybill order');
    return toDetail(row, fact);
  }

  /** Commits a new waybill (ADR 0008: no drafts). */
  async create(
    input: CreateWaybillCommand,
    context: CommandContext,
    idempotencyKey?: string,
  ): Promise<CreateWaybillResult> {
    const { prisma, audit, idempotency } = this.deps;
    this.assertWaybillDate(input.waybillDate);

    const scope: IdempotencyScope | undefined = idempotencyKey
      ? { userId: context.actor.id, scope: IDEMPOTENCY_SCOPE, key: idempotencyKey }
      : undefined;
    const fingerprint = requestFingerprint(input);
    if (scope) {
      const earlier = await idempotency.replay(scope, fingerprint);
      if (earlier !== undefined) return { waybill: await this.get(earlier), replayed: true };
    }

    let id: string;
    try {
      id = await prisma.$transaction(async (tx) => {
        const order = await this.deps.orders.lock(tx, input.orderId);
        if (!order) throw errors.validation({ orderId: 'Select an existing order' });
        if (!acceptsWaybills(order.status)) {
          const message =
            order.status === 'COMPLETED'
              ? `Order ${order.orderNumber} is Completed: nothing remains to ship`
              : `Order ${order.orderNumber} is Pending. Post an operation before issuing a waybill`;
          throw errors.conflict(message, { orderId: message });
        }
        const shipment = await readShipment(tx, order);
        if (input.shipmentType !== shipment.shipmentType) {
          throw errors.validation({
            shipmentType: `Order ${order.orderNumber} is a ${shipment.shipmentType === 'BULK' ? 'bulk' : 'container'} shipment`,
          });
        }

        const lines =
          input.shipmentType === 'CONTAINER'
            ? await containerLines(tx, order, input.containerIds)
            : [bulkLine(order, input.quantity, shipment)];
        const allocation = lines.reduce(
          (sum, line) => sum.plus(line.quantity),
          new Prisma.Decimal(0),
        );
        const shippedAfter = shipment.shipped.plus(allocation);
        if (shippedAfter.greaterThan(shipment.required)) {
          // Containers cannot exceed the plan (the order allows no more); kept as a guard.
          throw errors.conflict('This waybill would ship more than the order requires', {
            [input.shipmentType === 'BULK' ? 'quantity' : 'containerIds']:
              remainingMessage(shipment),
          });
        }
        const target = shipmentStatus(
          shipment.required.toFixed(4),
          shippedAfter.toFixed(4),
          shipment.preShipmentStatus,
        );

        const sequence = await allocateWaybillSequence(tx);
        const waybillNumber = formatWaybillNumber(sequence);
        const statusAfter = await this.deps.orders.applyShipmentStatus(
          tx,
          order,
          target,
          { reason: `Waybill ${waybillNumber} committed`, waybillNumber },
          context,
        );
        const details = detailColumns(input);
        const waybill = await tx.waybill.create({
          data: {
            waybillNumber,
            sequence,
            orderId: order.id,
            shipmentType: shipment.shipmentType,
            quantity: allocation,
            quantityUnit: shipment.bulkUnit,
            ...details,
            orderStatusBefore: order.status,
            orderStatusAfter: statusAfter,
            createdByUserId: context.actor.id,
            updatedByUserId: context.actor.id,
            revisions: {
              create: { revision: 1, ...details, createdByUserId: context.actor.id },
            },
            lines: { create: lines.map((line) => ({ orderId: order.id, ...line })) },
          },
        });
        if (scope) await idempotency.record(tx, scope, fingerprint, waybill.id);

        const values = detailValues(details);
        await audit.record(
          {
            action: 'waybill.created',
            entityType: 'waybill',
            entityId: waybill.id,
            actor: context.actor,
            request: context.request,
            changes: {
              waybillNumber: { from: null, to: waybillNumber },
              allocation: {
                from: null,
                to: quantityToString(allocation, shipment.unit),
              },
              ...Object.fromEntries(
                DETAIL_FIELDS.map((field) => [field, { from: null, to: values[field] }]),
              ),
            },
            metadata: {
              waybillNumber,
              orderNumber: order.orderNumber,
              unit: shipment.unit,
              containers: lines.flatMap((line) =>
                line.containerNumber === null ? [] : [line.containerNumber],
              ),
              shippedBefore: quantityToString(shipment.shipped, shipment.unit),
              shippedAfter: quantityToString(shippedAfter, shipment.unit),
              required: quantityToString(shipment.required, shipment.unit),
              orderStatusBefore: order.status,
              orderStatusAfter: statusAfter,
            },
          },
          tx,
        );
        return waybill.id;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        if (scope) {
          // A concurrent request with the same key committed first.
          const earlier = await idempotency.replay(scope, fingerprint);
          if (earlier !== undefined) return { waybill: await this.get(earlier), replayed: true };
        }
        throw errors.conflict(
          'A container was allocated by another waybill at the same time. Reload the order',
          { containerIds: 'Already on another waybill. Reload the order' },
        );
      }
      throw error;
    }
    return { waybill: await this.get(id), replayed: false };
  }

  /**
   * Corrects a committed waybill (spec WB 07; ADR 0008): the next revision of
   * the details with the reason. The allocation and the order status never
   * change; the previous revision stays readable and printable.
   */
  async correct(
    id: string,
    input: CorrectWaybillCommand,
    context: CommandContext,
  ): Promise<WaybillDetail> {
    const { prisma, audit } = this.deps;
    this.assertWaybillDate(input.waybillDate);
    await prisma.$transaction(async (tx) => {
      const current = await lockWaybill(tx, id);
      assertVersion(current.version, input.version);
      if (current.status === 'REVERSED') {
        throw errors.conflict('A reversed waybill cannot be corrected');
      }
      const tariffReturnUsd = input.tariffReturnUsd ?? null;
      if (current.shipmentType === 'CONTAINER' && tariffReturnUsd === null) {
        throw errors.validation({ tariffReturnUsd: RETURN_TARIFF_REQUIRED });
      }
      if (current.shipmentType === 'BULK' && tariffReturnUsd !== null) {
        throw errors.validation({ tariffReturnUsd: RETURN_TARIFF_BULK });
      }

      const details = detailColumns(input);
      const before = detailValues(current);
      const after = detailValues(details);
      const changes: Record<string, { from: string | null; to: string | null }> = {};
      for (const field of DETAIL_FIELDS) {
        if (before[field] !== after[field]) {
          changes[field] = { from: before[field], to: after[field] };
        }
      }
      if (Object.keys(changes).length === 0) {
        throw errors.validation({ reason: 'Change at least one waybill detail to correct it' });
      }

      const revision = current.revision + 1;
      await updateVersioned(() =>
        tx.waybill.update({
          where: { id, version: input.version },
          data: {
            ...details,
            revision,
            version: { increment: 1 },
            updatedByUserId: context.actor.id,
          },
        }),
      );
      await tx.waybillRevision.create({
        data: {
          waybillId: id,
          revision,
          ...details,
          reason: input.reason,
          createdByUserId: context.actor.id,
        },
      });
      await audit.record(
        {
          action: 'waybill.corrected',
          entityType: 'waybill',
          entityId: id,
          actor: context.actor,
          request: context.request,
          changes,
          metadata: { waybillNumber: current.waybillNumber, revision, reason: input.reason },
        },
        tx,
      );
    });
    return this.get(id);
  }

  /** What reversing the waybill now would do (the reversal screen's impact preview). */
  async reversalPreview(id: string): Promise<WaybillReversalPreview> {
    const { prisma } = this.deps;
    const waybill = await prisma.waybill.findUnique({
      where: { id },
      select: { orderId: true, status: true, quantity: true, lines: true },
    });
    if (!waybill) throw errors.notFound();
    if (waybill.status === 'REVERSED') throw errors.conflict('This waybill is already reversed');
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: waybill.orderId },
      select: { id: true, orderNumber: true, status: true, customerId: true },
    });
    const shipment = await readShipment(prisma, order);
    const shippedAfter = shipment.shipped.minus(waybill.quantity);
    return {
      orderStatusBefore: order.status,
      orderStatusAfter: shipmentStatus(
        shipment.required.toFixed(4),
        shippedAfter.toFixed(4),
        shipment.preShipmentStatus,
      ),
      unit: shipment.unit,
      shippedBefore: quantityToString(shipment.shipped, shipment.unit),
      shippedAfter: quantityToString(shippedAfter, shipment.unit),
      remainingBefore: quantityToString(shipment.required.minus(shipment.shipped), shipment.unit),
      remainingAfter: quantityToString(shipment.required.minus(shippedAfter), shipment.unit),
      releasedContainers: waybill.lines.flatMap((line) =>
        line.containerNumber === null ? [] : [line.containerNumber],
      ),
      blockingContainers:
        order.status === 'COMPLETED' ? await containersTakenElsewhere(prisma, order.id) : [],
    };
  }

  /**
   * Reverses a committed waybill (spec 5.2; ADR 0008): needs a reason and the
   * number typed again; releases the allocation (its containers become
   * available again) and moves the order to the status its remaining
   * waybills call for. A reversed waybill is final and stays readable.
   */
  async reverse(
    id: string,
    input: ReverseWaybillCommand,
    context: CommandContext,
  ): Promise<WaybillDetail> {
    const { prisma, audit, clock } = this.deps;
    try {
      await prisma.$transaction(async (tx) => {
        const current = await lockWaybill(tx, id);
        assertVersion(current.version, input.version);
        if (current.status === 'REVERSED') {
          throw errors.conflict('This waybill is already reversed');
        }
        if (input.confirmation !== current.waybillNumber) {
          throw errors.validation({
            confirmation: `Type ${current.waybillNumber} exactly to confirm the reversal`,
          });
        }
        const order = await this.deps.orders.lock(tx, current.orderId);
        if (!order) throw new Error('The order of a waybill must exist');
        if (order.status === 'COMPLETED') {
          const blocking = await containersTakenElsewhere(tx, order.id);
          if (blocking.length > 0) throw reopenConflict(order, blocking);
        }
        const shipment = await readShipment(tx, order);
        const shippedAfter = shipment.shipped.minus(current.quantity);
        const target = shipmentStatus(
          shipment.required.toFixed(4),
          shippedAfter.toFixed(4),
          shipment.preShipmentStatus,
        );

        const reversedAt = clock.now();
        await updateVersioned(() =>
          tx.waybill.update({
            where: { id, version: input.version },
            data: {
              status: 'REVERSED',
              reversedAt,
              reversedByUserId: context.actor.id,
              reversalReason: input.reason,
              reversalOrderStatusBefore: order.status,
              reversalOrderStatusAfter: target,
              version: { increment: 1 },
              updatedByUserId: context.actor.id,
            },
          }),
        );
        await tx.waybillLine.updateMany({
          where: { waybillId: id, releasedAt: null },
          data: { releasedAt: reversedAt },
        });
        const statusAfter = await this.deps.orders.applyShipmentStatus(
          tx,
          order,
          target,
          {
            reason: `Waybill ${current.waybillNumber} reversed`,
            waybillNumber: current.waybillNumber,
          },
          context,
        );
        await audit.record(
          {
            action: 'waybill.reversed',
            entityType: 'waybill',
            entityId: id,
            actor: context.actor,
            request: context.request,
            changes: { status: { from: 'COMMITTED', to: 'REVERSED' } },
            metadata: {
              waybillNumber: current.waybillNumber,
              orderNumber: order.orderNumber,
              reason: input.reason,
              released: quantityToString(current.quantity, shipment.unit),
              unit: shipment.unit,
              orderStatusBefore: order.status,
              orderStatusAfter: statusAfter,
            },
          },
          tx,
        );
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        // A container number was taken by another open order between the check and the update.
        throw errors.conflict(
          'A container of this order is now on another open order, so the order cannot reopen. Reload and try again',
        );
      }
      throw error;
    }
    return this.get(id);
  }

  /**
   * Records a PDF copy of a revision and returns it (spec WB 05, WB 07). The
   * first copy of a revision is its issue; every later copy is a reprint and
   * needs a reason. Copies of a superseded revision or a reversed waybill are
   * marked across the page.
   */
  async output(
    id: string,
    input: WaybillOutputCommand,
    context: CommandContext,
  ): Promise<WaybillPdfCopy> {
    const { prisma, audit } = this.deps;
    return prisma.$transaction(async (tx) => {
      const current = await lockWaybill(tx, id);
      if (input.revision > current.revision) {
        throw errors.validation({ revision: `Revision ${String(input.revision)} does not exist` });
      }
      const previous = await tx.waybillOutput.aggregate({
        where: { waybillId: id, revision: input.revision },
        _max: { sequence: true },
      });
      const sequence = (previous._max.sequence ?? 0) + 1;
      const reprint = sequence > 1;
      const reason = reprint ? (input.reason ?? null) : null;
      if (reprint && reason === null) {
        throw errors.validation({
          reason: `Revision ${String(input.revision)} was already issued. Enter the reason for this reprint`,
        });
      }
      await tx.waybillOutput.create({
        data: {
          waybillId: id,
          revision: input.revision,
          purpose: input.purpose,
          sequence,
          reason,
          createdByUserId: context.actor.id,
        },
      });

      const content = await pdfContent(tx, id, input.revision, current);
      const pdf = await renderWaybillPdf(content);
      await audit.record(
        {
          action: input.purpose === 'PRINT' ? 'waybill.printed' : 'waybill.downloaded',
          entityType: 'waybill',
          entityId: id,
          actor: context.actor,
          request: context.request,
          metadata: {
            waybillNumber: current.waybillNumber,
            revision: input.revision,
            copy: sequence,
            reprint,
            reason,
            watermark: content.watermark,
          },
        },
        tx,
      );
      return {
        fileName: `${current.waybillNumber}-rev${String(input.revision)}.pdf`,
        content: pdf,
        sequence,
      };
    });
  }

  private assertWaybillDate(date: string): void {
    assertNotInFuture(this.deps.clock, date, 'waybillDate', FUTURE_DATE);
    if (date < EARLIEST_DATE) {
      throw errors.validation({ waybillDate: 'The waybill date cannot be before 2000' });
    }
  }
}

/**
 * The number as shipped, or without its spaces and dashes the number of the
 * container shipped. Reversed waybills are found too: they stay on record.
 */
function searchConditions(search: string): Prisma.WaybillWhereInput[] {
  const text = containsText(search);
  const key = containerSearchKey(search);
  return [
    { waybillNumber: text },
    { order: { is: { orderNumber: text } } },
    { order: { is: { customer: { is: { companyName: text } } } } },
    { order: { is: { customer: { is: { code: text } } } } },
    { driverName: text },
    { vehiclePlate: text },
    { lines: { some: { containerNumber: text } } },
    ...(key === undefined
      ? []
      : [{ lines: { some: { container: { is: { numberKey: { contains: key } } } } } }]),
  ];
}

/** Locks the waybill FOR UPDATE until the transaction ends. */
async function lockWaybill(tx: DbClient, id: string) {
  if (!(await lockRow(tx, 'waybills', id, 'update'))) throw errors.notFound();
  return tx.waybill.findUniqueOrThrow({ where: { id } });
}

/** Copies made of each waybill's current revision. */
async function currentRevisionOutputs(
  tx: DbClient,
  waybills: readonly { readonly id: string; readonly revision: number }[],
): Promise<Map<string, number>> {
  if (waybills.length === 0) return new Map();
  const rows = await tx.waybillOutput.groupBy({
    by: ['waybillId', 'revision'],
    where: { waybillId: { in: waybills.map((waybill) => waybill.id) } },
    _count: { _all: true },
  });
  const revisionOf = new Map(waybills.map((waybill) => [waybill.id, waybill.revision]));
  const result = new Map<string, number>();
  for (const row of rows) {
    if (revisionOf.get(row.waybillId) === row.revision) result.set(row.waybillId, row._count._all);
  }
  return result;
}

/** The order's requirement, what committed waybills ship and its pre-shipment status. */
async function readShipment(tx: DbClient, order: LockedOrder): Promise<OrderShipment> {
  const row = await tx.order.findUniqueOrThrow({
    where: { id: order.id },
    select: {
      shipmentType: true,
      planned20ft: true,
      planned40ft: true,
      bulkQuantity: true,
      bulkQuantityUnit: true,
      goodsDescription: true,
    },
  });
  const facts = (await orderShipmentFacts(tx, [order.id])).get(order.id);
  if (!facts) throw new Error('Shipment facts missing for the order');
  const container = row.shipmentType === 'CONTAINER';
  return {
    order,
    shipmentType: row.shipmentType,
    unit: container ? 'CONTAINER' : (row.bulkQuantityUnit ?? 'MT'),
    bulkUnit: container ? null : row.bulkQuantityUnit,
    required: container
      ? new Prisma.Decimal((row.planned20ft ?? 0) + (row.planned40ft ?? 0))
      : (row.bulkQuantity ?? new Prisma.Decimal(0)),
    shipped: facts.shipped,
    preShipmentStatus: facts.preShipmentStatus,
    goodsDescription: row.goodsDescription,
  };
}

function remainingMessage(shipment: OrderShipment): string {
  const remaining = shipment.required.minus(shipment.shipped);
  if (shipment.unit === 'CONTAINER') {
    return `Only ${remaining.toFixed(0)} container(s) remain to ship`;
  }
  // "750.0000" as "750", "12.5000" as "12.5".
  const quantity = remaining.toFixed(4).replace(/\.?0+$/, '');
  return `Only ${quantity} ${BULK_QUANTITY_UNIT_LABELS[shipment.unit]} remain to ship`;
}

interface LineColumns {
  readonly containerId: string | null;
  readonly containerNumber: string | null;
  readonly sealNumber: string | null;
  readonly size: 'FT20' | 'FT40' | null;
  readonly weightKg: Prisma.Decimal | null;
  readonly quantity: Prisma.Decimal;
}

/**
 * The selected containers must be active containers of the order that no
 * committed waybill carries (client: "only containers that have not yet been
 * waybilled are shown"). Each becomes a line with its details as they are.
 */
async function containerLines(
  tx: DbClient,
  order: LockedOrder,
  containerIds: readonly string[],
): Promise<LineColumns[]> {
  const rows = await tx.orderContainer.findMany({
    where: { id: { in: [...containerIds] }, orderId: order.id, removedAt: null },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const carried = await tx.waybillLine.findMany({
    where: { containerId: { in: [...containerIds] }, releasedAt: null },
    select: { containerId: true, waybill: { select: { waybillNumber: true } } },
  });
  const carriedBy = new Map(carried.map((line) => [line.containerId, line.waybill.waybillNumber]));
  const fields: Record<string, string> = {};
  containerIds.forEach((containerId, index) => {
    const waybillNumber = carriedBy.get(containerId);
    if (!byId.has(containerId)) {
      fields[`containerIds.${String(index)}`] =
        `This container is not on order ${order.orderNumber}. Reload the order`;
    } else if (waybillNumber !== undefined) {
      fields[`containerIds.${String(index)}`] =
        `${byId.get(containerId)?.containerNumber ?? 'This container'} is already on waybill ${waybillNumber}`;
    }
  });
  if (Object.keys(fields).length > 0) {
    throw errors.conflict('A selected container is not available', fields);
  }
  return containerIds.map((containerId) => {
    const row = byId.get(containerId);
    if (!row) throw new Error('Container vanished after validation');
    return {
      containerId: row.id,
      containerNumber: row.containerNumber,
      sealNumber: row.sealNumber,
      size: row.size,
      weightKg: row.weightKg,
      quantity: new Prisma.Decimal(1),
    };
  });
}

function bulkLine(order: LockedOrder, quantity: string, shipment: OrderShipment): LineColumns {
  const remaining = shipment.required.minus(shipment.shipped);
  if (!remaining.isPositive() || remaining.isZero()) {
    throw errors.conflict(`Nothing remains to ship on order ${order.orderNumber}`);
  }
  const value = new Prisma.Decimal(quantity);
  if (value.greaterThan(remaining)) {
    throw errors.validation({ quantity: remainingMessage(shipment) });
  }
  return {
    containerId: null,
    containerNumber: null,
    sealNumber: null,
    size: null,
    weightKg: null,
    quantity: value,
  };
}

/**
 * Containers of an order that another open order now has (they were reused
 * after this order was Completed): reopening this order would put the same
 * container on two open orders (ADR 0006).
 */
async function containersTakenElsewhere(
  tx: DbClient,
  orderId: string,
): Promise<{ containerNumber: string; orderNumber: string }[]> {
  const own = await tx.orderContainer.findMany({
    where: { orderId, removedAt: null },
    select: { containerNumber: true, numberKey: true },
  });
  if (own.length === 0) return [];
  const taken = await tx.orderContainer.findMany({
    where: {
      numberKey: { in: own.map((row) => row.numberKey) },
      removedAt: null,
      orderOpen: true,
      orderId: { not: orderId },
    },
    select: { numberKey: true, order: { select: { orderNumber: true } } },
  });
  const holders = new Map(taken.map((row) => [row.numberKey, row.order.orderNumber]));
  return own.flatMap((row) => {
    const holder = holders.get(row.numberKey);
    return holder === undefined
      ? []
      : [{ containerNumber: row.containerNumber, orderNumber: holder }];
  });
}

function reopenConflict(
  order: LockedOrder,
  blocking: readonly { containerNumber: string; orderNumber: string }[],
) {
  const list = blocking
    .map((entry) => `${entry.containerNumber} (order ${entry.orderNumber})`)
    .join(', ');
  return errors.conflict(
    `Order ${order.orderNumber} cannot reopen: ${list} ${blocking.length === 1 ? 'is' : 'are'} now on another open order`,
  );
}

function detailColumns(input: CreateWaybillCommand | CorrectWaybillCommand) {
  return {
    driverName: input.driverName,
    vehiclePlate: input.vehiclePlate,
    waybillDate: dateOnlyToDb(input.waybillDate),
    checkpoint: input.checkpoint,
    finalDestination: input.finalDestination,
    inspectionLocation: input.inspectionLocation,
    weightKg: new Prisma.Decimal(input.weightKg),
    tariffDestinationUsd: new Prisma.Decimal(input.tariffDestinationUsd),
    tariffReturnUsd:
      input.tariffReturnUsd === null || input.tariffReturnUsd === undefined
        ? null
        : new Prisma.Decimal(input.tariffReturnUsd),
    goodsDescription: input.goodsDescription,
  };
}

/** Audit view of the details: dates as `YYYY-MM-DD`, amounts at database precision. */
function detailValues(row: ReturnType<typeof detailColumns>): DetailValues {
  return {
    driverName: row.driverName,
    vehiclePlate: row.vehiclePlate,
    waybillDate: dateOnlyFromDb(row.waybillDate),
    checkpoint: row.checkpoint,
    finalDestination: row.finalDestination,
    inspectionLocation: row.inspectionLocation,
    weightKg: row.weightKg.toFixed(4),
    tariffDestinationUsd: moneyToString(row.tariffDestinationUsd),
    tariffReturnUsd: row.tariffReturnUsd === null ? null : moneyToString(row.tariffReturnUsd),
    goodsDescription: row.goodsDescription,
  };
}

/** The content of one revision's PDF, with the watermark when it is not the valid waybill. */
async function pdfContent(
  tx: DbClient,
  id: string,
  revision: number,
  current: { readonly status: 'COMMITTED' | 'REVERSED'; readonly revision: number },
): Promise<WaybillPdfContent> {
  const waybill = await tx.waybill.findUniqueOrThrow({
    where: { id },
    include: {
      order: {
        select: {
          orderNumber: true,
          customer: { select: { companyName: true, telephone: true } },
        },
      },
      lines: { orderBy: [{ containerNumber: 'asc' }, { id: 'asc' }] },
      revisions: { where: { revision } },
    },
  });
  const row = waybill.revisions[0];
  if (!row) throw errors.notFound();
  const watermark =
    current.status === 'REVERSED'
      ? 'REVERSED - NOT VALID'
      : revision < current.revision
        ? `SUPERSEDED BY REVISION ${String(current.revision)}`
        : null;
  return {
    waybillNumber: waybill.waybillNumber,
    orderNumber: waybill.order.orderNumber,
    customerName: waybill.order.customer.companyName,
    customerTelephone: waybill.order.customer.telephone,
    revision,
    revisionCreatedAt: row.createdAt,
    details: {
      driverName: row.driverName,
      vehiclePlate: row.vehiclePlate,
      waybillDate: dateOnlyFromDb(row.waybillDate),
      checkpoint: row.checkpoint,
      finalDestination: row.finalDestination,
      inspectionLocation: row.inspectionLocation,
      weightKg: row.weightKg.toFixed(4),
      tariffDestinationUsd: moneyToString(row.tariffDestinationUsd),
      tariffReturnUsd: row.tariffReturnUsd === null ? null : moneyToString(row.tariffReturnUsd),
      goodsDescription: row.goodsDescription,
    },
    containers: waybill.lines.flatMap((line) =>
      line.containerNumber !== null &&
      line.sealNumber !== null &&
      line.size !== null &&
      line.weightKg !== null
        ? [
            {
              containerNumber: line.containerNumber,
              sealNumber: line.sealNumber,
              size: line.size,
              weightKg: line.weightKg.toFixed(4),
            },
          ]
        : [],
    ),
    bulk:
      waybill.quantityUnit === null
        ? null
        : { quantity: waybill.quantity.toFixed(4), unit: waybill.quantityUnit },
    watermark,
  };
}
