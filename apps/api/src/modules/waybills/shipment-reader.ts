import { type DbClient, Prisma } from '../../lib/prisma.js';
import type { ContainerWaybill, ShipmentReader } from '../orders/index.js';

/**
 * Answers the orders module's questions about shipments (ADR 0008): the
 * shipped totals of orders and the committed waybill of each container. Only
 * unreleased lines count; a reversed waybill's lines are released.
 */
export class PrismaShipmentReader implements ShipmentReader {
  async shippedByOrder(
    tx: DbClient,
    orderIds: readonly string[],
  ): Promise<Map<string, Prisma.Decimal>> {
    if (orderIds.length === 0) return new Map();
    const rows = await tx.waybillLine.groupBy({
      by: ['orderId'],
      where: { orderId: { in: [...orderIds] }, releasedAt: null },
      _sum: { quantity: true },
    });
    return new Map(
      rows.map((row) => [row.orderId, row._sum.quantity ?? new Prisma.Decimal(0)] as const),
    );
  }

  async waybillsByContainer(
    tx: DbClient,
    containerIds: readonly string[],
  ): Promise<Map<string, ContainerWaybill>> {
    if (containerIds.length === 0) return new Map();
    const rows = await tx.waybillLine.findMany({
      where: { containerId: { in: [...containerIds] }, releasedAt: null },
      select: { containerId: true, waybill: { select: { id: true, waybillNumber: true } } },
    });
    const result = new Map<string, ContainerWaybill>();
    for (const row of rows) {
      if (row.containerId === null) continue;
      result.set(row.containerId, {
        waybillId: row.waybill.id,
        waybillNumber: row.waybill.waybillNumber,
      });
    }
    return result;
  }
}
