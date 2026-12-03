import { errors } from '../../lib/errors.js';

/**
 * Department business rules (client decision 2026-12-02): the seeded Admin,
 * Operation and Finance departments are system departments and can never be
 * archived. The database enforces the same rule
 * (migration 20261202180000_protect_seeded_departments); this check gives
 * users a clear message before the database is reached.
 */
export const SEEDED_DEPARTMENT_ARCHIVE_MESSAGE =
  'Admin, Operation and Finance are system departments and cannot be archived';

export function assertDepartmentCanBeArchived(department: {
  readonly isSeeded: boolean;
  readonly archivedAt: Date | null;
}): void {
  if (department.isSeeded) throw errors.conflict(SEEDED_DEPARTMENT_ARCHIVE_MESSAGE);
  if (department.archivedAt !== null) throw errors.conflict('The department is already archived');
}
