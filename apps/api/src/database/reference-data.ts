import {
  type ExpenseTypeSystemKey,
  isPermissionCode,
  PERMISSION_CATALOGUE,
  PERMISSION_CODES,
} from '@lcs/contracts';

import { findActiveByNormalizedName } from '../lib/persistence.js';
import type { PrismaClient } from '../lib/prisma.js';
import type { AuditService } from '../modules/audit/index.js';
import { OPERATOR_TRANSACTION_OPTIONS } from './transaction-options.js';

/** Departments created at deployment (client requirement and spec MDM 03). */
export const SEEDED_DEPARTMENTS = [
  { code: 'ADMIN', name: 'Admin' },
  { code: 'OPERATION', name: 'Operation' },
  { code: 'FINANCE', name: 'Finance' },
] as const;

export const ADMIN_DEPARTMENT_CODE = 'ADMIN';

/**
 * Expense types that later phases refer to by key: File Cost (Phase 4),
 * Service Charge, Delivery Order and No9 Approved (Phase 5). They are created
 * once without a default value; administrators may rename them and set the
 * default (client decision 2026-12-03).
 */
export const SYSTEM_EXPENSE_TYPES: readonly { key: ExpenseTypeSystemKey; name: string }[] = [
  { key: 'FILE_COST', name: 'File Cost' },
  { key: 'SERVICE_CHARGE', name: 'Service Charge' },
  { key: 'DELIVERY_ORDER', name: 'Delivery Order' },
  { key: 'NO9_APPROVED', name: 'No9 Approved' },
];

export interface ReferenceDataReport {
  readonly permissionsAdded: readonly string[];
  readonly permissionsRemoved: readonly string[];
  readonly departmentsCreated: readonly string[];
  readonly expenseTypesCreated: readonly string[];
}

/**
 * Idempotent reference-data synchronisation, run on every deployment after
 * migrations:
 *  - the `permissions` table mirrors the catalogue in @lcs/contracts;
 *    codes removed from the catalogue are deleted with their grants;
 *  - seeded departments are created once (a department with the same code,
 *    even archived, is never recreated);
 *  - permissions that are new in this release are granted to the Admin
 *    department. Grants an administrator removed later are not restored;
 *  - system expense types are created once, identified by their key.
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

    const expenseTypesCreated: string[] = [];
    for (const expenseType of SYSTEM_EXPENSE_TYPES) {
      const found = await tx.expenseType.findUnique({ where: { systemKey: expenseType.key } });
      if (found) continue;
      const clash = await findActiveByNormalizedName(
        tx,
        'expense_types',
        expenseType.name,
        undefined,
      );
      if (clash) {
        throw new Error(
          `Cannot create the system expense type ${expenseType.name}: the active expense type ` +
            `${clash.code} has the same name. Rename or archive it, then deploy again.`,
        );
      }
      await tx.expenseType.create({ data: { name: expenseType.name, systemKey: expenseType.key } });
      expenseTypesCreated.push(expenseType.key);
    }

    const report = {
      permissionsAdded,
      permissionsRemoved,
      departmentsCreated,
      expenseTypesCreated,
    };
    const changed =
      permissionsAdded.length +
      permissionsRemoved.length +
      departmentsCreated.length +
      expenseTypesCreated.length;
    if (changed > 0) {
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
  }, OPERATOR_TRANSACTION_OPTIONS);
}
