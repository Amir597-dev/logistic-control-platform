import { z } from 'zod';

import { AUDIT_ACTIONS } from './audit-actions.js';
import { PASSWORD_POLICY, USERNAME_POLICY } from './auth.js';
import { PaginationQuerySchema } from './common.js';
import {
  commaSeparatedFilter,
  RecordStatusFilterSchema,
  requiredText,
  SearchSchema,
  SortOrderSchema,
  VersionSchema,
} from './fields.js';
import { ModuleIdSchema } from './modules.js';
import { PermissionCodeSchema } from './permissions.js';

/**
 * Identity administration contracts (Phase 3; spec IAM 01, IAM 03, IAM 05,
 * IAM 07, AUD 02; client "New > User", "New > Department" and "Setup > User Role").
 */

// ---------------------------------------------------------------------------
// Departments
// ---------------------------------------------------------------------------

export const DepartmentSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  /** Admin, Operation and Finance: cannot be archived and keep their code. */
  isSeeded: z.boolean(),
  activeUserCount: z.number().int(),
  activeEmployeeCount: z.number().int(),
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  version: z.number().int(),
});
export type Department = z.infer<typeof DepartmentSchema>;

export const CreateDepartmentRequestSchema = z.strictObject({ name: requiredText(100) });
export type CreateDepartmentRequest = z.input<typeof CreateDepartmentRequestSchema>;

export const UpdateDepartmentRequestSchema = z.strictObject({
  version: VersionSchema,
  name: requiredText(100),
});
export type UpdateDepartmentRequest = z.input<typeof UpdateDepartmentRequestSchema>;

export const DepartmentListQuerySchema = z.strictObject({ status: RecordStatusFilterSchema });

// ---------------------------------------------------------------------------
// User Role: permissions granted to departments (ADR 0002)
// ---------------------------------------------------------------------------

export const PermissionDescriptorSchema = z.object({
  code: PermissionCodeSchema,
  module: ModuleIdSchema,
  /** Short name, e.g. "Manage users". */
  label: z.string(),
  description: z.string(),
  /** False while the module is switched off in this environment (feature flag). */
  moduleEnabled: z.boolean(),
});
export type PermissionDescriptor = z.infer<typeof PermissionDescriptorSchema>;

export const DepartmentPermissionsSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  isSeeded: z.boolean(),
  permissionCodes: z.array(PermissionCodeSchema),
  version: z.number().int(),
});
export type DepartmentPermissions = z.infer<typeof DepartmentPermissionsSchema>;

export const PermissionMatrixSchema = z.object({
  permissions: z.array(PermissionDescriptorSchema),
  departments: z.array(DepartmentPermissionsSchema),
});
export type PermissionMatrix = z.infer<typeof PermissionMatrixSchema>;

/** Replaces the complete grant set of one department. */
export const ReplaceDepartmentPermissionsRequestSchema = z.strictObject({
  version: VersionSchema,
  permissionCodes: z
    .array(PermissionCodeSchema)
    .max(500)
    .refine((codes) => new Set(codes).size === codes.length, 'Each permission may appear once'),
});
export type ReplaceDepartmentPermissionsRequest = z.input<
  typeof ReplaceDepartmentPermissionsRequestSchema
>;

export const PermissionCodeParamsSchema = z.strictObject({ code: PermissionCodeSchema });

/**
 * Changes which departments hold one permission (the User Role edit dialog).
 * Lists only the departments whose grant changes, each with the version that
 * was read; all changes are saved together or none is.
 */
export const UpdatePermissionDepartmentsRequestSchema = z.strictObject({
  changes: z
    .array(
      z.strictObject({
        departmentId: z.uuid('Invalid identifier'),
        version: VersionSchema,
        granted: z.boolean(),
      }),
    )
    .min(1, 'Change at least one department')
    .max(500)
    .refine(
      (changes) => new Set(changes.map((change) => change.departmentId)).size === changes.length,
      'Each department may appear once',
    ),
});
export type UpdatePermissionDepartmentsRequest = z.input<
  typeof UpdatePermissionDepartmentsRequestSchema
>;

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export const USER_STATUSES = ['ACTIVE', 'DISABLED'] as const;
export const UserStatusSchema = z.enum(USER_STATUSES);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const UserAccountSchema = z.object({
  id: z.uuid(),
  username: z.string(),
  displayName: z.string(),
  status: UserStatusSchema,
  /** Always the linked employee's department (client decision 2026-12-03). */
  department: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
  /** Null only for the first administrator created by the bootstrap command. */
  employee: z.object({ id: z.uuid(), code: z.string(), fullName: z.string() }).nullable(),
  mustChangePassword: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  version: z.number().int(),
});
export type UserAccount = z.infer<typeof UserAccountSchema>;

