import { z } from 'zod';

import type { ModuleId } from './modules.js';

interface PermissionDefinition {
  readonly module: ModuleId;
  readonly description: string;
}

/**
 * Permission catalogue.
 *
 * Permissions are assigned to departments (client "User Role" screen); a user
 * receives the permissions of their department. Codes are explicit, so
 * administration and finance privileges never depend on a department's name.
 *
 * Each implementation phase adds the codes for the module it delivers. This
 * Phase 2 baseline only contains codes for capabilities that exist now or are
 * delivered next in Phase 3 (identity administration). Codes are synchronised
 * into the `permissions` table on every deployment.
 *
 * Code format: lowercase dotted `resource.action`, enforced by a database
 * check constraint.
 */
export const PERMISSION_CATALOGUE = {
  'users.view': {
    module: 'identity',
    description: 'View internal user accounts',
  },
  'users.manage': {
    module: 'identity',
    description: 'Create, update and disable users, reset credentials and force sign-out',
  },
  'departments.view': {
    module: 'identity',
    description: 'View departments',
  },
  'departments.manage': {
    module: 'identity',
    description: 'Create, rename and archive departments',
  },
  'department-permissions.manage': {
    module: 'identity',
    description: 'Assign permissions to departments (User Role)',
  },
  'audit.view': {
    module: 'identity',
    description: 'Search audit events',
  },
} as const satisfies Record<string, PermissionDefinition>;

export type PermissionCode = keyof typeof PERMISSION_CATALOGUE;

export const PERMISSION_CODES = Object.keys(PERMISSION_CATALOGUE) as [
  PermissionCode,
  ...PermissionCode[],
];

export const PermissionCodeSchema = z.enum(PERMISSION_CODES);

/** Database check constraint mirrors this pattern (see the foundation migration). */
export const PERMISSION_CODE_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;

export function isPermissionCode(value: string): value is PermissionCode {
  return Object.prototype.hasOwnProperty.call(PERMISSION_CATALOGUE, value);
}

export function permissionModule(code: PermissionCode): ModuleId {
  return PERMISSION_CATALOGUE[code].module;
}
