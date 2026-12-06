import {
  type CreateExpenseTypeRequest,
  EXPENSE_TYPE_SYSTEM_KEYS,
  type ExpenseType,
  type ExpenseTypeListQuery,
  type ExpenseTypeSystemKey,
  type Page,
  type UpdateExpenseTypeRequest,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { errors } from '../../lib/errors.js';
import {
  archiveStatusWhere,
  containsText,
  assertVersion,
  findActiveByNormalizedName,
  mapUniqueViolation,
  moneyToString,
  updateVersioned,
} from '../../lib/persistence.js';
import type { DbClient, Prisma, PrismaClient } from '../../lib/prisma.js';
import { type AuditService, diffFields } from '../audit/index.js';
import { isoOrNull, pageWindow, sortThenCode } from './shared.js';

interface ExpenseTypeServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
}

type ExpenseTypeRow = Prisma.ExpenseTypeGetPayload<object>;

const FIELDS = ['name', 'defaultValueUsd'] as const;
const NAME_TAKEN = { name: 'An active expense type with this name already exists' } as const;

/**
 * Expense types with an optional default value in US dollars (client
 * "New > Expense Type"; client decision 2026-12-04). System types (File Cost,
 * Service Charge, Delivery Order, No9 Approved) are seeded at deployment and
 * cannot be archived; they can be renamed and their default changed.
 */
export class ExpenseTypeService {
  constructor(private readonly deps: ExpenseTypeServiceDeps) {}

  async list(query: ExpenseTypeListQuery): Promise<Page<ExpenseType>> {
    const { prisma } = this.deps;
    const where: Prisma.ExpenseTypeWhereInput = {
      ...archiveStatusWhere(query.status),
      ...(query.search
        ? { OR: [{ code: containsText(query.search) }, { name: containsText(query.search) }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.expenseType.findMany({
        where,
        orderBy: sortThenCode<Prisma.ExpenseTypeOrderByWithRelationInput>(query),
        ...pageWindow(query),
      }),
      prisma.expenseType.count({ where }),
    ]);
    return { items: rows.map(toExpenseType), page: query.page, pageSize: query.pageSize, total };
  }

  async get(id: string): Promise<ExpenseType> {
    return toExpenseType(await load(this.deps.prisma, id));
  }

  async create(input: CreateExpenseTypeRequest, context: CommandContext): Promise<ExpenseType> {
    const { prisma, audit } = this.deps;
    const created = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          await assertNameAvailable(tx, input.name, undefined);
          const row = await tx.expenseType.create({
            data: { name: input.name, defaultValueUsd: input.defaultValueUsd ?? null },
          });
          await audit.record(
            {
              action: 'expense-type.created',
              entityType: 'expense-type',
              entityId: row.id,
              actor: context.actor,
              request: context.request,
              changes: diffFields<Record<string, unknown>>(
                { name: null, defaultValueUsd: null },
                summarize(row),
                [...FIELDS],
              ),
              metadata: { code: row.code },
            },
            tx,
          );
          return row;
        }),
      NAME_TAKEN.name,
      NAME_TAKEN,
    );
    return toExpenseType(created);
  }

  async update(
    id: string,
    input: UpdateExpenseTypeRequest,
    context: CommandContext,
  ): Promise<ExpenseType> {
    const { prisma, audit } = this.deps;
    const updated = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          const current = await load(tx, id);
          assertVersion(current.version, input.version);
          if (current.archivedAt !== null) {
            throw errors.conflict('Restore the expense type before changing it');
          }
          if (input.name !== undefined) await assertNameAvailable(tx, input.name, id);

          const data: Prisma.ExpenseTypeUpdateInput = { version: { increment: 1 } };
          if (input.name !== undefined) data.name = input.name;
          if (input.defaultValueUsd !== undefined) data.defaultValueUsd = input.defaultValueUsd;
          const row = await updateVersioned(() =>
            tx.expenseType.update({ where: { id, version: input.version }, data }),
          );
          const changes = diffFields(summarize(current), summarize(row), [...FIELDS]);
          if (Object.keys(changes).length > 0) {
            await audit.record(
              {
                action: 'expense-type.updated',
                entityType: 'expense-type',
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
      NAME_TAKEN.name,
      NAME_TAKEN,
    );
    return toExpenseType(updated);
  }

  async archive(id: string, version: number, context: CommandContext): Promise<ExpenseType> {
    const { prisma, audit, clock } = this.deps;
    const archived = await prisma.$transaction(async (tx) => {
      const current = await load(tx, id);
      assertVersion(current.version, version);
      if (current.systemKey !== null) {
        throw errors.conflict(
          'System expense types are used by business rules and cannot be archived',
        );
      }
      if (current.archivedAt !== null)
        throw errors.conflict('The expense type is already archived');
      const row = await updateVersioned(() =>
        tx.expenseType.update({
          where: { id, version },
          data: { archivedAt: clock.now(), version: { increment: 1 } },
        }),
      );
      await audit.record(
        {
          action: 'expense-type.archived',
          entityType: 'expense-type',
          entityId: id,
          actor: context.actor,
          request: context.request,
          changes: diffFields(current, row, ['archivedAt']),
        },
        tx,
      );
      return row;
    });
    return toExpenseType(archived);
  }

  async restore(id: string, version: number, context: CommandContext): Promise<ExpenseType> {
    const { prisma, audit } = this.deps;
    const restored = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          const current = await load(tx, id);
          assertVersion(current.version, version);
          if (current.archivedAt === null)
            throw errors.conflict('The expense type is not archived');
          await assertNameAvailable(tx, current.name, id);
          const row = await updateVersioned(() =>
            tx.expenseType.update({
              where: { id, version },
              data: { archivedAt: null, version: { increment: 1 } },
            }),
          );
          await audit.record(
            {
              action: 'expense-type.restored',
              entityType: 'expense-type',
              entityId: id,
              actor: context.actor,
              request: context.request,
              changes: diffFields(current, row, ['archivedAt']),
            },
            tx,
          );
          return row;
        }),
      NAME_TAKEN.name,
      NAME_TAKEN,
    );
    return toExpenseType(restored);
  }
}

async function load(tx: DbClient, id: string): Promise<ExpenseTypeRow> {
  const row = await tx.expenseType.findUnique({ where: { id } });
  if (!row) throw errors.notFound();
  return row;
}

async function assertNameAvailable(
  tx: DbClient,
  name: string,
  exceptId: string | undefined,
): Promise<void> {
  const taken = await findActiveByNormalizedName(tx, 'expense_types', name, exceptId);
  if (taken) throw errors.conflict(`${NAME_TAKEN.name} (${taken.code})`, NAME_TAKEN);
}

function summarize(row: ExpenseTypeRow) {
  return {
    name: row.name,
    defaultValueUsd: row.defaultValueUsd === null ? null : moneyToString(row.defaultValueUsd),
  };
}

function isSystemKey(value: string | null): value is ExpenseTypeSystemKey {
  return value !== null && (EXPENSE_TYPE_SYSTEM_KEYS as readonly string[]).includes(value);
}

function toExpenseType(row: ExpenseTypeRow): ExpenseType {
  return {
    id: row.id,
    code: row.code,
    ...summarize(row),
    systemKey: isSystemKey(row.systemKey) ? row.systemKey : null,
    archivedAt: isoOrNull(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  };
}
