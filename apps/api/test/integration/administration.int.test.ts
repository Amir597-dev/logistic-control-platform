import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { businessToday } from '../../src/lib/dates.js';
import {
  type ApiClient,
  apiAs,
  createDepartmentWith,
  createTestContext,
  createUser,
  signIn,
  TEST_PASSWORD,
  type TestUser,
  WEB_ORIGIN,
  WITH_MASTER_DATA,
} from './helpers.js';

const { app, container } = createTestContext(WITH_MASTER_DATA);
let adminUser: TestUser;
let admin: ApiClient;
let today: string;

beforeAll(async () => {
  adminUser = await createUser(container);
  admin = await apiAs(app, adminUser);
  today = businessToday(container.clock);
});

afterAll(async () => {
  await container.dispose();
});

interface Envelope<T> {
  data: T;
  meta: { total?: number };
}
interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
interface DepartmentDto {
  id: string;
  code: string;
  name: string;
  version: number;
  archivedAt: string | null;
}
interface UserDto {
  id: string;
  username: string;
  status: string;
  version: number;
  mustChangePassword: boolean;
  department: { id: string; code: string };
  employee: { id: string; code: string } | null;
}
interface EmployeeDto {
  id: string;
  code: string;
  version: number;
}

const unique = (label: string) => `${label} ${randomUUID().slice(0, 6)}`;

async function createDepartment(name = unique('Dept')): Promise<DepartmentDto> {
  return (
    (await admin.post('/api/v1/departments', { name }).expect(201)).body as Envelope<DepartmentDto>
  ).data;
}

async function createEmployee(departmentId: string): Promise<EmployeeDto> {
  return (
    (
      await admin
        .post('/api/v1/employees', { fullName: unique('Employee'), hiredDate: today, departmentId })
        .expect(201)
    ).body as Envelope<EmployeeDto>
  ).data;
}

async function createAccount(employeeId: string): Promise<UserDto & { password: string }> {
  const username = `u-${randomUUID().slice(0, 8)}`;
  const response = await admin
    .post('/api/v1/users', { employeeId, username, temporaryPassword: TEST_PASSWORD })
    .expect(201);
  return { ...(response.body as Envelope<UserDto>).data, password: TEST_PASSWORD };
}

describe('departments (MDM 03)', () => {
  it('creates a department with a code derived from its name and rejects a duplicate name', async () => {
    const name = unique('Logistics Support');
    const department = await createDepartment(name);
    expect(department.code).toMatch(/^LOGISTICS_SUPPORT_/);
    const response = await admin
      .post('/api/v1/departments', { name: name.toUpperCase() })
      .expect(409);
    expect((response.body as ErrorBody).error.fields?.name).toBeDefined();
  });

  it('refuses to archive a seeded department or one with active employees', async () => {
    const list = (await admin.get('/api/v1/departments').expect(200)).body as Envelope<
      DepartmentDto[]
    >;
    const finance = list.data.find((department) => department.code === 'FINANCE');
    expect(finance).toBeDefined();
    if (!finance) return;
    await admin
      .post(`/api/v1/departments/${finance.id}/archive`, { version: finance.version })
      .expect(409);

    const department = await createDepartment();
    const employee = await createEmployee(department.id);
    await admin
      .post(`/api/v1/departments/${department.id}/archive`, { version: department.version })
      .expect(409);

    const archivedEmployee = (
      (
        await admin
          .post(`/api/v1/employees/${employee.id}/archive`, { version: employee.version })
          .expect(200)
      ).body as Envelope<EmployeeDto>
    ).data;
    const archived = (
      (
        await admin
          .post(`/api/v1/departments/${department.id}/archive`, { version: department.version })
          .expect(200)
      ).body as Envelope<DepartmentDto>
    ).data;
    expect(archived.archivedAt).not.toBeNull();

    // An employee cannot be restored into an archived department.
    await admin
      .post(`/api/v1/employees/${employee.id}/restore`, { version: archivedEmployee.version })
      .expect(409);
  });
});

