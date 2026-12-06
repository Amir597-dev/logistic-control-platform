import type {
  CreateUserRequest,
  LinkableEmployee,
  Page,
  ResetUserPasswordRequest,
  SetUserStatusRequest,
  UpdateUserRequest,
  UserAccount,
  UserListQuery,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { errors } from '../../lib/errors.js';
import {
  assertVersion,
  containsText,
  mapUniqueViolation,
  updateVersioned,
} from '../../lib/persistence.js';
import type { DbClient, Prisma, PrismaClient } from '../../lib/prisma.js';
import { type AuditService, diffFields } from '../audit/index.js';
import { assertAdministrationRemainsPossible, lockAccessControl } from './access-control.js';
import type { DirectoryEmployee, EmployeeDirectory } from './employee-directory.js';
import type { LoginThrottleService } from './login-throttle.service.js';
import type { PasswordHasher } from './password-hasher.js';
import { checkPasswordPolicy } from './password-policy.js';
import type { SessionService } from './session.service.js';

interface UserServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly hasher: PasswordHasher;
  readonly sessions: SessionService;
  readonly throttle: LoginThrottleService;
  readonly employees: EmployeeDirectory;
}

const USER_INCLUDE = {
  department: { select: { id: true, code: true, name: true } },
  employee: { select: { id: true, code: true, fullName: true } },
} as const satisfies Prisma.UserInclude;

type UserRow = Prisma.UserGetPayload<{ include: typeof USER_INCLUDE }>;

const USERNAME_TAKEN = { username: 'This user name is already taken' } as const;
const EMPLOYEE_LINKED = { employeeId: 'This employee already has a user account' } as const;

/**
 * Internal user administration (client "New > User"; spec IAM 01, IAM 05,
 * IAM 07). Accounts are created by selecting an employee and always take the
 * employee's department, which decides their permissions. New and reset
 * passwords are temporary: the user must choose their own at the next sign-in.
 */
export class UserService {
  constructor(private readonly deps: UserServiceDeps) {}

