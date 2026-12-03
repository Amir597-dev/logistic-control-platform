import { isPermissionCode, PERMISSION_CATALOGUE, PERMISSION_CODES } from '@lcs/contracts';

import type { PrismaClient } from '../lib/prisma.js';
import type { AuditService } from '../modules/audit/index.js';

/** Departments created at deployment (client requirement and spec MDM 03). */
export const SEEDED_DEPARTMENTS = [
  { code: 'ADMIN', name: 'Admin' },
  { code: 'OPERATION', name: 'Operation' },
  { code: 'FINANCE', name: 'Finance' },
] as const;

export const ADMIN_DEPARTMENT_CODE = 'ADMIN';

export interface ReferenceDataReport {
  readonly permissionsAdded: readonly string[];
  readonly permissionsRemoved: readonly string[];
  readonly departmentsCreated: readonly string[];
}

/**
 * Idempotent reference-data synchronisation, run on every deployment after
 * migrations:
 *  - the `permissions` table mirrors the catalogue in @lcs/contracts;
 *    codes removed from the catalogue are deleted with their grants;
 *  - seeded departments are created once (a department with the same code,
 *    even archived, is never recreated);
 *  - permissions that are new in this release are granted to the Admin
 *    department. Grants an administrator removed later are not restored.
 * Everything runs in one transaction and is audited when anything changed.
 */
export async function syncReferenceData(
  prisma: PrismaClient,
  audit: AuditService,
): Promise<ReferenceDataReport> {
  return prisma.$transaction(async (tx) => {
    const existing = new Set<string>(
      (await tx.permission.findMany({ select: { code: true } })).map((row) => row.code),
    );

    const permissionsAdded: string[] = [];
    for (const code of PERMISSION_CODES) {
      const { module, description } = PERMISSION_CATALOGUE[code];
      await tx.permission.upsert({
        where: { code },
        create: { code, module, description },
        update: { module, description },
      });
      if (!existing.has(code)) permissionsAdded.push(code);
    }

    const permissionsRemoved = [...existing].filter((code) => !isPermissionCode(code));
    if (permissionsRemoved.length > 0) {
      await tx.permission.deleteMany({ where: { code: { in: permissionsRemoved } } });
    }

    const departmentsCreated: string[] = [];
    for (const department of SEEDED_DEPARTMENTS) {
      const found = await tx.department.findFirst({ where: { code: department.code } });
      if (!found) {
        await tx.department.create({ data: { ...department, isSeeded: true } });
        departmentsCreated.push(department.code);
      }
    }

    if (permissionsAdded.length > 0) {
      const admin = await tx.department.findFirst({
        where: { code: ADMIN_DEPARTMENT_CODE, archivedAt: null },
      });
      if (!admin) throw new Error('The Admin department is missing or archived');
      await tx.departmentPermission.createMany({
        data: permissionsAdded.map((permissionCode) => ({
          departmentId: admin.id,
          permissionCode,
        })),
        skipDuplicates: true,
      });
    }

    const report = { permissionsAdded, permissionsRemoved, departmentsCreated };
    if (permissionsAdded.length + permissionsRemoved.length + departmentsCreated.length > 0) {
      await audit.record(
        {
          action: 'system.reference-data.synchronized',
          entityType: 'system',
          actor: null,
          metadata: { ...report },
        },
        tx,
      );
    }
    return report;
  });
}
