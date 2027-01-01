import {
  MAX_PLACE_SUGGESTIONS,
  MAX_WAYBILL_OPTIONS,
  WAYBILL_ORDER_STATUSES,
  type WaybillAllocation,
  type WaybillOrderMatch,
  type WaybillOrderOptionsQuery,
  type WaybillPlaceSuggestionsQuery,
} from '@lcs/contracts';

import { errors } from '../../lib/errors.js';
import { containsText } from '../../lib/persistence.js';
import { Prisma, type PrismaClient } from '../../lib/prisma.js';
import { containerSearch, matchedContainers } from '../orders/index.js';
import { ORDER_SELECT, orderShipmentFacts, toWaybillOrder } from './waybill-mapping.js';

interface WaybillLookupServiceDeps {
  readonly prisma: PrismaClient;
}

/**
 * Read-only helpers of the waybill screens: the orders to pick, the
 * allocation step (order bar and containers) and place suggestions.
 * Committing checks everything again.
 */
export class WaybillLookupService {
  constructor(private readonly deps: WaybillLookupServiceDeps) {}

  /** Orders by number, goods, customer or container; `open` keeps those that take waybills (ADR 0008). */
  async orderOptions(query: WaybillOrderOptionsQuery): Promise<WaybillOrderMatch[]> {
    const { prisma } = this.deps;
    const text = query.search ? containsText(query.search) : undefined;
    const rows = await prisma.order.findMany({
      where: {
        ...(query.scope === 'open' ? { status: { in: [...WAYBILL_ORDER_STATUSES] } } : {}),
        ...(query.search && text
          ? {
              OR: [
                { orderNumber: text },
                { goodsDescription: text },
                { customer: { is: { code: text } } },
                { customer: { is: { customerName: text } } },
                { customer: { is: { companyName: text } } },
                { containers: { some: containerSearch(query.search) } },
              ],
            }
          : {}),
      },
      orderBy: [{ orderDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_WAYBILL_OPTIONS,
      select: ORDER_SELECT,
    });
    const orderIds = rows.map((row) => row.id);
    const [facts, matched] = await Promise.all([
      orderShipmentFacts(prisma, orderIds),
      matchedContainers(prisma, orderIds, query.search),
    ]);
    return rows.flatMap((row) => {
      const fact = facts.get(row.id);
      return fact
        ? [{ ...toWaybillOrder(row, fact), matchedContainer: matched.get(row.id) ?? null }]
        : [];
    });
  }

  /**
   * The allocation step of an order: its bar and, for a container order, its
   * recorded containers with the committed waybill carrying each (available
   * ones first), plus how many planned containers have no number yet.
   */
  async allocation(orderId: string): Promise<WaybillAllocation> {
    const { prisma } = this.deps;
    const row = await prisma.order.findUnique({ where: { id: orderId }, select: ORDER_SELECT });
    if (!row) throw errors.notFound();
    const fact = (await orderShipmentFacts(prisma, [orderId])).get(orderId);
    if (!fact) throw new Error('Shipment facts missing for the order');
    const order = toWaybillOrder(row, fact);
    if (row.shipmentType === 'BULK') return { order, containers: [], unrecordedContainers: 0 };

    const containers = await prisma.orderContainer.findMany({
      where: { orderId, removedAt: null },
      orderBy: [{ size: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      include: {
        waybillLines: {
          where: { releasedAt: null },
          select: { waybill: { select: { id: true, waybillNumber: true } } },
        },
      },
    });
    const options = containers.map((container) => ({
      id: container.id,
      containerNumber: container.containerNumber,
      sealNumber: container.sealNumber,
      size: container.size,
      weightKg: container.weightKg.toFixed(4),
      waybill: container.waybillLines[0]?.waybill ?? null,
    }));
    const planned = (row.planned20ft ?? 0) + (row.planned40ft ?? 0);
    return {
      order,
      containers: [
        ...options.filter((option) => option.waybill === null),
        ...options.filter((option) => option.waybill !== null),
      ],
      unrecordedContainers: Math.max(planned - containers.length, 0),
    };
  }

  /**
   * Checkpoints or final destinations used on earlier waybills, most used
   * first (ADR 0008: free text with suggestions, no master list).
   */
  async placeSuggestions(query: WaybillPlaceSuggestionsQuery): Promise<string[]> {
    const column = Prisma.raw(
      query.field === 'checkpoint' ? '"checkpoint"' : '"final_destination"',
    );
    const pattern = query.search ? `%${query.search.replace(/[\\%_]/g, '\\$&')}%` : '%';
    const rows = await this.deps.prisma.$queryRaw<{ value: string }[]>`
      SELECT ${column} AS "value"
      FROM "waybill_revisions"
      WHERE ${column} ILIKE ${pattern}
      GROUP BY ${column}
      ORDER BY count(*) DESC, ${column} ASC
      LIMIT ${MAX_PLACE_SUGGESTIONS}`;
    return rows.map((row) => row.value);
  }
}
