import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import type { DbClient } from '../../lib/prisma.js';
import type { AuditService } from '../audit/index.js';

interface CustomerInitialsDeps {
  readonly audit: AuditService;
  readonly clock: Clock;
}

/**
 * The File Number prefix of a customer: its initials (ADR 0005). Issuing a
 * customer's first File Number locks the initials for good, in the same
 * transaction, and increments the customer's version, so an edit of the
 * customer read before then fails with VERSION_CONFLICT instead of reaching
 * the `customers_protect_initials` trigger. Operations call this; customers
 * stay owned by master data.
 */
export class CustomerInitials {
  constructor(private readonly deps: CustomerInitialsDeps) {}

  /** Returns the customer's initials, locking them first when needed. */
  async lockForFileNumber(
    tx: DbClient,
    customerId: string,
    context: CommandContext,
  ): Promise<string> {
    const customer = await tx.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { code: true, initials: true, initialsLockedAt: true },
    });
    if (customer.initialsLockedAt !== null) return customer.initials;

    const locked = await tx.customer.updateMany({
      where: { id: customerId, initialsLockedAt: null },
      data: { initialsLockedAt: this.deps.clock.now(), version: { increment: 1 } },
    });
    if (locked.count === 1) {
      await this.deps.audit.record(
        {
          action: 'customer.initials.locked',
          entityType: 'customer',
          entityId: customerId,
          actor: context.actor,
          request: context.request,
          metadata: { code: customer.code, initials: customer.initials },
        },
        tx,
      );
    }
    return customer.initials;
  }
}