export const UsernameSchema = z
  .string({ error: 'Required' })
  .trim()
  .toLowerCase()
  .min(USERNAME_POLICY.minLength, `Use at least ${USERNAME_POLICY.minLength} characters`)
  .max(USERNAME_POLICY.maxLength, `Use at most ${USERNAME_POLICY.maxLength} characters`)
  .regex(USERNAME_POLICY.pattern, 'Use letters, digits, dot, dash or underscore');

/** A temporary password the user must replace at the first sign-in. */
export const TemporaryPasswordSchema = z
  .string({ error: 'Required' })
  .min(PASSWORD_POLICY.minLength, `Use at least ${PASSWORD_POLICY.minLength} characters`)
  .max(PASSWORD_POLICY.maxLength, `Use at most ${PASSWORD_POLICY.maxLength} characters`);

export const CreateUserRequestSchema = z.strictObject({
  employeeId: z.uuid('Select an employee'),
  username: UsernameSchema,
  /** Defaults to the employee's name. */
  displayName: requiredText(100).optional(),
  temporaryPassword: TemporaryPasswordSchema,
});
export type CreateUserRequest = z.input<typeof CreateUserRequestSchema>;

/**
 * `employeeId` links an account that has no employee yet (the bootstrap
 * administrator) or moves the account to another employee; the department
 * follows the employee. Unlinking is not possible.
 */
export const UpdateUserRequestSchema = z.strictObject({
  version: VersionSchema,
  displayName: requiredText(100).optional(),
  employeeId: z.uuid('Select an employee').optional(),
});
export type UpdateUserRequest = z.input<typeof UpdateUserRequestSchema>;

export const SetUserStatusRequestSchema = z.strictObject({
  version: VersionSchema,
  status: UserStatusSchema,
});
export type SetUserStatusRequest = z.input<typeof SetUserStatusRequestSchema>;

export const ResetUserPasswordRequestSchema = z.strictObject({
  version: VersionSchema,
  temporaryPassword: TemporaryPasswordSchema,
});
export type ResetUserPasswordRequest = z.input<typeof ResetUserPasswordRequestSchema>;

export const ForceSignOutResultSchema = z.object({ revokedSessions: z.number().int() });

/** Active employees in active departments without an account (New User form). */
export const LinkableEmployeeSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  fullName: z.string(),
  department: z.object({ id: z.uuid(), name: z.string() }),
});
export type LinkableEmployee = z.infer<typeof LinkableEmployeeSchema>;

export const LinkableEmployeeQuerySchema = z.strictObject({ search: SearchSchema });

export const USER_SORT_FIELDS = ['username', 'displayName', 'lastLoginAt', 'createdAt'] as const;
/**
 * `status` and `departmentId` take one or more comma-separated values
 * (`status=ACTIVE,DISABLED`, `departmentId=<id>,<id>`); missing means all.
 */
export const UserListQuerySchema = PaginationQuerySchema.extend({
  search: SearchSchema,
  status: commaSeparatedFilter(UserStatusSchema, USER_STATUSES.length),
  departmentId: commaSeparatedFilter(z.uuid(), 50),
  sort: z.enum(USER_SORT_FIELDS).default('username'),
  order: SortOrderSchema,
}).strict();
export type UserListQuery = z.infer<typeof UserListQuerySchema>;

// ---------------------------------------------------------------------------
// Audit search (AUD 02)
// ---------------------------------------------------------------------------

export const AuditEventSchema = z.object({
  id: z.uuid(),
  occurredAt: z.iso.datetime(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  actor: z.object({ id: z.uuid().nullable(), username: z.string().nullable() }),
  requestId: z.string().nullable(),
  ipAddress: z.string().nullable(),
  changes: z.record(z.string(), z.object({ from: z.unknown(), to: z.unknown() })).nullable(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

/**
 * Dates are inclusive `from` and exclusive `to` (spec 7.4), interpreted as
 * whole days in Africa/Addis_Ababa.
 */
export const AuditEventListQuerySchema = PaginationQuerySchema.extend({
  /** Text found in the username, action, record type or record id (literal, case-insensitive). */
  search: SearchSchema,
  /** Usernames, ignoring case. */
  actor: commaSeparatedFilter(z.string().max(USERNAME_POLICY.maxLength).toLowerCase(), 50),
  /** Actions, or the beginning of one: `user.` finds every user action. */
  action: commaSeparatedFilter(
    z
      .string()
      .max(100)
      .regex(/^[a-z0-9._-]*$/, 'Use lowercase letters, digits, dots and dashes'),
    AUDIT_ACTIONS.length,
  ),
  entityType: commaSeparatedFilter(z.string().max(64), 50),
  entityId: z.string().trim().max(100).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
})
  .strict()
  .refine((query) => !query.from || !query.to || query.from < query.to, {
    error: 'The end date must be after the start date',
    path: ['to'],
  });
export type AuditEventListQuery = z.infer<typeof AuditEventListQuerySchema>;
