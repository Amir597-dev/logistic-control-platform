import type {
  Agent,
  AgentListQuery,
  CreateAgentRequest,
  Page,
  UpdateAgentRequest,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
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
import { isoOrNull, type OpenOrderReader, pageWindow, sortThenCode } from './shared.js';

interface AgentServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly openOrders: OpenOrderReader;
}

type AgentRow = Prisma.AgentGetPayload<object>;

const FIELDS = ['name', 'address'] as const;
const NAME_TAKEN = { name: 'An active agent with this name already exists' } as const;
const OPEN_ORDERS =
  'This agent has open orders. It can be archived once all of its orders are Completed';

/**
 * Shipping agents (client "New > Agent"). Two active agents cannot share a
 * name, ignoring case and spacing (client decision 2026-12-03).
 */
export class AgentService {
  constructor(private readonly deps: AgentServiceDeps) {}

  async list(query: AgentListQuery): Promise<Page<Agent>> {
    const { prisma } = this.deps;
    const where: Prisma.AgentWhereInput = {
      ...archiveStatusWhere(query.status),
      ...(query.search
        ? {
            OR: [
              { code: containsText(query.search) },
              { name: containsText(query.search) },
              { address: containsText(query.search) },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.agent.findMany({
        where,
        orderBy: sortThenCode<Prisma.AgentOrderByWithRelationInput>(query),
        ...pageWindow(query),
      }),
      prisma.agent.count({ where }),
    ]);
    return { items: rows.map(toAgent), page: query.page, pageSize: query.pageSize, total };
  }

  async get(id: string): Promise<Agent> {
    return toAgent(await load(this.deps.prisma, id));
  }

  async create(input: CreateAgentRequest, context: CommandContext): Promise<Agent> {
    const { prisma, audit } = this.deps;
    const created = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          await assertNameAvailable(tx, input.name, undefined);
          const row = await tx.agent.create({
            data: { name: input.name, address: input.address ?? null },
          });
          await audit.record(
            {
              action: 'agent.created',
              entityType: 'agent',
              entityId: row.id,
              actor: context.actor,
              request: context.request,
              changes: diffFields<Record<string, unknown>>({ name: null, address: null }, row, [
                ...FIELDS,
              ]),
              metadata: { code: row.code },
            },
            tx,
          );
          return row;
        }),
      NAME_TAKEN.name,
      NAME_TAKEN,
    );
    return toAgent(created);
  }

  async update(id: string, input: UpdateAgentRequest, context: CommandContext): Promise<Agent> {
    const { prisma, audit } = this.deps;
    const updated = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          const current = await load(tx, id);
          assertVersion(current.version, input.version);
          if (current.archivedAt !== null) {
            throw errors.conflict('Restore the agent before changing it');
          }
          if (input.name !== undefined) await assertNameAvailable(tx, input.name, id);

          const data: Prisma.AgentUpdateInput = { version: { increment: 1 } };
          if (input.name !== undefined) data.name = input.name;
          if (input.address !== undefined) data.address = input.address;
          const row = await updateVersioned(() =>
            tx.agent.update({ where: { id, version: input.version }, data }),
          );
          const changes = diffFields(current, row, [...FIELDS]);
          if (Object.keys(changes).length > 0) {
            await audit.record(
              {
                action: 'agent.updated',
                entityType: 'agent',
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
    return toAgent(updated);
  }

  /**
   * An agent with open (not Completed) orders cannot be archived (ADR 0006);
   * the row is locked first, as for customers.
   */
  async archive(id: string, version: number, context: CommandContext): Promise<Agent> {
    const { prisma, audit, clock, openOrders } = this.deps;
    const archived = await prisma.$transaction(async (tx) => {
      if (!(await lockRow(tx, 'agents', id, 'update'))) throw errors.notFound();
      const current = await load(tx, id);
      assertVersion(current.version, version);
      if (current.archivedAt !== null) throw errors.conflict('The agent is already archived');
      if (await openOrders.hasOpenOrders(tx, { agentId: id })) throw errors.conflict(OPEN_ORDERS);
      const row = await updateVersioned(() =>
        tx.agent.update({
          where: { id, version },
          data: { archivedAt: clock.now(), version: { increment: 1 } },
        }),
      );
      await audit.record(
        {
          action: 'agent.archived',
          entityType: 'agent',
          entityId: id,
          actor: context.actor,
          request: context.request,
          changes: diffFields(current, row, ['archivedAt']),
        },
        tx,
      );
      return row;
    });
    return toAgent(archived);
  }

  async restore(id: string, version: number, context: CommandContext): Promise<Agent> {
    const { prisma, audit } = this.deps;
    const restored = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          const current = await load(tx, id);
          assertVersion(current.version, version);
          if (current.archivedAt === null) throw errors.conflict('The agent is not archived');
          await assertNameAvailable(tx, current.name, id);
          const row = await updateVersioned(() =>
            tx.agent.update({
              where: { id, version },
              data: { archivedAt: null, version: { increment: 1 } },
            }),
          );
          await audit.record(
            {
              action: 'agent.restored',
              entityType: 'agent',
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
    return toAgent(restored);
  }
}

async function load(tx: DbClient, id: string): Promise<AgentRow> {
  const row = await tx.agent.findUnique({ where: { id } });
  if (!row) throw errors.notFound();
  return row;
}

async function assertNameAvailable(
  tx: DbClient,
  name: string,
  exceptId: string | undefined,
): Promise<void> {
  const taken = await findActiveByNormalizedName(tx, 'agents', name, exceptId);
  if (taken) throw errors.conflict(`${NAME_TAKEN.name} (${taken.code})`, NAME_TAKEN);
}

function toAgent(row: AgentRow): Agent {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    address: row.address,
    archivedAt: isoOrNull(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  };
}
