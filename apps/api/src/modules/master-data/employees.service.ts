import type {
  CreateEmployeeRequest,
  Employee,
  EmployeeListQuery,
  Page,
  Salary,
  UpdateEmployeeRequest,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { dateOnlyFromDb, dateOnlyToDb } from '../../lib/dates.js';
import { errors } from '../../lib/errors.js';
import {
  archiveStatusWhere,
  containsText,
  assertVersion,
  moneyToString,
  updateVersioned,
} from '../../lib/persistence.js';
import type { DbClient, Prisma, PrismaClient } from '../../lib/prisma.js';
import { type AuditService, diffFields } from '../audit/index.js';
import type {
  DepartmentService,
  DirectoryEmployee,
  EmployeeDirectory,
  LinkableEmployeeRow,
  UserService,
} from '../identity/index.js';
import {
  assertNotInFuture,
  type BalanceReader,
  isoOrNull,
  pageWindow,
  sortThenCode,
  ZERO_BALANCE,
} from './shared.js';

interface EmployeeServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly balances: BalanceReader;
  readonly departments: Pick<DepartmentService, 'requireActive'>;
  readonly users: Pick<UserService, 'followEmployeeDepartment' | 'employeeHasActiveAccount'>;
}

const EMPLOYEE_INCLUDE = {
  department: { select: { id: true, code: true, name: true } },
  user: { select: { id: true } },
} as const satisfies Prisma.EmployeeInclude;

type EmployeeRow = Prisma.EmployeeGetPayload<{ include: typeof EMPLOYEE_INCLUDE }>;

const FIELDS = ['fullName', 'telephone', 'hiredDate', 'department', 'salary'] as const;
const FUTURE_DATE = 'The hired date cannot be in the future';
export const SALARY_PERMISSION = 'employees.salary';

/**
 * Employees (client "New > Employee"). Salary is visible and editable only
 * with `employees.salary` (client decision 2026-12-03); it is redacted in the
 * audit trail, which other administrators can read.
 */
export class EmployeeService {
  constructor(private readonly deps: EmployeeServiceDeps) {}

