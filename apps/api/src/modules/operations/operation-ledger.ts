import type { CommandContext } from '../../http/auth-context.js';
import type { DbClient } from '../../lib/prisma.js';

/**
 * What the operations module needs from the ledger (Phase 7; ADR 0007, ADR
 * 0009): a posted operation debits its customer and its Paid-by employee; a
 * correction that changes the amount posts the USD difference to both. The
 * finance module implements it, so operations never import finance. Called
 * in the operation's transaction, after the operation (and its version) is
 * written.
 */
export interface OperationLedger {
  postOperation(tx: DbClient, operationId: string, context: CommandContext): Promise<void>;
  postCorrection(tx: DbClient, operationId: string, context: CommandContext): Promise<void>;
}
