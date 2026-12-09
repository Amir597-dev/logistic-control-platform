import type { DbClient } from '../../lib/prisma.js';
import type { OpenOrderReader } from '../master-data/index.js';

/**
 * Answers master data's question "does this customer or agent have open
 * orders?" (ADR 0006), so a customer or agent with an order that is not
 * Completed cannot be archived. The `parties_prevent_archive_with_open_orders`
 * database trigger enforces the same rule.
 */
export class PrismaOpenOrderReader implements OpenOrderReader {
  async hasOpenOrders(
    tx: DbClient,
    party: { readonly customerId: string } | { readonly agentId: string },
  ): Promise<boolean> {
    const order = await tx.order.findFirst({
      where: { ...party, status: { not: 'COMPLETED' } },
      select: { id: true },
    });
    return order !== null;
  }
}
