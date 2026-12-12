import { type OrderStatus, operationStatusPath } from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import { lockRow } from '../../lib/persistence.js';
import type { DbClient } from '../../lib/prisma.js';
import type { AuditService } from '../audit/index.js';
import { canTransition } from './order-status.js';

/** The order an operation or waybill is being posted to, read under a row lock. */
export interface LockedOrder {
  readonly id: string;
  readonly orderNumber: string;
  readonly status: OrderStatus;
  readonly customerId: string;
}

interface OrderProgressDeps {
  readonly audit: AuditService;
}

/**
 * Status changes caused by posted operations. The operations module calls it
 * inside the transaction that creates the operation, so the operation, its
 * File Number and the status change commit or roll back together (spec 5.1).
 * Every step is a separate, audited update, because the database state
 * machine (orders_check_write) allows one step at a time.
 */
export class OrderProgress {
  constructor(private readonly deps: OrderProgressDeps) {}

  /** Locks the order FOR UPDATE until the transaction ends; undefined when it does not exist. */
  async lockForOperation(tx: DbClient, orderId: string): Promise<LockedOrder | undefined> {
    return this.lock(tx, orderId);
  }

  /** Locks the order FOR UPDATE until the transaction ends; undefined when it does not exist. */
  async lock(tx: DbClient, orderId: string): Promise<LockedOrder | undefined> {
    if (!(await lockRow(tx, 'orders', orderId, 'update'))) return undefined;
    const row = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { id: true, orderNumber: true, status: true, customerId: true },
    });
    return row;
  }

  /**
   * Applies the status effect of a posted operation and returns the status
   * the order ends in. Increments the order version on every change, so an
   * order edit opened before meets a version conflict.
   */
  async applyOperationPosted(
    tx: DbClient,
    order: LockedOrder,
    operation: { readonly fileNumber: string; readonly no9Approved: boolean },
    context: CommandContext,
  ): Promise<OrderStatus> {
    let status = order.status;
    for (const next of operationStatusPath(order.status, operation.no9Approved)) {
      if (!canTransition(status, next)) {
        throw new Error(`Order status cannot change from ${status} to ${next}`);
      }
      const reason =
        next === 'GOODS_IN_FREEZONE'
          ? `No9 Approved operation ${operation.fileNumber} posted`
          : `Operation ${operation.fileNumber} posted`;
      await tx.order.update({
        where: { id: order.id },
        data: {
          status: next,
          updatedByUserId: context.actor.id,
          version: { increment: 1 },
          statusChanges: {
            create: {
              fromStatus: status,
              toStatus: next,
              changedByUserId: context.actor.id,
              reason,
            },
          },
        },
      });
      await this.deps.audit.record(
        {
          action: 'order.status.changed',
          entityType: 'order',
          entityId: order.id,
          actor: context.actor,
          request: context.request,
          changes: { status: { from: status, to: next } },
          metadata: { orderNumber: order.orderNumber, reason, fileNumber: operation.fileNumber },
        },
        tx,
      );
      status = next;
    }
    return status;
  }

  /**
   * Moves the order to the status its committed waybills call for (spec 5.1,
   * 5.2; ADR 0008), as one audited step with a status-history row, and
   * increments the order version. Nothing happens when the status already is
   * the target.
   */
  async applyShipmentStatus(
    tx: DbClient,
    order: LockedOrder,
    target: OrderStatus,
    cause: { readonly reason: string; readonly waybillNumber: string },
    context: CommandContext,
  ): Promise<OrderStatus> {
    if (order.status === target) return target;
    if (!canTransition(order.status, target)) {
      throw new Error(`Order status cannot change from ${order.status} to ${target}`);
    }
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: target,
        updatedByUserId: context.actor.id,
        version: { increment: 1 },
        statusChanges: {
          create: {
            fromStatus: order.status,
            toStatus: target,
            changedByUserId: context.actor.id,
            reason: cause.reason,
          },
        },
      },
    });
    await this.deps.audit.record(
      {
        action: 'order.status.changed',
        entityType: 'order',
        entityId: order.id,
        actor: context.actor,
        request: context.request,
        changes: { status: { from: order.status, to: target } },
        metadata: {
          orderNumber: order.orderNumber,
          reason: cause.reason,
          waybillNumber: cause.waybillNumber,
        },
      },
      tx,
    );
    return target;
  }
}
