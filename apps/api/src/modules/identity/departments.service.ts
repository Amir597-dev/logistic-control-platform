import {
  type CreateDepartmentRequest,
  type Department,
  type DepartmentPermissions,
  type ModuleId,
  PERMISSION_CATALOGUE,
  PERMISSION_CODES,
  type PermissionCode,
  type PermissionMatrix,
  type RecordStatusFilter,
  type ReplaceDepartmentPermissionsRequest,
  type UpdateDepartmentRequest,
  type UpdatePermissionDepartmentsRequest,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { errors } from '../../lib/errors.js';
import {
  archiveStatusWhere,
  assertVersion,
  mapUniqueViolation,
  updateVersioned,
} from '../../lib/persistence.js';
import type { DbClient, PrismaClient } from '../../lib/prisma.js';
import { type AuditService, diffFields } from '../audit/index.js';
import { assertAdministrationRemainsPossible, lockAccessControl } from './access-control.js';
import { assertDepartmentCanBeArchived } from './department-rules.js';
import type { EmployeeDirectory } from './employee-directory.js';

export interface DepartmentRef {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

interface DepartmentServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly employees: EmployeeDirectory;
  readonly enabledModules: readonly ModuleId[];
}

type DepartmentRow = Awaited<ReturnType<PrismaClient['department']['findUniqueOrThrow']>>;

const NAME_TAKEN = { name: 'Another active department already has this name' } as const;

/**
 * Departments and the permissions granted to them (client "New > Department"
 * and "Setup > User Role"; spec MDM 03, IAM 03, IAM 07; ADR 0002).
 */
export class DepartmentService {
  constructor(private readonly deps: DepartmentServiceDeps) {}

  async list(status: RecordStatusFilter): Promise<Department[]> {
    const { prisma, employees } = this.deps;
    const rows = await prisma.department.findMany({
      where: archiveStatusWhere(status),
      orderBy: [{ isSeeded: 'desc' }, { name: 'asc' }],
    });
    const [userCounts, employeeCounts] = await Promise.all([
      prisma.user.groupBy({
        by: ['departmentId'],
        where: { status: 'ACTIVE' },
        _count: { _all: true },
      }),
      employees.countActiveByDepartment(prisma),
    ]);
    const usersByDepartment = new Map(userCounts.map((row) => [row.departmentId, row._count._all]));
    return rows.map((row) =>
      toDepartment(row, usersByDepartment.get(row.id) ?? 0, employeeCounts.get(row.id) ?? 0),
    );
  }

  async get(id: string): Promise<Department> {
    const row = await this.deps.prisma.department.findUnique({ where: { id } });
    if (!row) throw errors.notFound();
    return this.withCounts(this.deps.prisma, row);
  }

  /** Used by other modules (employees) to validate a department selection. */
  async requireActive(tx: DbClient, id: string): Promise<DepartmentRef> {
    const row = await tx.department.findUnique({ where: { id } });
    if (!row) throw errors.validation({ departmentId: 'Select an existing department' });
    if (row.archivedAt !== null) {
      throw errors.validation({ departmentId: 'This department is archived' });
    }
    return { id: row.id, code: row.code, name: row.name };
  }

  async create(input: CreateDepartmentRequest, context: CommandContext): Promise<Department> {
    const { prisma, audit } = this.deps;
    const name = input.name;
    const created = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          await this.assertNameAvailable(tx, name, undefined);
          const code = await this.generateCode(tx, name);
          const row = await tx.department.create({ data: { code, name } });
          await audit.record(
            {
              action: 'department.created',
              entityType: 'department',
              entityId: row.id,
              actor: context.actor,
              request: context.request,
              metadata: { code, name },
            },
            tx,
          );
          return row;
        }),
      'A department with this name already exists',
      NAME_TAKEN,
    );
    return this.withCounts(prisma, created);
  }

  async rename(
    id: string,
    input: UpdateDepartmentRequest,
    context: CommandContext,
  ): Promise<Department> {
    const { prisma, audit } = this.deps;
    const updated = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          const current = await this.load(tx, id);
          assertVersion(current.version, input.version);
          if (current.archivedAt !== null) {
            throw errors.conflict('Restore the department before renaming it');
          }
          await this.assertNameAvailable(tx, input.name, id);
          const row = await updateVersioned(() =>
            tx.department.update({
              where: { id, version: input.version },
              data: { name: input.name, version: { increment: 1 } },
            }),
          );
          await audit.record(
            {
              action: 'department.updated',
              entityType: 'department',
              entityId: id,
              actor: context.actor,
              request: context.request,
              changes: diffFields(current, row, ['name']),
            },
            tx,
          );
          return row;
        }),
      'A department with this name already exists',
      NAME_TAKEN,
    );
    return this.withCounts(prisma, updated);
  }

  async archive(id: string, version: number, context: CommandContext): Promise<Department> {
    const { prisma, audit, clock, employees } = this.deps;
    const archived = await prisma.$transaction(async (tx) => {
      await lockAccessControl(tx);
      const current = await this.load(tx, id);
      assertVersion(current.version, version);
      assertDepartmentCanBeArchived(current);

      const activeUsers = await tx.user.count({ where: { departmentId: id, status: 'ACTIVE' } });
      if (activeUsers > 0) {
        throw errors.conflict(
          `Move or disable the ${activeUsers} active user account(s) in this department first`,
        );
      }
      const activeEmployees = (await employees.countActiveByDepartment(tx)).get(id) ?? 0;
      if (activeEmployees > 0) {
        throw errors.conflict(
          `Move or archive the ${activeEmployees} active employee(s) in this department first`,
        );
      }

      const row = await updateVersioned(() =>
        tx.department.update({
          where: { id, version },
          data: { archivedAt: clock.now(), version: { increment: 1 } },
        }),
      );
      await assertAdministrationRemainsPossible(tx);
      await audit.record(
        {
          action: 'department.archived',
          entityType: 'department',
          entityId: id,
          actor: context.actor,
          request: context.request,
          changes: diffFields(current, row, ['archivedAt']),
        },
        tx,
      );
      return row;
    });
    return this.withCounts(prisma, archived);
  }

  async restore(id: string, version: number, context: CommandContext): Promise<Department> {
    const { prisma, audit } = this.deps;
    const restored = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          const current = await this.load(tx, id);
          assertVersion(current.version, version);
          if (current.archivedAt === null) throw errors.conflict('The department is not archived');
          await this.assertNameAvailable(tx, current.name, id);
          const codeTaken = await tx.department.findFirst({
            where: { code: current.code, archivedAt: null, NOT: { id } },
            select: { id: true },
          });
          if (codeTaken) {
            throw errors.conflict('An active department already uses this department code');
          }
          const row = await updateVersioned(() =>
            tx.department.update({
              where: { id, version },
              data: { archivedAt: null, version: { increment: 1 } },
            }),
          );
          await audit.record(
            {
              action: 'department.restored',
              entityType: 'department',
              entityId: id,
              actor: context.actor,
              request: context.request,
              changes: diffFields(current, row, ['archivedAt']),
            },
            tx,
          );
          return row;
        }),
      'A department with this name already exists',
      NAME_TAKEN,
    );
    return this.withCounts(prisma, restored);
  }

  /** The User Role screen: every permission and the grants of each active department. */
  async permissionMatrix(): Promise<PermissionMatrix> {
    const { prisma, enabledModules } = this.deps;
    const enabled = new Set(enabledModules);
    const departments = await prisma.department.findMany({
      where: { archivedAt: null },
      orderBy: [{ isSeeded: 'desc' }, { name: 'asc' }],
      include: { permissions: { select: { permissionCode: true } } },
    });
    return {
      permissions: PERMISSION_CODES.map((code) => ({
        code,
        module: PERMISSION_CATALOGUE[code].module,
        label: PERMISSION_CATALOGUE[code].label,
        description: PERMISSION_CATALOGUE[code].description,
        moduleEnabled: enabled.has(PERMISSION_CATALOGUE[code].module),
      })),
      departments: departments.map((department) => toDepartmentPermissions(department)),
    };
  }

  /**
   * Replaces the complete grant set of one department. Changes take effect
   * on the next request of every affected user, because permissions are
   * resolved from the database for each request.
   */
  async replacePermissions(
    id: string,
    input: ReplaceDepartmentPermissionsRequest,
    context: CommandContext,
  ): Promise<DepartmentPermissions> {
    const { prisma, audit } = this.deps;
    return prisma.$transaction(async (tx) => {
      await lockAccessControl(tx);
      const current = await tx.department.findUnique({
        where: { id },
        include: { permissions: { select: { permissionCode: true } } },
      });
      if (!current) throw errors.notFound();
      assertVersion(current.version, input.version);
      if (current.archivedAt !== null) {
        throw errors.conflict('Permissions of an archived department cannot be changed');
      }

      const before = new Set(current.permissions.map((grant) => grant.permissionCode));
      const after = new Set<string>(input.permissionCodes);
      const added = [...after].filter((code) => !before.has(code)).sort();
      const removed = [...before].filter((code) => !after.has(code)).sort();

      if (removed.length > 0) {
        await tx.departmentPermission.deleteMany({
          where: { departmentId: id, permissionCode: { in: removed } },
        });
      }
      if (added.length > 0) {
        await tx.departmentPermission.createMany({
          data: added.map((permissionCode) => ({
            departmentId: id,
            permissionCode,
            grantedByUserId: context.actor.id,
          })),
        });
      }
      const updated = await updateVersioned(() =>
        tx.department.update({
          where: { id, version: input.version },
          data: { version: { increment: 1 } },
          include: { permissions: { select: { permissionCode: true } } },
        }),
      );
      await assertAdministrationRemainsPossible(tx);

      if (added.length + removed.length > 0) {
        await audit.record(
          {
            action: 'department.permissions.updated',
            entityType: 'department',
            entityId: id,
            actor: context.actor,
            request: context.request,
            metadata: { department: current.code, added, removed },
          },
          tx,
        );
      }
      return toDepartmentPermissions(updated);
    });
  }

  /**
   * Grants or withdraws one permission for several departments at once (the
   * User Role edit dialog). Every listed department must be active and still
   * at the version that was read; the changes are saved together or not at
   * all, and the lock-out check sees the result of all of them.
   */
  async updatePermissionDepartments(
    code: PermissionCode,
    input: UpdatePermissionDepartmentsRequest,
    context: CommandContext,
  ): Promise<DepartmentPermissions[]> {
    const { prisma, audit } = this.deps;
    return prisma.$transaction(async (tx) => {
      await lockAccessControl(tx);
      const ids = input.changes.map((change) => change.departmentId);
      const current = await tx.department.findMany({
        where: { id: { in: ids } },
        include: {
          permissions: { where: { permissionCode: code }, select: { permissionCode: true } },
        },
      });
      const byId = new Map(current.map((row) => [row.id, row]));

      const updated: DepartmentPermissions[] = [];
      for (const change of input.changes) {
        const department = byId.get(change.departmentId);
        if (!department) throw errors.notFound();
        assertVersion(department.version, change.version);
        if (department.archivedAt !== null) {
          throw errors.conflict(
            `${department.name} is archived; its permissions cannot be changed`,
          );
        }
        const held = department.permissions.length > 0;
        if (held === change.granted) {
          // Nothing to do for this department; the version still guarded the read.
          continue;
        }
        if (change.granted) {
          await tx.departmentPermission.create({
            data: {
              departmentId: department.id,
              permissionCode: code,
              grantedByUserId: context.actor.id,
            },
          });
        } else {
          await tx.departmentPermission.deleteMany({
            where: { departmentId: department.id, permissionCode: code },
          });
        }
        const row = await updateVersioned(() =>
          tx.department.update({
            where: { id: department.id, version: change.version },
            data: { version: { increment: 1 } },
            include: { permissions: { select: { permissionCode: true } } },
          }),
        );
        await audit.record(
          {
            action: 'department.permissions.updated',
            entityType: 'department',
            entityId: department.id,
            actor: context.actor,
            request: context.request,
            metadata: {
              department: department.code,
              added: change.granted ? [code] : [],
              removed: change.granted ? [] : [code],
            },
          },
          tx,
        );
        updated.push(toDepartmentPermissions(row));
      }
      await assertAdministrationRemainsPossible(tx);
      return updated;
    });
  }

  private async load(tx: DbClient, id: string): Promise<DepartmentRow> {
    const row = await tx.department.findUnique({ where: { id } });
    if (!row) throw errors.notFound();
    return row;
  }

  private async withCounts(client: DbClient, row: DepartmentRow): Promise<Department> {
    const [activeUsers, employeeCounts] = await Promise.all([
      client.user.count({ where: { departmentId: row.id, status: 'ACTIVE' } }),
      this.deps.employees.countActiveByDepartment(client),
    ]);
    return toDepartment(row, activeUsers, employeeCounts.get(row.id) ?? 0);
  }

  private async assertNameAvailable(
    tx: DbClient,
    name: string,
    exceptId: string | undefined,
  ): Promise<void> {
    const taken = await tx.department.findFirst({
      where: {
        archivedAt: null,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (taken) throw errors.conflict('A department with this name already exists', NAME_TAKEN);
  }

  /**
   * Derives the permanent department code from its name (LOGISTICS_SUPPORT).
   * Codes are never reused, even from archived departments, so a suffix is
   * added when needed.
   */
  private async generateCode(tx: DbClient, name: string): Promise<string> {
    const base = departmentCodeFromName(name);
    const existing = new Set(
      (
        await tx.department.findMany({
          where: { code: { startsWith: base } },
          select: { code: true },
        })
      ).map((row) => row.code),
    );
    if (!existing.has(base)) return base;
    for (let suffix = 2; suffix < 1000; suffix += 1) {
      const candidate = `${base.slice(0, 32 - String(suffix).length - 1)}_${suffix}`;
      if (!existing.has(candidate)) return candidate;
    }
    throw errors.conflict('Could not derive a unique department code; choose a different name');
  }
}

/** Uppercase letters, digits and underscores; starts with a letter; 2-32 characters. */
export function departmentCodeFromName(name: string): string {
  let code = name
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!/^[A-Z]/.test(code)) code = `D_${code}`;
  code = code.slice(0, 32).replace(/_+$/g, '');
  return code.length >= 2 ? code : 'DEPARTMENT';
}

function toDepartment(
  row: DepartmentRow,
  activeUserCount: number,
  activeEmployeeCount: number,
): Department {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    isSeeded: row.isSeeded,
    activeUserCount,
    activeEmployeeCount,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  };
}

function toDepartmentPermissions(row: {
  id: string;
  code: string;
  name: string;
  isSeeded: boolean;
  version: number;
  permissions: readonly { permissionCode: string }[];
}): DepartmentPermissions {
  const granted = new Set(row.permissions.map((grant) => grant.permissionCode));
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    isSeeded: row.isSeeded,
    version: row.version,
    // Catalogue order; codes no longer in the catalogue are not reported.
    permissionCodes: PERMISSION_CODES.filter((code): code is PermissionCode => granted.has(code)),
  };
}
