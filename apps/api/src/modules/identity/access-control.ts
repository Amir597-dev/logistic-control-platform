import type { PermissionCode } from '@lcs/contracts';

import { errors } from '../../lib/errors.js';
import type { DbClient } from '../../lib/prisma.js';

/**
 * Lock-out protection (ADR 0002). After any change to grants, user status,
 * user or employee departments, or department archiving, at least one active
 * user in an active department must still be able to manage users and
 * department permissions; otherwise nobody could repair access from the
 * application.
 */
export const ADMINISTRATION_PERMISSIONS: readonly PermissionCode[] = [
  'users.manage',
  'department-permissions.manage',
];

export const LOCKOUT_MESSAGE =
  'This change would leave no active user who can manage users and permissions';

/**
 * Arbitrary constant identifying the access-control advisory lock. Every
 * transaction that can reduce administrative access takes it first, so two
 * concurrent changes cannot each pass the check and together lock everyone out.
 */
const ACCESS_CONTROL_LOCK_KEY = 7_310_003;

export async function lockAccessControl(tx: DbClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ACCESS_CONTROL_LOCK_KEY}::bigint)`;
}

export async function assertAdministrationRemainsPossible(tx: DbClient): Promise<void> {
  const administrators = await tx.user.count({
    where: {
      status: 'ACTIVE',
      department: {
        archivedAt: null,
        AND: ADMINISTRATION_PERMISSIONS.map((permissionCode) => ({
          permissions: { some: { permissionCode } },
        })),
      },
    },
  });
  if (administrators === 0) throw errors.conflict(LOCKOUT_MESSAGE);
}
