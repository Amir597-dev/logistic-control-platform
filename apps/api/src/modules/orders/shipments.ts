import type { DbClient, Prisma } from '../../lib/prisma.js';

/** The committed waybill carrying a container. */
export interface ContainerWaybill {
  readonly waybillId: string;
  readonly waybillNumber: string;
}

/**
 * What the orders module needs to know about waybills (Phase 6): how much of
 * each order committed waybills ship, and which waybill carries each
 * container. The waybills module implements it, so orders never import
 * waybills (one-way dependency, as with OpenOrderReader in master data).
 */
export interface ShipmentReader {
  /** Shipped containers or bulk quantity of each order (unreleased waybill lines); absent means none. */
  shippedByOrder(tx: DbClient, orderIds: readonly string[]): Promise<Map<string, Prisma.Decimal>>;
  /** The committed waybill of each container that is on one. */
  waybillsByContainer(
    tx: DbClient,
    containerIds: readonly string[],
  ): Promise<Map<string, ContainerWaybill>>;
}
