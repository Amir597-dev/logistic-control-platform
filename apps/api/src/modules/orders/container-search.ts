import { containerNumberKey } from '@lcs/contracts';

import { containsText } from '../../lib/persistence.js';
import type { DbClient, Prisma } from '../../lib/prisma.js';

/** What a container number may consist of: letters, digits, spaces and any kind of dash. */
const CONTAINER_TEXT = /^[A-Z0-9\s\p{Dash_Punctuation}]+$/iu;

/**
 * The letters and digits of a search that may be (part of) a container number,
 * to compare with `number_key`: "mscu 663201-4" gives "MSCU6632014". Undefined
 * when nothing is left to compare, or when the search has other characters:
 * keeping only the "7" of a name in another script would match most orders.
 */
export function containerSearchKey(search: string): string | undefined {
  if (!CONTAINER_TEXT.test(search)) return undefined;
  return containerNumberKey(search) || undefined;
}

/**
 * Containers on an order whose number matches the search, with or without its
 * spaces and dashes. A removed container no longer finds its order.
 */
export function containerSearch(search: string): Prisma.OrderContainerWhereInput {
  const key = containerSearchKey(search);
  return {
    removedAt: null,
    OR: [
      { containerNumber: containsText(search) },
      ...(key === undefined ? [] : [{ numberKey: { contains: key } }]),
    ],
  };
}

/**
 * The container number that matched the search, by order id, for the order
 * pickers. An order with several matches gives the first in number order.
 */
export async function matchedContainers(
  db: DbClient,
  orderIds: readonly string[],
  search: string | undefined,
): Promise<ReadonlyMap<string, string>> {
  if (!search || orderIds.length === 0) return new Map();
  const rows = await db.orderContainer.findMany({
    where: { orderId: { in: [...orderIds] }, ...containerSearch(search) },
    distinct: ['orderId'],
    orderBy: [{ orderId: 'asc' }, { numberKey: 'asc' }],
    select: { orderId: true, containerNumber: true },
  });
  return new Map(rows.map((row) => [row.orderId, row.containerNumber]));
}
