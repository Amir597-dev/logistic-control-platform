import type {
  CreateCustomerRequest,
  Customer,
  CustomerListQuery,
  Page,
  UpdateCustomerRequest,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { dateOnlyFromDb, dateOnlyToDb } from '../../lib/dates.js';
import { errors } from '../../lib/errors.js';
import {
  archiveStatusWhere,
  containsText,
  assertVersion,
  findActiveByNormalizedName,
  isUniqueViolation,
  lockRow,
  updateVersioned,
} from '../../lib/persistence.js';
import type { DbClient, Prisma, PrismaClient } from '../../lib/prisma.js';
import { type AuditService, diffFields } from '../audit/index.js';
import {
  assertNotInFuture,
  type BalanceReader,
  isoOrNull,
  type OpenOrderReader,
  pageWindow,
  sortThenCode,
  ZERO_BALANCE,
} from './shared.js';

interface CustomerServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly balances: BalanceReader;
  readonly openOrders: OpenOrderReader;
}

type CustomerRow = Prisma.CustomerGetPayload<object>;

const FIELDS = [
  'customerName',
  'companyName',
  'initials',
  'telephone',
  'tin',
  'address',
  'registrationDate',
  'remarks',
] as const;
const COMPANY_TAKEN = {
  companyName: 'An active customer with this company name already exists',
} as const;
const INITIALS_TAKEN = 'These initials are already used by another customer';
const INITIALS_LOCKED = {
  initials: 'The initials are used in issued File Numbers and can no longer change',
} as const;
const FUTURE_DATE = 'The registration date cannot be in the future';
const OPEN_ORDERS =
  'This customer has open orders. It can be archived once all of its orders are Completed';

/**
 * Customers (client "New > Customer"; spec MDM 02). A customer's initials
 * prefix its operation File Numbers (client decision 2026-12-04): unique
 * across all customers, archived ones included, and locked once the first
 * File Number is issued (Phase 5 sets `initialsLockedAt`).
 */
export class CustomerService {
  constructor(private readonly deps: CustomerServiceDeps) {}