describe('User Role permission matrix (IAM 03, IAM 07)', () => {
  it('replaces the grants of a department, effective on the next request', async () => {
    const department = await createDepartment();
    const employee = await createEmployee(department.id);
    const account = await createAccount(employee.id);
    // Clear the temporary-password requirement so the user can call business routes.
    await container.prisma.user.update({
      where: { id: account.id },
      data: { mustChangePassword: false },
    });
    const member = await apiAs(app, { username: account.username, password: account.password });
    await member.get('/api/v1/agents').expect(403);

    const matrix = (await admin.get('/api/v1/department-permissions').expect(200))
      .body as Envelope<{
      departments: { id: string; version: number; permissionCodes: string[] }[];
    }>;
    const row = matrix.data.departments.find((entry) => entry.id === department.id);
    expect(row?.permissionCodes).toEqual([]);

    await admin
      .put(`/api/v1/departments/${department.id}/permissions`, {
        version: row?.version,
        permissionCodes: ['agents.view'],
      })
      .expect(200);
    await member.get('/api/v1/agents').expect(200);

    const event = await container.prisma.auditEvent.findFirst({
      where: { action: 'department.permissions.updated', entityId: department.id },
    });
    expect(event?.metadata).toMatchObject({ added: ['agents.view'], removed: [] });
  });

  it('refuses a change that would leave nobody able to manage users and permissions', async () => {
    const matrix = (await admin.get('/api/v1/department-permissions').expect(200))
      .body as Envelope<{
      departments: { id: string; code: string; version: number; permissionCodes: string[] }[];
    }>;
    const adminDepartment = matrix.data.departments.find((entry) => entry.code === 'ADMIN');
    expect(adminDepartment).toBeDefined();
    if (!adminDepartment) return;
    const response = await admin
      .put(`/api/v1/departments/${adminDepartment.id}/permissions`, {
        version: adminDepartment.version,
        permissionCodes: adminDepartment.permissionCodes.filter((code) => code !== 'users.manage'),
      })
      .expect(409);
    expect((response.body as ErrorBody).error.message).toMatch(/no active user/);
  });
});

describe('User Role: one permission for several departments', () => {
  interface MatrixDto {
    permissions: { code: string; label: string; description: string }[];
    departments: { id: string; code: string; version: number; permissionCodes: string[] }[];
  }
  const readMatrix = async () =>
    ((await admin.get('/api/v1/department-permissions').expect(200)).body as Envelope<MatrixDto>)
      .data;

  it('reports a short label for every permission', async () => {
    const matrix = await readMatrix();
    expect(matrix.permissions.find((entry) => entry.code === 'users.manage')?.label).toBe(
      'Manage users',
    );
  });

  it('grants and withdraws one permission for several departments together', async () => {
    const first = await createDepartment();
    const second = await createDepartment();
    let matrix = await readMatrix();
    const version = (id: string) => matrix.departments.find((entry) => entry.id === id)?.version;

    const granted = (
      await admin
        .put('/api/v1/permissions/agents.view/departments', {
          changes: [
            { departmentId: first.id, version: version(first.id), granted: true },
            { departmentId: second.id, version: version(second.id), granted: true },
          ],
        })
        .expect(200)
    ).body as Envelope<{ id: string; permissionCodes: string[] }[]>;
    expect(granted.data.map((entry) => entry.permissionCodes)).toEqual([
      ['agents.view'],
      ['agents.view'],
    ]);

    matrix = await readMatrix();
    await admin
      .put('/api/v1/permissions/agents.view/departments', {
        changes: [{ departmentId: first.id, version: version(first.id), granted: false }],
      })
      .expect(200);
    matrix = await readMatrix();
    expect(matrix.departments.find((entry) => entry.id === first.id)?.permissionCodes).toEqual([]);
    expect(matrix.departments.find((entry) => entry.id === second.id)?.permissionCodes).toEqual([
      'agents.view',
    ]);

    const events = await container.prisma.auditEvent.findMany({
      where: { action: 'department.permissions.updated', entityId: first.id },
      orderBy: { occurredAt: 'asc' },
    });
    expect(events.map((event) => event.metadata)).toMatchObject([
      { added: ['agents.view'], removed: [] },
      { added: [], removed: ['agents.view'] },
    ]);
  });

  it('saves nothing when one department was changed by someone else', async () => {
    const first = await createDepartment();
    const second = await createDepartment();
    const matrix = await readMatrix();
    const version = (id: string) => matrix.departments.find((entry) => entry.id === id)?.version;
    const stale = (version(second.id) ?? 1) + 5;

    await admin
      .put('/api/v1/permissions/customers.view/departments', {
        changes: [
          { departmentId: first.id, version: version(first.id), granted: true },
          { departmentId: second.id, version: stale, granted: true },
        ],
      })
      .expect(409);
    const after = await readMatrix();
    expect(after.departments.find((entry) => entry.id === first.id)?.permissionCodes).toEqual([]);
  });

  it('refuses withdrawing an administration permission from the last administrators', async () => {
    const matrix = await readMatrix();
    const holders = matrix.departments.filter((entry) =>
      entry.permissionCodes.includes('department-permissions.manage'),
    );
    const response = await admin
      .put('/api/v1/permissions/department-permissions.manage/departments', {
        changes: holders.map((entry) => ({
          departmentId: entry.id,
          version: entry.version,
          granted: false,
        })),
      })
      .expect(409);
    expect((response.body as ErrorBody).error.message).toMatch(/no active user/);
  });

  it('rejects unknown permission codes and duplicate departments', async () => {
    const department = await createDepartment();
    const matrix = await readMatrix();
    const version = matrix.departments.find((entry) => entry.id === department.id)?.version;
    await admin
      .put('/api/v1/permissions/not.a-permission/departments', {
        changes: [{ departmentId: department.id, version, granted: true }],
      })
      .expect(422);
    await admin
      .put('/api/v1/permissions/agents.view/departments', {
        changes: [
          { departmentId: department.id, version, granted: true },
          { departmentId: department.id, version, granted: false },
        ],
      })
      .expect(422);
  });
});

