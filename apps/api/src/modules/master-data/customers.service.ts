import {
  type CreateCustomerRequest,
  type Customer,
  type CustomerListQuery,
  initialsCandidates,
  type Page,
  type UpdateCustomerRequest,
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
  lockRow,
  mapUniqueViolation,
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
const NO_INITIALS =
  'The company name needs at least two English letters, because File Numbers start with its initials';
const INITIALS_EXHAUSTED =
  'All File Number initials for this company name are in use. Add another word to the name';
/**
 * Arbitrary constant identifying the advisory lock that customers' initials
 * are chosen under, so two customers saved at the same time never pick the
 * same ones.
 */
const INITIALS_LOCK_KEY = 5_120_442_317;
const FUTURE_DATE = 'The registration date cannot be in the future';
const OPEN_ORDERS =
  'This customer has open orders. It can be archived once all of its orders are Completed';

/**
 * Customers (client "New > Customer"; spec MDM 02). A customer's initials
 * prefix its operation File Numbers (client decision 2026-12-04): unique
 * across all customers, archived ones included, and locked once the first
 * File Number is issued (Phase 5 sets `initialsLockedAt`). The system
 * generates them from the company name, and again when the name changes
 * before that lock (client decision 2026-12-29).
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
    const created = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          await assertCompanyNameAvailable(tx, input.companyName, undefined);
          const initials = await chooseInitials(tx, input.companyName, undefined);
          const row = await tx.customer.create({
            data: {
              customerName: input.customerName,
              companyName: input.companyName,
              initials,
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
      COMPANY_TAKEN.companyName,
      COMPANY_TAKEN,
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
    const updated = await mapUniqueViolation(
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
          // Issued File Numbers keep their prefix (also enforced by a database trigger).
          const renamed =
            input.companyName !== undefined &&
            normalizeName(input.companyName) !== normalizeName(current.companyName);
          const initials =
            input.companyName !== undefined && renamed && current.initialsLockedAt === null
              ? await chooseInitials(tx, input.companyName, id)
              : undefined;

          const data: Prisma.CustomerUpdateInput = { version: { increment: 1 } };
          if (input.customerName !== undefined) data.customerName = input.customerName;
          if (input.companyName !== undefined) data.companyName = input.companyName;
          if (initials !== undefined) data.initials = initials;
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
      COMPANY_TAKEN.companyName,
      COMPANY_TAKEN,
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
    const restored = await mapUniqueViolation(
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
      COMPANY_TAKEN.companyName,
      COMPANY_TAKEN,
    );
    return this.withBalance(restored);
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

/** Company names are compared ignoring case and repeated spaces, like their unique index. */
function normalizeName(name: string): string {
  return name.replace(/\s+/g, ' ').toLowerCase();
}

/**
 * The first initials of the company name that no other customer holds,
 * archived ones included. Choices are made one at a time until the
 * transaction ends, so the initials are still free when the row is written.
 */
async function chooseInitials(
  tx: DbClient,
  companyName: string,
  exceptId: string | undefined,
): Promise<string> {
  const candidates = initialsCandidates(companyName);
  if (candidates.length === 0) throw errors.validation({ companyName: NO_INITIALS });

  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${INITIALS_LOCK_KEY}::bigint)`;
  const holders = await tx.customer.findMany({
    where: { initials: { in: candidates }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { initials: true },
  });
  const taken = new Set(holders.map((holder) => holder.initials));
  const free = candidates.find((candidate) => !taken.has(candidate));
  if (free === undefined) {
    throw errors.conflict(INITIALS_EXHAUSTED, { companyName: INITIALS_EXHAUSTED });
  }
  return free;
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
