import type { DbClient } from '../../lib/prisma.js';

/**
 * What the identity module needs to know about employees (users are created
 * by selecting an employee; departments with active employees cannot be
 * archived).
 *
 * Employees belong to the master-data module, which itself depends on
 * identity. To keep the dependency one-way, identity declares this port and
 * the composition root (src/container.ts) supplies master-data's
 * implementation.
 */
export interface DirectoryEmployee {
  readonly id: string;
  readonly code: string;
  readonly fullName: string;
  readonly departmentId: string;
  readonly archived: boolean;
}

export interface LinkableEmployeeRow extends DirectoryEmployee {
  readonly departmentName: string;
}

export interface EmployeeDirectory {
  findEmployee(tx: DbClient, employeeId: string): Promise<DirectoryEmployee | null>;
  /** Active employees per department id. */
  countActiveByDepartment(tx: DbClient): Promise<ReadonlyMap<string, number>>;
  /** Active employees in active departments that have no user account yet. */
  listLinkable(
    tx: DbClient,
    options: { readonly search: string | undefined; readonly limit: number },
  ): Promise<readonly LinkableEmployeeRow[]>;
}