describe('users (IAM 01, IAM 05)', () => {
  it('creates an account from an employee in the employee department with a temporary password', async () => {
    const operation = await container.prisma.department.findFirstOrThrow({
      where: { code: 'OPERATION' },
    });
    const employee = await createEmployee(operation.id);

    const linkable = (await admin.get('/api/v1/users/linkable-employees').expect(200))
      .body as Envelope<{ id: string }[]>;
    expect(linkable.data.map((entry) => entry.id)).toContain(employee.id);

    const account = await createAccount(employee.id);
    expect(account.department.code).toBe('OPERATION');
    expect(account.employee?.code).toBe(employee.code);
    expect(account.mustChangePassword).toBe(true);

    const after = (await admin.get('/api/v1/users/linkable-employees').expect(200))
      .body as Envelope<{ id: string }[]>;
    expect(after.data.map((entry) => entry.id)).not.toContain(employee.id);

    // One account per employee, and user names are unique.
    await admin
      .post('/api/v1/users', {
        employeeId: employee.id,
        username: `u-${randomUUID().slice(0, 8)}`,
        temporaryPassword: TEST_PASSWORD,
      })
      .expect(409);
    const other = await createEmployee(operation.id);
    const duplicate = await admin
      .post('/api/v1/users', {
        employeeId: other.id,
        username: account.username.toUpperCase(),
        temporaryPassword: TEST_PASSWORD,
      })
      .expect(409);
    expect((duplicate.body as ErrorBody).error.fields?.username).toBeDefined();

    // The temporary password signs in but must be changed first.
    const { agent } = await signIn(app, { username: account.username, password: TEST_PASSWORD });
    await agent.get('/api/v1/customers').set('Origin', WEB_ORIGIN).expect(403);
  });

  it('enforces the password policy on temporary passwords', async () => {
    const operation = await container.prisma.department.findFirstOrThrow({
      where: { code: 'OPERATION' },
    });
    const employee = await createEmployee(operation.id);
    const response = await admin
      .post('/api/v1/users', {
        employeeId: employee.id,
        username: `u-${randomUUID().slice(0, 8)}`,
        temporaryPassword: 'password12345',
      })
      .expect(422);
    expect((response.body as ErrorBody).error.fields?.temporaryPassword).toBeDefined();
  });

  it('moves the linked account when the employee changes department', async () => {
    const from = await createDepartment();
    const to = await createDepartment();
    const employee = await createEmployee(from.id);
    const account = await createAccount(employee.id);

    await admin
      .patch(`/api/v1/employees/${employee.id}`, { version: employee.version, departmentId: to.id })
      .expect(200);
    const moved = (await admin.get(`/api/v1/users/${account.id}`).expect(200))
      .body as Envelope<UserDto>;
    expect(moved.data.department.id).toBe(to.id);

    // The database refuses an account whose department differs from its employee's.
    await expect(
      container.prisma.user.update({ where: { id: account.id }, data: { departmentId: from.id } }),
    ).rejects.toThrow();
  });

  it('disables an account (ending its sessions), blocks archiving its employee until then, and resets passwords', async () => {
    const department = await createDepartment();
    const employee = await createEmployee(department.id);
    const account = await createAccount(employee.id);
    const { agent } = await signIn(app, { username: account.username, password: account.password });

    await admin
      .post(`/api/v1/employees/${employee.id}/archive`, { version: employee.version })
      .expect(409);

    const disabled = (
      (
        await admin
          .post(`/api/v1/users/${account.id}/status`, {
            version: account.version,
            status: 'DISABLED',
          })
          .expect(200)
      ).body as Envelope<UserDto>
    ).data;
    expect(disabled.status).toBe('DISABLED');
    await agent.get('/api/v1/auth/me').set('Origin', WEB_ORIGIN).expect(401);
    await admin
      .post(`/api/v1/employees/${employee.id}/archive`, { version: employee.version })
      .expect(200);

    // Re-enabling needs an active employee.
    await admin
      .post(`/api/v1/users/${account.id}/status`, { version: disabled.version, status: 'ACTIVE' })
      .expect(409);

    const target = await createUser(container, { departmentCode: 'OPERATION' });
    const reset = (
      (
        await admin
          .post(`/api/v1/users/${target.id}/reset-password`, {
            version: 1,
            temporaryPassword: 'Another strong pass 42',
          })
          .expect(200)
      ).body as Envelope<UserDto>
    ).data;
    expect(reset.mustChangePassword).toBe(true);
    const event = await container.prisma.auditEvent.findFirst({
      where: { action: 'user.password.reset', entityId: target.id },
    });
    expect(JSON.stringify(event)).not.toContain('Another strong pass 42');
  });

  it('refuses to disable or reset your own account', async () => {
    const me = (await admin.get(`/api/v1/users/${adminUser.id}`).expect(200))
      .body as Envelope<UserDto>;
    await admin
      .post(`/api/v1/users/${adminUser.id}/status`, {
        version: me.data.version,
        status: 'DISABLED',
      })
      .expect(409);
    await admin
      .post(`/api/v1/users/${adminUser.id}/reset-password`, {
        version: me.data.version,
        temporaryPassword: 'Another strong pass 42',
      })
      .expect(409);
  });

  it('requires users.view to list and users.manage to change accounts', async () => {
    const viewer = await apiAs(
      app,
      await createUser(container, {
        departmentCode: await createDepartmentWith(container, ['users.view']),
      }),
    );
    const list = (await viewer.get('/api/v1/users?pageSize=5').expect(200)).body as Envelope<
      UserDto[]
    >;
    expect(list.data.length).toBeGreaterThan(0);
    await viewer.get('/api/v1/users/linkable-employees').expect(403);
    await viewer.post(`/api/v1/users/${adminUser.id}/sign-out`).expect(403);
  });

  it('filters by several statuses and several departments at once', async () => {
    const first = await createDepartment();
    const second = await createDepartment();
    const third = await createDepartment();
    const inFirst = await createAccount((await createEmployee(first.id)).id);
    const inSecond = await createAccount((await createEmployee(second.id)).id);
    const inThird = await createAccount((await createEmployee(third.id)).id);
    const disabled = (
      (
        await admin
          .post(`/api/v1/users/${inSecond.id}/status`, {
            version: inSecond.version,
            status: 'DISABLED',
          })
          .expect(200)
      ).body as Envelope<UserDto>
    ).data;

    const ids = async (query: string) =>
      (
        (await admin.get(`/api/v1/users?pageSize=100&${query}`).expect(200)).body as Envelope<
          UserDto[]
        >
      ).data
        .map((user) => user.id)
        .sort();

    const both = [inFirst.id, disabled.id].sort();
    expect(await ids(`departmentId=${first.id},${second.id}`)).toEqual(both);
    expect(await ids(`departmentId=${first.id},${second.id}&status=ACTIVE,DISABLED`)).toEqual(both);
    expect(await ids(`departmentId=${first.id},${second.id},${third.id}&status=DISABLED`)).toEqual([
      disabled.id,
    ]);
    // "all" and an empty value mean no restriction, as before.
    expect(await ids(`departmentId=${third.id}&status=all`)).toEqual([inThird.id]);
    expect(await ids(`departmentId=${third.id}&status=`)).toEqual([inThird.id]);

    await admin.get('/api/v1/users?status=LOCKED').expect(422);
    await admin.get('/api/v1/users?departmentId=not-a-uuid').expect(422);
  });
});

