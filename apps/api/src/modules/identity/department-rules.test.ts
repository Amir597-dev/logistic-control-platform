import { describe, expect, it } from 'vitest';

import { AppError } from '../../lib/errors.js';
import {
  assertDepartmentCanBeArchived,
  SEEDED_DEPARTMENT_ARCHIVE_MESSAGE,
} from './department-rules.js';

function captured(run: () => void): AppError | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  return undefined;
}

describe('assertDepartmentCanBeArchived', () => {
  it('refuses to archive seeded departments with a clear conflict', () => {
    const error = captured(() => {
      assertDepartmentCanBeArchived({ isSeeded: true, archivedAt: null });
    });
    expect(error?.status).toBe(409);
    expect(error?.code).toBe('CONFLICT');
    expect(error?.message).toBe(SEEDED_DEPARTMENT_ARCHIVE_MESSAGE);
  });

  it('refuses to archive a department twice', () => {
    const error = captured(() => {
      assertDepartmentCanBeArchived({ isSeeded: false, archivedAt: new Date() });
    });
    expect(error?.code).toBe('CONFLICT');
  });

  it('allows archiving an active, administrator-created department', () => {
    expect(
      captured(() => {
        assertDepartmentCanBeArchived({ isSeeded: false, archivedAt: null });
      }),
    ).toBeUndefined();
  });
});
