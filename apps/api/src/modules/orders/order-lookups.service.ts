import {
  MAX_PARTY_OPTIONS,
  type OrderAgentOption,
  type OrderChargePreviewQuery,
  type OrderCharges,
  type OrderCustomerOption,
  type OrderNumberAvailability,
  type OrderNumberAvailabilityQuery,
  type OrderPartyOptionsQuery,
} from '@lcs/contracts';

import { archiveStatusWhere, containsText, moneyToString } from '../../lib/persistence.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { OrderChargeCalculator } from './charge-calculator.js';
import { decimalToString } from './order-mapping.js';

interface OrderLookupServiceDeps {
  readonly prisma: PrismaClient;
  readonly charges: OrderChargeCalculator;
}

/**
 * Read-only helpers of the order form and list: early warning for a taken
 * order number, the charge preview, and the customers and agents to choose
 * from. Saving an order checks everything again.
 */
export class OrderLookupService {
  constructor(private readonly deps: OrderLookupServiceDeps) {}

  async numberAvailability(query: OrderNumberAvailabilityQuery): Promise<OrderNumberAvailability> {
    const holder = await this.deps.prisma.order.findUnique({
      where: { orderNumber: query.orderNumber },
      select: { id: true },
    });
    return {
      orderNumber: query.orderNumber,
      available: holder === null || holder.id === query.exceptId,
    };
  }

  /** The charges an order with these details would receive (same calculation as saving). */
  async chargePreview(query: OrderChargePreviewQuery): Promise<OrderCharges> {
    const calculation = await this.deps.charges.calculate(
      this.deps.prisma,
      {
        shipmentType: query.shipmentType,
        planned20ft: query.planned20ft ?? 0,
        planned40ft: query.planned40ft ?? 0,
        weightTons: query.shipmentType === 'BULK' ? (query.weightTons ?? null) : null,
      },
      query.orderDate,
    );
    return {
      lines: calculation.lines.map((line) => ({
        kind: line.kind,
        quantity: decimalToString(line.quantity),
        rateUsd: moneyToString(line.rateUsd),
        amountUsd: moneyToString(line.amountUsd),
        rateEffectiveDate: line.rate.effectiveDate,
      })),
      totalUsd: moneyToString(calculation.totalUsd),
    };
  }

  /** Customers by code, customer name or company name ("CUS-00014 · Almaz Bekele · EthioAgri"). */
  async customerOptions(query: OrderPartyOptionsQuery): Promise<OrderCustomerOption[]> {
    const rows = await this.deps.prisma.customer.findMany({
      where: {
        ...archiveStatusWhere(query.status),
        ...(query.search
          ? {
              OR: [
                { code: containsText(query.search) },
                { customerName: containsText(query.search) },
                { companyName: containsText(query.search) },
              ],
            }
          : {}),
      },
      orderBy: [{ companyName: 'asc' }, { code: 'asc' }],
      take: MAX_PARTY_OPTIONS,
      select: { id: true, code: true, customerName: true, companyName: true, archivedAt: true },
    });
    return rows.map(({ archivedAt, ...customer }) => ({
      ...customer,
      archived: archivedAt !== null,
    }));
  }

  async agentOptions(query: OrderPartyOptionsQuery): Promise<OrderAgentOption[]> {
    const rows = await this.deps.prisma.agent.findMany({
      where: {
        ...archiveStatusWhere(query.status),
        ...(query.search
          ? { OR: [{ code: containsText(query.search) }, { name: containsText(query.search) }] }
          : {}),
      },
      orderBy: [{ name: 'asc' }, { code: 'asc' }],
      take: MAX_PARTY_OPTIONS,
      select: { id: true, code: true, name: true, archivedAt: true },
    });
    return rows.map(({ archivedAt, ...agent }) => ({ ...agent, archived: archivedAt !== null }));
  }
}