describe('audit search (AUD 02)', () => {
  it('filters by action prefix and entity, newest first, and requires audit.view', async () => {
    const department = await createDepartment();
    const page = (
      await admin
        .get(`/api/v1/audit-events?action=department.&entityId=${department.id}`)
        .expect(200)
    ).body as Envelope<{ action: string; actor: { username: string | null } }[]>;
    expect(page.data.map((event) => event.action)).toEqual(['department.created']);
    expect(page.data[0]?.actor.username).toBe(adminUser.username);

    await admin.get('/api/v1/audit-events?from=2026-12-02&to=2026-12-01').expect(422);

    const outsider = await apiAs(
      app,
      await createUser(container, { departmentCode: await createDepartmentWith(container, []) }),
    );
    await outsider.get('/api/v1/audit-events').expect(403);
  });

  it('filters by one or more usernames and actions', async () => {
    const department = await createDepartment();
    await admin
      .post(`/api/v1/departments/${department.id}/archive`, { version: department.version })
      .expect(200);
    const actions = async (query: string) =>
      (
        (await admin.get(`/api/v1/audit-events?entityId=${department.id}&${query}`).expect(200))
          .body as Envelope<{ action: string }[]>
      ).data.map((event) => event.action);
    const both = ['department.archived', 'department.created'];
    expect(await actions('action=department.created')).toEqual(['department.created']);
    expect(await actions('action=department.created,department.archived')).toEqual(both);
    expect(await actions(`actor=${adminUser.username.toUpperCase()}`)).toEqual(both);
    expect(await actions(`actor=nobody,${adminUser.username}`)).toEqual(both);
    expect(await actions('actor=nobody')).toEqual([]);
    expect(await actions('search=department&action=department.created')).toEqual([
      'department.created',
    ]);
    // The names shown in the log are found too.
    expect(await actions('search=department%20ARCHIVED')).toEqual(['department.archived']);
    await admin.get('/api/v1/audit-events?action=Not%20Valid').expect(422);
  });

  it('lists the usernames in the audit log to users with audit.view only', async () => {
    const silent = await createUser(container);
    const names = (
      (await admin.get('/api/v1/audit-events/usernames').expect(200)).body as Envelope<string[]>
    ).data;
    expect(names).toContain(adminUser.username);
    expect(names).not.toContain(silent.username);

    const outsider = await apiAs(
      app,
      await createUser(container, { departmentCode: await createDepartmentWith(container, []) }),
    );
    await outsider.get('/api/v1/audit-events/usernames').expect(403);
  });

  it('filters by one or more record types', async () => {
    const department = await createDepartment();
    const count = async (types: string) =>
      (
        (
          await admin
            .get(`/api/v1/audit-events?entityId=${department.id}&entityType=${types}`)
            .expect(200)
        ).body as Envelope<unknown[]>
      ).data.length;
    expect(await count('department')).toBeGreaterThan(0);
    expect(await count('customer')).toBe(0);
    expect(await count('customer,department')).toBe(await count('department'));
  });

  it('searches the username, action, record type and record id, literally', async () => {
    const department = await createDepartment();
    const byId = (
      (
        await admin
          .get(`/api/v1/audit-events?search=${department.id.slice(0, 13).toUpperCase()}`)
          .expect(200)
      ).body as Envelope<{ action: string; entityId: string | null }[]>
    ).data;
    expect(byId.map((event) => event.entityId)).toContain(department.id);

    const byUser = (
      (
        await admin
          .get(`/api/v1/audit-events?search=${adminUser.username}&pageSize=100`)
          .expect(200)
      ).body as Envelope<{ actor: { username: string | null } }[]>
    ).data;
    expect(byUser.length).toBeGreaterThan(0);

    const byAction = (
      (await admin.get('/api/v1/audit-events?search=department.creat&pageSize=100').expect(200))
        .body as Envelope<{ action: string }[]>
    ).data;
    expect(byAction.length).toBeGreaterThan(0);
    expect(byAction.every((event) => event.action.includes('department.creat'))).toBe(true);

    // % and _ are plain characters, not wildcards.
    const wildcard = (await admin.get('/api/v1/audit-events?search=%25').expect(200))
      .body as Envelope<unknown[]>;
    expect(wildcard.meta.total).toBe(0);
  });
});
