import { formatLedgerNumber } from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import { moneyToString, rateToString } from '../../lib/persistence.js';
import type { DbClient, Prisma } from '../../lib/prisma.js';
import type { AuditService } from '../audit/index.js';
import { allocateSequence } from './finance-numbers.js';

/** What a posting supplies; the number, poster and time come from the writer. */
export type LedgerPosting = Omit<
  Prisma.LedgerTransactionUncheckedCreateInput,
  'id' | 'number' | 'sequence' | 'postedByUserId' | 'postedAt'
>;

export interface PostedEntry {
  readonly id: string;
  readonly number: string;
}

/**
 * The only writer of ledger transactions (spec section 5.4): allocates the
 * next FTX- number, inserts the entry and records the audit event, all in the
 * caller's transaction. Entries are never updated; the database refuses it.
 */
export class LedgerWriter {
  constructor(private readonly audit: AuditService) {}

  async post(
    tx: DbClient,
    posting: LedgerPosting,
    context: CommandContext,
    auditMetadata: Readonly<Record<string, unknown>> = {},
  ): Promise<PostedEntry> {
    const sequence = await allocateSequence(tx, 'LEDGER');
    const number = formatLedgerNumber(sequence);
    const row = await tx.ledgerTransaction.create({
      data: { ...posting, number, sequence, postedByUserId: context.actor.id },
      select: {
        id: true,
        kind: true,
        accountType: true,
        customerId: true,
        employeeId: true,
        direction: true,
        currency: true,
        amount: true,
        unitsPerUsd: true,
        amountUsd: true,
        reversesId: true,
      },
    });
    await this.audit.record(
      {
        action: row.kind === 'REVERSAL' ? 'ledger.reversal.posted' : 'ledger.posted',
        entityType: 'ledger-transaction',
        entityId: row.id,
        actor: context.actor,
        request: context.request,
        metadata: {
          number,
          kind: row.kind,
          accountType: row.accountType,
          accountId: row.customerId ?? row.employeeId,
          direction: row.direction,
          currency: row.currency,
          amount: moneyToString(row.amount),
          unitsPerUsd: rateToString(row.unitsPerUsd),
          amountUsd: moneyToString(row.amountUsd),
          ...(row.reversesId ? { reversesId: row.reversesId } : {}),
          ...auditMetadata,
        },
      },
      tx,
    );
    return { id: row.id, number };
  }
}