  async list(query: UserListQuery): Promise<Page<UserAccount>> {
    const { prisma } = this.deps;
    const where: Prisma.UserWhereInput = {
      // Each filter takes several values; an empty list means no restriction.
      ...(query.status.length > 0 ? { status: { in: [...query.status] } } : {}),
      ...(query.departmentId.length > 0 ? { departmentId: { in: [...query.departmentId] } } : {}),
      ...(query.search
        ? {
            OR: [
              { usernameNormalized: containsText(query.search) },
              { displayName: containsText(query.search) },
              { employee: { code: containsText(query.search) } },
            ],
          }
        : {}),
    };
    const primary: Prisma.UserOrderByWithRelationInput =
      query.sort === 'lastLoginAt'
        ? { lastLoginAt: { sort: query.order, nulls: 'last' } }
        : query.sort === 'displayName'
          ? { displayName: query.order }
          : query.sort === 'createdAt'
            ? { createdAt: query.order }
            : { usernameNormalized: query.order };
    const orderBy: Prisma.UserOrderByWithRelationInput[] =
      query.sort === 'username' ? [primary] : [primary, { usernameNormalized: 'asc' }];

    const [rows, total] = await Promise.all([
      prisma.user.findMany({
        where,
        include: USER_INCLUDE,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.user.count({ where }),
    ]);
    return { items: rows.map(toUserAccount), page: query.page, pageSize: query.pageSize, total };
  }

  async get(id: string): Promise<UserAccount> {
    const row = await this.deps.prisma.user.findUnique({ where: { id }, include: USER_INCLUDE });
    if (!row) throw errors.notFound();
    return toUserAccount(row);
  }

  /** Employees that can receive an account (combo box on the New User form). */
  async linkableEmployees(search: string | undefined): Promise<LinkableEmployee[]> {
    const rows = await this.deps.employees.listLinkable(this.deps.prisma, { search, limit: 50 });
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      fullName: row.fullName,
      department: { id: row.departmentId, name: row.departmentName },
    }));
  }

  async create(input: CreateUserRequest, context: CommandContext): Promise<UserAccount> {
    const { prisma, audit, hasher } = this.deps;
    const username = input.username.trim().toLowerCase();

    const employee = await this.requireLinkableEmployee(prisma, input.employeeId, undefined);
    const displayName = input.displayName ?? employee.fullName.slice(0, 100);
    this.assertPasswordPolicy(input.temporaryPassword, username, displayName);
    const passwordHash = await hasher.hash(input.temporaryPassword);

    const created = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          // Re-checked inside the transaction: the employee may have changed meanwhile.
          const linked = await this.requireLinkableEmployee(tx, input.employeeId, undefined);
          await this.assertUsernameAvailable(tx, username);
          await this.assertDepartmentActive(tx, linked.departmentId);

          const row = await tx.user.create({
            data: {
              username,
              usernameNormalized: username,
              displayName,
              passwordHash,
              departmentId: linked.departmentId,
              employeeId: linked.id,
              mustChangePassword: true,
            },
            include: USER_INCLUDE,
          });
          await audit.record(
            {
              action: 'user.created',
              entityType: 'user',
              entityId: row.id,
              actor: context.actor,
              request: context.request,
              metadata: {
                username,
                displayName,
                employee: linked.code,
                department: row.department.code,
              },
            },
            tx,
          );
          return row;
        }),
      'The user name is already taken or the employee already has an account',
      USERNAME_TAKEN,
    );
    return toUserAccount(created);
  }

  async update(
    id: string,
    input: UpdateUserRequest,
    context: CommandContext,
  ): Promise<UserAccount> {
    const { prisma, audit } = this.deps;
    const updated = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          await lockAccessControl(tx);
          const current = await this.load(tx, id);
          assertVersion(current.version, input.version);

          const data: Prisma.UserUncheckedUpdateInput = { version: { increment: 1 } };
          if (input.displayName !== undefined) data.displayName = input.displayName;
          if (input.employeeId !== undefined && input.employeeId !== current.employeeId) {
            const employee = await this.requireLinkableEmployee(tx, input.employeeId, id);
            await this.assertDepartmentActive(tx, employee.departmentId);
            data.employeeId = employee.id;
            data.departmentId = employee.departmentId;
          }

          const row = await updateVersioned(() =>
            tx.user.update({ where: { id, version: input.version }, data, include: USER_INCLUDE }),
          );
          await assertAdministrationRemainsPossible(tx);

          const changes = diffFields(summarize(current), summarize(row), [
            'displayName',
            'employee',
            'department',
          ]);
          if (Object.keys(changes).length > 0) {
            await audit.record(
              {
                action: 'user.updated',
                entityType: 'user',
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
      'This employee already has a user account',
      EMPLOYEE_LINKED,
    );
    return toUserAccount(updated);
  }

  /** Disables (ending every session) or re-enables an account (IAM 01). */
  async setStatus(
    id: string,
    input: SetUserStatusRequest,
    context: CommandContext,
  ): Promise<UserAccount> {
    const { prisma, audit, sessions } = this.deps;
    if (id === context.actor.id && input.status === 'DISABLED') {
      throw errors.conflict('You cannot disable your own account');
    }
    const updated = await prisma.$transaction(async (tx) => {
      await lockAccessControl(tx);
      const current = await this.load(tx, id);
      assertVersion(current.version, input.version);
      if (current.status === input.status) {
        throw errors.conflict(
          input.status === 'ACTIVE'
            ? 'The account is already active'
            : 'The account is already disabled',
        );
      }
      if (input.status === 'ACTIVE') {
        if (current.employeeId !== null) {
          const employee = await this.deps.employees.findEmployee(tx, current.employeeId);
          if (employee?.archived !== false) {
            throw errors.conflict('Restore the linked employee before enabling this account');
          }
        }
        await this.assertDepartmentActive(tx, current.departmentId);
      }

      const row = await updateVersioned(() =>
        tx.user.update({
          where: { id, version: input.version },
          data: { status: input.status, version: { increment: 1 } },
          include: USER_INCLUDE,
        }),
      );
      const revokedSessions =
        input.status === 'DISABLED' ? await sessions.revokeAllForUser(tx, id, 'user_disabled') : 0;
      await assertAdministrationRemainsPossible(tx);
      await audit.record(
        {
          action: input.status === 'DISABLED' ? 'user.disabled' : 'user.enabled',
          entityType: 'user',
          entityId: id,
          actor: context.actor,
          request: context.request,
          changes: diffFields(current, row, ['status']),
          metadata: { revokedSessions },
        },
        tx,
      );
      return row;
    });
    return toUserAccount(updated);
  }

  /**
   * Administrator-initiated reset (IAM 05): sets a temporary password, ends
   * every session and clears the failed-login lockout. The password is never
   * logged or audited.
   */
  async resetPassword(
    id: string,
    input: ResetUserPasswordRequest,
    context: CommandContext,
  ): Promise<UserAccount> {
    const { prisma, audit, hasher, sessions, throttle, clock } = this.deps;
    if (id === context.actor.id) {
      throw errors.conflict('Use "Change password" to change your own password');
    }
    const target = await this.load(prisma, id);
    this.assertPasswordPolicy(
      input.temporaryPassword,
      target.usernameNormalized,
      target.displayName,
    );
    const passwordHash = await hasher.hash(input.temporaryPassword);

    const updated = await prisma.$transaction(async (tx) => {
      const current = await this.load(tx, id);
      assertVersion(current.version, input.version);
      const row = await updateVersioned(() =>
        tx.user.update({
          where: { id, version: input.version },
          data: {
            passwordHash,
            mustChangePassword: true,
            passwordChangedAt: clock.now(),
            version: { increment: 1 },
          },
          include: USER_INCLUDE,
        }),
      );
      const revokedSessions = await sessions.revokeAllForUser(tx, id, 'password_reset');
      await audit.record(
        {
          action: 'user.password.reset',
          entityType: 'user',
          entityId: id,
          actor: context.actor,
          request: context.request,
          changes: diffFields(current, row, ['mustChangePassword']),
          metadata: { method: 'administrator', revokedSessions },
        },
        tx,
      );
      return row;
    });
    await throttle.reset(throttle.accountKey(updated.usernameNormalized));
    return toUserAccount(updated);
  }

  /** Ends every active session of the user (IAM 05). */
  async forceSignOut(id: string, context: CommandContext): Promise<number> {
    const { prisma, audit, sessions } = this.deps;
    return prisma.$transaction(async (tx) => {
      await this.load(tx, id);
      const revokedSessions = await sessions.revokeAllForUser(tx, id, 'forced_sign_out');
      await audit.record(
        {
          action: 'user.sessions.revoked',
          entityType: 'user',
          entityId: id,
          actor: context.actor,
          request: context.request,
          metadata: { revokedSessions },
        },
        tx,
      );
      return revokedSessions;
    });
  }

  /**
   * Called by the master-data module inside its transaction when an employee
   * moves to another department: the linked account moves too, so its
   * permissions follow (client decision 2026-12-03).
   */
  async followEmployeeDepartment(
    tx: DbClient,
    employeeId: string,
    departmentId: string,
    context: CommandContext,
  ): Promise<void> {
    await lockAccessControl(tx);
    const user = await tx.user.findUnique({ where: { employeeId }, include: USER_INCLUDE });
    if (!user || user.departmentId === departmentId) return;

    const row = await tx.user.update({
      where: { id: user.id },
      data: { departmentId, version: { increment: 1 } },
      include: USER_INCLUDE,
    });
    await assertAdministrationRemainsPossible(tx);
    await this.deps.audit.record(
      {
        action: 'user.updated',
        entityType: 'user',
        entityId: user.id,
        actor: context.actor,
        request: context.request,
        changes: diffFields(summarize(user), summarize(row), ['department']),
        metadata: { reason: 'employee-department-changed' },
      },
      tx,
    );
  }

  /** True when an active account is linked to the employee (archiving is then refused). */
  async employeeHasActiveAccount(tx: DbClient, employeeId: string): Promise<boolean> {
    const user = await tx.user.findUnique({
      where: { employeeId },
      select: { status: true },
    });
    return user?.status === 'ACTIVE';
  }

  private async load(tx: DbClient, id: string): Promise<UserRow> {
    const row = await tx.user.findUnique({ where: { id }, include: USER_INCLUDE });
    if (!row) throw errors.notFound();
    return row;
  }

  private async requireLinkableEmployee(
    tx: DbClient,
    employeeId: string,
    forUserId: string | undefined,
  ): Promise<DirectoryEmployee> {
    const employee = await this.deps.employees.findEmployee(tx, employeeId);
    if (!employee) throw errors.validation({ employeeId: 'Select an existing employee' });
    if (employee.archived) throw errors.validation({ employeeId: 'This employee is archived' });
    const linked = await tx.user.findUnique({ where: { employeeId }, select: { id: true } });
    if (linked && linked.id !== forUserId) {
      throw errors.conflict('This employee already has a user account', EMPLOYEE_LINKED);
    }
    return employee;
  }

  private async assertUsernameAvailable(tx: DbClient, username: string): Promise<void> {
    const taken = await tx.user.findUnique({
      where: { usernameNormalized: username },
      select: { id: true },
    });
    if (taken) throw errors.conflict('This user name is already taken', USERNAME_TAKEN);
  }

  private async assertDepartmentActive(tx: DbClient, departmentId: string): Promise<void> {
    const department = await tx.department.findUnique({
      where: { id: departmentId },
      select: { archivedAt: true },
    });
    if (!department || department.archivedAt !== null) {
      throw errors.conflict("The employee's department is archived");
    }
  }

  private assertPasswordPolicy(password: string, username: string, displayName: string): void {
    const violations = checkPasswordPolicy(password, { username, displayName });
    if (violations.length > 0) {
      throw errors.passwordPolicy({ temporaryPassword: violations.join('. ') });
    }
  }
}

function summarize(row: UserRow) {
  return {
    displayName: row.displayName,
    employee: row.employee?.code ?? null,
    department: row.department.code,
  };
}

export function toUserAccount(row: UserRow): UserAccount {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    status: row.status,
    department: { ...row.department },
    employee: row.employee ? { ...row.employee } : null,
    mustChangePassword: row.mustChangePassword,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  };
}