  async list(
    query: EmployeeListQuery,
    context: Pick<CommandContext, 'permissions'>,
  ): Promise<Page<Employee>> {
    const { prisma } = this.deps;
    const where: Prisma.EmployeeWhereInput = {
      ...archiveStatusWhere(query.status),
      ...(query.departmentId.length > 0 ? { departmentId: { in: query.departmentId } } : {}),
      ...(query.withoutUser === true ? { user: { is: null } } : {}),
      ...(query.withoutUser === false ? { user: { isNot: null } } : {}),
      ...(query.search
        ? {
            OR: [
              { code: containsText(query.search) },
              { fullName: containsText(query.search) },
              { telephone: containsText(query.search) },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.employee.findMany({
        where,
        include: EMPLOYEE_INCLUDE,
        orderBy: sortThenCode<Prisma.EmployeeOrderByWithRelationInput>(query),
        ...pageWindow(query),
      }),
      prisma.employee.count({ where }),
    ]);
    const balances = await this.deps.balances.employeeBalances(rows.map((row) => row.id));
    const showSalary = context.permissions.has(SALARY_PERMISSION);
    return {
      items: rows.map((row) => toEmployee(row, balances.get(row.id), showSalary)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async get(id: string, context: Pick<CommandContext, 'permissions'>): Promise<Employee> {
    return this.present(await load(this.deps.prisma, id), context);
  }

  async create(input: CreateEmployeeRequest, context: CommandContext): Promise<Employee> {
    const { prisma, audit, clock, departments } = this.deps;
    assertSalaryPermission(input.salary, context);
    assertNotInFuture(clock, input.hiredDate, 'hiredDate', FUTURE_DATE);

    const created = await prisma.$transaction(async (tx) => {
      const department = await departments.requireActive(tx, input.departmentId);
      const row = await tx.employee.create({
        data: {
          fullName: input.fullName,
          telephone: input.telephone ?? null,
          hiredDate: dateOnlyToDb(input.hiredDate),
          departmentId: department.id,
          ...salaryData(input.salary ?? null),
        },
        include: EMPLOYEE_INCLUDE,
      });
      await audit.record(
        {
          action: 'employee.created',
          entityType: 'employee',
          entityId: row.id,
          actor: context.actor,
          request: context.request,
          changes: diffFields<Record<string, unknown>>(
            emptyEmployee(),
            summarize(row),
            [...FIELDS],
            {
              redact: ['salary'],
            },
          ),
          metadata: { code: row.code },
        },
        tx,
      );
      return row;
    });
    return this.present(created, context);
  }

  async update(
    id: string,
    input: UpdateEmployeeRequest,
    context: CommandContext,
  ): Promise<Employee> {
    const { prisma, audit, clock, departments, users } = this.deps;
    assertSalaryPermission(input.salary, context);
    assertNotInFuture(clock, input.hiredDate, 'hiredDate', FUTURE_DATE);

    const updated = await prisma.$transaction(async (tx) => {
      const current = await load(tx, id);
      assertVersion(current.version, input.version);
      if (current.archivedAt !== null) {
        throw errors.conflict('Restore the employee before changing them');
      }

      const data: Prisma.EmployeeUncheckedUpdateInput = { version: { increment: 1 } };
      if (input.fullName !== undefined) data.fullName = input.fullName;
      if (input.telephone !== undefined) data.telephone = input.telephone;
      if (input.hiredDate !== undefined) data.hiredDate = dateOnlyToDb(input.hiredDate);
      if (input.salary !== undefined) Object.assign(data, salaryData(input.salary));
      const newDepartmentId =
        input.departmentId !== undefined && input.departmentId !== current.departmentId
          ? input.departmentId
          : undefined;
      if (newDepartmentId !== undefined) {
        data.departmentId = (await departments.requireActive(tx, newDepartmentId)).id;
      }

      const row = await updateVersioned(() =>
        tx.employee.update({
          where: { id, version: input.version },
          data,
          include: EMPLOYEE_INCLUDE,
        }),
      );
      // The linked account moves with the employee, so its permissions follow
      // (checked again at commit by a deferred database constraint).
      if (newDepartmentId !== undefined) {
        await users.followEmployeeDepartment(tx, id, row.departmentId, context);
      }

      const changes = diffFields(summarize(current), summarize(row), [...FIELDS], {
        redact: ['salary'],
      });
      if (Object.keys(changes).length > 0) {
        await audit.record(
          {
            action: 'employee.updated',
            entityType: 'employee',
            entityId: id,
            actor: context.actor,
            request: context.request,
            changes,
          },
          tx,
        );
      }
      return row;
    });
    return this.present(updated, context);
  }

  /** An employee whose user account is still active cannot be archived. */
  async archive(id: string, version: number, context: CommandContext): Promise<Employee> {
    const { prisma, audit, clock, users } = this.deps;
    const archived = await prisma.$transaction(async (tx) => {
      const current = await load(tx, id);
      assertVersion(current.version, version);
      if (current.archivedAt !== null) throw errors.conflict('The employee is already archived');
      if (await users.employeeHasActiveAccount(tx, id)) {
        throw errors.conflict("Disable the employee's user account before archiving them");
      }
      const row = await updateVersioned(() =>
        tx.employee.update({
          where: { id, version },
          data: { archivedAt: clock.now(), version: { increment: 1 } },
          include: EMPLOYEE_INCLUDE,
        }),
      );
      await audit.record(
        {
          action: 'employee.archived',
          entityType: 'employee',
          entityId: id,
          actor: context.actor,
          request: context.request,
          changes: diffFields(current, row, ['archivedAt']),
        },
        tx,
      );
      return row;
    });
    return this.present(archived, context);
  }

  async restore(id: string, version: number, context: CommandContext): Promise<Employee> {
    const { prisma, audit } = this.deps;
    const restored = await prisma.$transaction(async (tx) => {
      const current = await load(tx, id);
      assertVersion(current.version, version);
      if (current.archivedAt === null) throw errors.conflict('The employee is not archived');
      const department = await tx.department.findUnique({
        where: { id: current.departmentId },
        select: { archivedAt: true },
      });
      if (department?.archivedAt !== null) {
        throw errors.conflict(
          "The employee's department is archived. Restore it or move the employee first",
        );
      }
      const row = await updateVersioned(() =>
        tx.employee.update({
          where: { id, version },
          data: { archivedAt: null, version: { increment: 1 } },
          include: EMPLOYEE_INCLUDE,
        }),
      );
      await audit.record(
        {
          action: 'employee.restored',
          entityType: 'employee',
          entityId: id,
          actor: context.actor,
          request: context.request,
          changes: diffFields(current, row, ['archivedAt']),
        },
        tx,
      );
      return row;
    });
    return this.present(restored, context);
  }

  private async present(
    row: EmployeeRow,
    context: Pick<CommandContext, 'permissions'>,
  ): Promise<Employee> {
    const balances = await this.deps.balances.employeeBalances([row.id]);
    return toEmployee(row, balances.get(row.id), context.permissions.has(SALARY_PERMISSION));
  }
}

/**
 * The identity module's view of employees (see identity/employee-directory.ts),
 * implemented here because employees belong to master data.
 */
export class PrismaEmployeeDirectory implements EmployeeDirectory {
  async findEmployee(tx: DbClient, employeeId: string): Promise<DirectoryEmployee | null> {
    const row = await tx.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, code: true, fullName: true, departmentId: true, archivedAt: true },
    });
    if (!row) return null;
    return {
      id: row.id,
      code: row.code,
      fullName: row.fullName,
      departmentId: row.departmentId,
      archived: row.archivedAt !== null,
    };
  }

  async countActiveByDepartment(tx: DbClient): Promise<ReadonlyMap<string, number>> {
    const groups = await tx.employee.groupBy({
      by: ['departmentId'],
      where: { archivedAt: null },
      _count: { _all: true },
    });
    return new Map(groups.map((group) => [group.departmentId, group._count._all]));
  }

  async listLinkable(
    tx: DbClient,
    options: { readonly search: string | undefined; readonly limit: number },
  ): Promise<readonly LinkableEmployeeRow[]> {
    const rows = await tx.employee.findMany({
      where: {
        archivedAt: null,
        department: { archivedAt: null },
        user: { is: null },
        ...(options.search
          ? {
              OR: [
                { code: containsText(options.search) },
                { fullName: containsText(options.search) },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        code: true,
        fullName: true,
        departmentId: true,
        department: { select: { name: true } },
      },
      orderBy: [{ fullName: 'asc' }, { code: 'asc' }],
      take: options.limit,
    });
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      fullName: row.fullName,
      departmentId: row.departmentId,
      departmentName: row.department.name,
      archived: false,
    }));
  }
}

async function load(tx: DbClient, id: string): Promise<EmployeeRow> {
  const row = await tx.employee.findUnique({ where: { id }, include: EMPLOYEE_INCLUDE });
  if (!row) throw errors.notFound();
  return row;
}

/** Sending a salary (even null) without `employees.salary` is refused, never silently ignored. */
function assertSalaryPermission(
  salary: Salary | null | undefined,
  context: Pick<CommandContext, 'permissions'>,
): void {
  if (salary !== undefined && !context.permissions.has(SALARY_PERMISSION)) {
    throw errors.forbidden();
  }
}

function salaryData(salary: Salary | null) {
  return salary === null
    ? { salaryAmount: null, salaryCurrency: null }
    : { salaryAmount: salary.amount, salaryCurrency: salary.currency };
}

function summarize(row: EmployeeRow) {
  return {
    fullName: row.fullName,
    telephone: row.telephone,
    hiredDate: dateOnlyFromDb(row.hiredDate),
    department: row.department.code,
    salary:
      row.salaryAmount === null || row.salaryCurrency === null
        ? null
        : `${moneyToString(row.salaryAmount)} ${row.salaryCurrency}`,
  };
}

function emptyEmployee(): Record<(typeof FIELDS)[number], null> {
  return { fullName: null, telephone: null, hiredDate: null, department: null, salary: null };
}

function toEmployee(
  row: EmployeeRow,
  balanceUsd: string | undefined,
  showSalary: boolean,
): Employee {
  const salary =
    showSalary && row.salaryAmount !== null && row.salaryCurrency !== null
      ? { amount: moneyToString(row.salaryAmount), currency: row.salaryCurrency }
      : null;
  return {
    id: row.id,
    code: row.code,
    fullName: row.fullName,
    telephone: row.telephone,
    hiredDate: dateOnlyFromDb(row.hiredDate),
    department: { ...row.department },
    salary,
    salaryHidden: !showSalary,
    hasUserAccount: row.user !== null,
    balanceUsd: balanceUsd ?? ZERO_BALANCE,
    archivedAt: isoOrNull(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  };
}
