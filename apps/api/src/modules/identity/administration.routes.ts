import {
  CreateDepartmentRequestSchema,
  CreateUserRequestSchema,
  DepartmentListQuerySchema,
  IdParamsSchema,
  LinkableEmployeeQuerySchema,
  PermissionCodeParamsSchema,
  ReplaceDepartmentPermissionsRequestSchema,
  ResetUserPasswordRequestSchema,
  SetUserStatusRequestSchema,
  UpdateDepartmentRequestSchema,
  UpdatePermissionDepartmentsRequestSchema,
  UpdateUserRequestSchema,
  UserListQuerySchema,
  VersionedActionSchema,
} from '@lcs/contracts';
import { Router } from 'express';

import { commandContext } from '../../http/auth-context.js';
import { handle } from '../../http/handler.js';
import { requireAnyPermission, requirePermission } from '../../http/middleware/require-auth.js';
import { sendData, sendPage } from '../../http/respond.js';
import type { DepartmentService } from './departments.service.js';
import type { UserService } from './users.service.js';

interface AdministrationRouterDeps {
  readonly departments: DepartmentService;
  readonly users: UserService;
}

/**
 * Identity administration under /api/v1 (Phase 3): departments, the User Role
 * permission matrix and internal user accounts. Every route checks its
 * permission on the server; the UI only hides what the user cannot do.
 */
export function createAdministrationRouter(deps: AdministrationRouterDeps): Router {
  const { departments, users } = deps;
  const router = Router();

  // ---------------------------------------------------------------- departments

  // The department list also feeds the Employee form, so employee editors may read it.
  router.get(
    '/departments',
    requireAnyPermission('departments.view', 'employees.view', 'employees.manage'),
    handle({ query: DepartmentListQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await departments.list(query.status));
    }),
  );

  router.get(
    '/departments/:id',
    requirePermission('departments.view'),
    handle({ params: IdParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await departments.get(params.id));
    }),
  );

  router.post(
    '/departments',
    requirePermission('departments.manage'),
    handle({ body: CreateDepartmentRequestSchema }, async ({ body }, req, res) => {
      sendData(res, 201, await departments.create(body, commandContext(req)));
    }),
  );

  router.patch(
    '/departments/:id',
    requirePermission('departments.manage'),
    handle(
      { params: IdParamsSchema, body: UpdateDepartmentRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await departments.rename(params.id, body, commandContext(req)));
      },
    ),
  );

  router.post(
    '/departments/:id/archive',
    requirePermission('departments.manage'),
    handle(
      { params: IdParamsSchema, body: VersionedActionSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await departments.archive(params.id, body.version, commandContext(req)));
      },
    ),
  );

  router.post(
    '/departments/:id/restore',
    requirePermission('departments.manage'),
    handle(
      { params: IdParamsSchema, body: VersionedActionSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await departments.restore(params.id, body.version, commandContext(req)));
      },
    ),
  );

  // ------------------------------------------------- User Role (department grants)

  router.get(
    '/department-permissions',
    requireAnyPermission('department-permissions.manage', 'departments.view'),
    handle({}, async (_input, _req, res) => {
      sendData(res, 200, await departments.permissionMatrix());
    }),
  );

  router.put(
    '/departments/:id/permissions',
    requirePermission('department-permissions.manage'),
    handle(
      { params: IdParamsSchema, body: ReplaceDepartmentPermissionsRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(
          res,
          200,
          await departments.replacePermissions(params.id, body, commandContext(req)),
        );
      },
    ),
  );

  router.put(
    '/permissions/:code/departments',
    requirePermission('department-permissions.manage'),
    handle(
      { params: PermissionCodeParamsSchema, body: UpdatePermissionDepartmentsRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(
          res,
          200,
          await departments.updatePermissionDepartments(params.code, body, commandContext(req)),
        );
      },
    ),
  );

  // ----------------------------------------------------------------------- users

  router.get(
    '/users',
    requirePermission('users.view'),
    handle({ query: UserListQuerySchema }, async ({ query }, _req, res) => {
      sendPage(res, await users.list(query));
    }),
  );

  // Registered before '/users/:id' so the literal segment is not read as an id.
  router.get(
    '/users/linkable-employees',
    requirePermission('users.manage'),
    handle({ query: LinkableEmployeeQuerySchema }, async ({ query }, _req, res) => {
      sendData(res, 200, await users.linkableEmployees(query.search));
    }),
  );

  router.get(
    '/users/:id',
    requirePermission('users.view'),
    handle({ params: IdParamsSchema }, async ({ params }, _req, res) => {
      sendData(res, 200, await users.get(params.id));
    }),
  );

  router.post(
    '/users',
    requirePermission('users.manage'),
    handle({ body: CreateUserRequestSchema }, async ({ body }, req, res) => {
      sendData(res, 201, await users.create(body, commandContext(req)));
    }),
  );

  router.patch(
    '/users/:id',
    requirePermission('users.manage'),
    handle(
      { params: IdParamsSchema, body: UpdateUserRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await users.update(params.id, body, commandContext(req)));
      },
    ),
  );

  router.post(
    '/users/:id/status',
    requirePermission('users.manage'),
    handle(
      { params: IdParamsSchema, body: SetUserStatusRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await users.setStatus(params.id, body, commandContext(req)));
      },
    ),
  );

  router.post(
    '/users/:id/reset-password',
    requirePermission('users.manage'),
    handle(
      { params: IdParamsSchema, body: ResetUserPasswordRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await users.resetPassword(params.id, body, commandContext(req)));
      },
    ),
  );

  router.post(
    '/users/:id/sign-out',
    requirePermission('users.manage'),
    handle({ params: IdParamsSchema }, async ({ params }, req, res) => {
      const revokedSessions = await users.forceSignOut(params.id, commandContext(req));
      sendData(res, 200, { revokedSessions });
    }),
  );

  return router;
}
