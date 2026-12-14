import type { CommandContext } from '../../http/auth-context.js';
import type { DbClient } from '../../lib/prisma.js';

/**
 * What the orders module needs from the ledger (Phase 7; ADR 0009): after
 * every write of an order its charge lines in force must be posted to the
 * order's customer, and lines that were superseded (or posted to a former
 * customer) reversed. The finance module implements it, so orders never
 * import finance (one-way dependency, as with ShipmentReader). Called in the
 * order's transaction, with the order row locked.
 */
export interface OrderChargeLedger {
  syncOrderCharges(tx: DbClient, orderId: string, context: CommandContext): Promise<void>;
}