  async list(query: CustomerListQuery): Promise<Page<Customer>> {
    const { prisma } = this.deps;
    const where: Prisma.CustomerWhereInput = {
      ...archiveStatusWhere(query.status),
      ...(query.search
        ? {
            OR: [
              { code: containsText(query.search) },
              { customerName: containsText(query.search) },
              { companyName: containsText(query.search) },
              { initials: containsText(query.search) },
              { telephone: containsText(query.search) },
              { tin: containsText(query.search) },
            ],
          }
        : {}),
    };
    const orderBy = sortThenCode<Prisma.CustomerOrderByWithRelationInput>(query);

    const [rows, total] = await Promise.all([
      prisma.customer.findMany({ where, orderBy, ...pageWindow(query) }),
      prisma.customer.count({ where }),
    ]);
    const balances = await this.deps.balances.customerBalances(rows.map((row) => row.id));
    return {
      items: rows.map((row) => toCustomer(row, balances.get(row.id))),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async get(id: string): Promise<Customer> {
    const row = await load(this.deps.prisma, id);
    return this.withBalance(row);
  }

  async create(input: CreateCustomerRequest, context: CommandContext): Promise<Customer> {
    const { prisma, audit, clock } = this.deps;
    assertNotInFuture(clock, input.registrationDate, 'registrationDate', FUTURE_DATE);
    const created = await this.mapDuplicate(
      () =>
        prisma.$transaction(async (tx) => {
          await assertCompanyNameAvailable(tx, input.companyName, undefined);
          await assertInitialsAvailable(tx, input.initials, undefined);
          const row = await tx.customer.create({
            data: {
              customerName: input.customerName,
              companyName: input.companyName,
              initials: input.initials,
              telephone: input.telephone ?? null,
              tin: input.tin ?? null,
              address: input.address ?? null,
              registrationDate: dateOnlyToDb(input.registrationDate),
              remarks: input.remarks ?? null,
            },
          });
          await audit.record(
            {
              action: 'customer.created',
              entityType: 'customer',
              entityId: row.id,
              actor: context.actor,
              request: context.request,
              changes: diffFields<Record<string, unknown>>(emptyCustomer(), summarize(row), [
                ...FIELDS,
              ]),
              metadata: { code: row.code },
            },
            tx,
          );
          return row;
        }),
      input.initials,
      undefined,
    );
    return this.withBalance(created);
  }

  async update(
    id: string,
    input: UpdateCustomerRequest,
    context: CommandContext,
  ): Promise<Customer> {
    const { prisma, audit, clock } = this.deps;
    assertNotInFuture(clock, input.registrationDate, 'registrationDate', FUTURE_DATE);
    const updated = await this.mapDuplicate(
      () =>
        prisma.$transaction(async (tx) => {
          const current = await load(tx, id);
          assertVersion(current.version, input.version);
          if (current.archivedAt !== null) {
            throw errors.conflict('Restore the customer before changing it');
          }
          if (input.companyName !== undefined) {
            await assertCompanyNameAvailable(tx, input.companyName, id);
          }
          const initialsChange =
            input.initials !== undefined && input.initials !== current.initials
              ? input.initials
              : undefined;
          if (initialsChange !== undefined) {
            // The database trigger enforces the same rule.
            if (current.initialsLockedAt !== null) {
              throw errors.conflict(INITIALS_LOCKED.initials, INITIALS_LOCKED);
            }
            await assertInitialsAvailable(tx, initialsChange, id);
          }

          const data: Prisma.CustomerUpdateInput = { version: { increment: 1 } };
          if (input.customerName !== undefined) data.customerName = input.customerName;
          if (input.companyName !== undefined) data.companyName = input.companyName;
          if (initialsChange !== undefined) data.initials = initialsChange;
          if (input.telephone !== undefined) data.telephone = input.telephone;
          if (input.tin !== undefined) data.tin = input.tin;
          if (input.address !== undefined) data.address = input.address;
          if (input.remarks !== undefined) data.remarks = input.remarks;
          if (input.registrationDate !== undefined) {
            data.registrationDate = dateOnlyToDb(input.registrationDate);
          }

          const row = await updateVersioned(() =>
            tx.customer.update({ where: { id, version: input.version }, data }),
          );
          const changes = diffFields(summarize(current), summarize(row), [...FIELDS]);
          if (Object.keys(changes).length > 0) {
            await audit.record(
              {
                action: 'customer.updated',
                entityType: 'customer',
                entityId: id,
                actor: context.actor,
                request: context.request,
                changes,
              },
              tx,
            );
          }
          return row;
        }),
      input.initials,
      id,
    );
    return this.withBalance(updated);
  }

  /**
   * Archived customers disappear from selection lists but keep their history.
   * A customer with open (not Completed) orders cannot be archived (ADR 0006).
   * The row is locked first, so an order being created for the customer at
   * the same time either commits before the check or sees the archive.
   */
  async archive(id: string, version: number, context: CommandContext): Promise<Customer> {
    const { prisma, audit, clock, openOrders } = this.deps;
    const archived = await prisma.$transaction(async (tx) => {
      if (!(await lockRow(tx, 'customers', id, 'update'))) throw errors.notFound();
      const current = await load(tx, id);
      assertVersion(current.version, version);
      if (current.archivedAt !== null) throw errors.conflict('The customer is already archived');
      if (await openOrders.hasOpenOrders(tx, { customerId: id })) {
        throw errors.conflict(OPEN_ORDERS);
      }
      const row = await updateVersioned(() =>
        tx.customer.update({
          where: { id, version },
          data: { archivedAt: clock.now(), version: { increment: 1 } },
        }),
      );
      await audit.record(
        {
          action: 'customer.archived',
          entityType: 'customer',
          entityId: id,
          actor: context.actor,
          request: context.request,
          changes: diffFields(current, row, ['archivedAt']),
        },
        tx,
      );
      return row;
    });
    return this.withBalance(archived);
  }

  async restore(id: string, version: number, context: CommandContext): Promise<Customer> {
    const { prisma, audit } = this.deps;
    // Initials are unique across archived customers too, so only the company
    // name can clash on restore.
    const restored = await this.mapDuplicate(
      () =>
        prisma.$transaction(async (tx) => {
          const current = await load(tx, id);
          assertVersion(current.version, version);
          if (current.archivedAt === null) throw errors.conflict('The customer is not archived');
          await assertCompanyNameAvailable(tx, current.companyName, id);
          const row = await updateVersioned(() =>
            tx.customer.update({
              where: { id, version },
              data: { archivedAt: null, version: { increment: 1 } },
            }),
          );
          await audit.record(
            {
              action: 'customer.restored',
              entityType: 'customer',
              entityId: id,
              actor: context.actor,
              request: context.request,
              changes: diffFields(current, row, ['archivedAt']),
            },
            tx,
          );
          return row;
        }),
      undefined,
      id,
    );
    return this.withBalance(restored);
  }

  /**
   * Runs a write; a unique violation (a concurrent request won the race past
   * the duplicate checks) becomes the same field-level conflict the checks
   * would have produced. Which rule was broken is read back from the
   * database rather than from driver-specific error details.
   */
  private async mapDuplicate<T>(
    operation: () => Promise<T>,
    initials: string | undefined,
    exceptId: string | undefined,
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      if (initials !== undefined)
        await assertInitialsAvailable(this.deps.prisma, initials, exceptId);
      throw errors.conflict(COMPANY_TAKEN.companyName, COMPANY_TAKEN);
    }
  }

  private async withBalance(row: CustomerRow): Promise<Customer> {
    const balances = await this.deps.balances.customerBalances([row.id]);
    return toCustomer(row, balances.get(row.id));
  }
}

async function load(tx: DbClient, id: string): Promise<CustomerRow> {
  const row = await tx.customer.findUnique({ where: { id } });
  if (!row) throw errors.notFound();
  return row;
}

async function assertCompanyNameAvailable(
  tx: DbClient,
  companyName: string,
  exceptId: string | undefined,
): Promise<void> {
  const taken = await findActiveByNormalizedName(tx, 'customers', companyName, exceptId);
  if (taken) {
    throw errors.conflict(`${COMPANY_TAKEN.companyName} (${taken.code})`, COMPANY_TAKEN);
  }
}

/** Initials are unique across all customers, archived ones included. */
async function assertInitialsAvailable(
  tx: DbClient,
  initials: string,
  exceptId: string | undefined,
): Promise<void> {
  const holder = await tx.customer.findUnique({
    where: { initials },
    select: { id: true, code: true },
  });
  if (holder && holder.id !== exceptId) {
    throw errors.conflict(`${INITIALS_TAKEN} (${holder.code})`, { initials: INITIALS_TAKEN });
  }
}

/** Audit view of a customer: dates as `YYYY-MM-DD`, not timestamps. */
function summarize(row: CustomerRow) {
  return {
    customerName: row.customerName,
    companyName: row.companyName,
    initials: row.initials,
    telephone: row.telephone,
    tin: row.tin,
    address: row.address,
    registrationDate: dateOnlyFromDb(row.registrationDate),
    remarks: row.remarks,
  };
}

function emptyCustomer(): Record<(typeof FIELDS)[number], null> {
  return {
    customerName: null,
    companyName: null,
    initials: null,
    telephone: null,
    tin: null,
    address: null,
    registrationDate: null,
    remarks: null,
  };
}

function toCustomer(row: CustomerRow, balanceUsd: string | undefined): Customer {
  return {
    id: row.id,
    code: row.code,
    ...summarize(row),
    initialsLocked: row.initialsLockedAt !== null,
    balanceUsd: balanceUsd ?? ZERO_BALANCE,
    archivedAt: isoOrNull(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  };
}
