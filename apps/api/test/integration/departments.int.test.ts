import { afterAll, describe, expect, it } from 'vitest';

import { SEEDED_DEPARTMENTS } from '../../src/database/reference-data.js';
import { createTestContext } from './helpers.js';

const { container } = createTestContext();

afterAll(async () => {
  await container.dispose();
});

describe('seeded departments (client decision 2026-12-02)', () => {
  it('exist after reference-data synchronisation and are marked as seeded', async () => {
    const seeded = await container.prisma.department.findMany({
      where: { isSeeded: true, archivedAt: null },
      orderBy: { code: 'asc' },
      select: { code: true, name: true },
    });
    expect(seeded.map((department) => department.code)).toEqual(
      SEEDED_DEPARTMENTS.map((department) => department.code).sort(),
    );
  });

  it('cannot be archived, deleted, re-coded or un-seeded through the application role', async () => {
    const admin = await container.prisma.department.findFirstOrThrow({ where: { code: 'ADMIN' } });

    await expect(
      container.prisma.department.update({
        where: { id: admin.id },
        data: { archivedAt: new Date() },
      }),
    ).rejects.toThrow();
    await expect(
      container.prisma.department.update({ where: { id: admin.id }, data: { code: 'ADMINS' } }),
    ).rejects.toThrow();
    await expect(
      container.prisma.department.update({ where: { id: admin.id }, data: { isSeeded: false } }),
    ).rejects.toThrow();
    await expect(container.prisma.department.delete({ where: { id: admin.id } })).rejects.toThrow();

    const unchanged = await container.prisma.department.findUniqueOrThrow({
      where: { id: admin.id },
    });
    expect(unchanged.archivedAt).toBeNull();
    expect(unchanged.isSeeded).toBe(true);
  });
});
