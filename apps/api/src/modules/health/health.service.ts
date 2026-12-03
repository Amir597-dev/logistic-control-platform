import { readdir } from 'node:fs/promises';

import type { Liveness, Readiness } from '@lcs/contracts';

import type { Logger } from '../../lib/logger.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { StorageProvider } from '../../platform/storage/index.js';

const CHECK_TIMEOUT_MS = 3_000;
const READINESS_CACHE_MS = 5_000;
const MIGRATION_DIRECTORY = /^\d{14}_[a-z0-9_]+$/;

interface HealthServiceDeps {
  readonly prisma: PrismaClient;
  readonly storage: StorageProvider;
  readonly logger: Logger;
  readonly release: string;
  /** Directory containing the Prisma migrations shipped with this release. */
  readonly migrationsDirectory: string;
}

/**
 * Liveness and readiness (spec section 14.3).
 *
 * Liveness only proves the event loop responds and never touches external
 * services, so a database outage does not cause restart loops. Readiness
 * verifies the database, that every migration shipped with this release has
 * been applied, and that document storage is reachable. Readiness turns
 * not-ready as soon as shutdown begins so load balancers drain the instance.
 */
export class HealthService {
  private readonly startedAt = Date.now();
  private shuttingDown = false;
  private cached: { readonly value: Readiness; readonly at: number } | undefined;
  private expectedMigrations: Promise<string[]> | undefined;

  constructor(private readonly deps: HealthServiceDeps) {}

  liveness(): Liveness {
    return {
      status: 'ok',
      release: this.deps.release,
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
    };
  }

  markShuttingDown(): void {
    this.shuttingDown = true;
    this.cached = undefined;
  }

  async readiness(): Promise<Readiness> {
    if (this.shuttingDown) return this.result('failed', 'failed', 'failed');
    if (this.cached && Date.now() - this.cached.at < READINESS_CACHE_MS) return this.cached.value;

    const [database, migrations, storage] = await Promise.all([
      this.check('database', () => this.deps.prisma.$queryRaw`SELECT 1`),
      this.check('migrations', () => this.checkMigrations()),
      this.check('storage', () => this.deps.storage.checkHealth()),
    ]);
    const value = this.result(database, migrations, storage);
    this.cached = { value, at: Date.now() };
    return value;
  }

  private result(
    database: 'ok' | 'failed',
    migrations: 'ok' | 'failed',
    storage: 'ok' | 'failed',
  ): Readiness {
    const ready = database === 'ok' && migrations === 'ok' && storage === 'ok';
    return {
      status: ready ? 'ready' : 'not_ready',
      release: this.deps.release,
      checks: { database, migrations, storage },
    };
  }

  private async checkMigrations(): Promise<void> {
    this.expectedMigrations ??= readdir(this.deps.migrationsDirectory, {
      withFileTypes: true,
    }).then((entries) =>
      entries
        .filter((entry) => entry.isDirectory() && MIGRATION_DIRECTORY.test(entry.name))
        .map((entry) => entry.name),
    );
    const expected = await this.expectedMigrations;
    const applied = await this.deps.prisma.$queryRaw<{ migration_name: string }[]>`
      SELECT "migration_name" FROM "_prisma_migrations"
      WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`;
    const appliedNames = new Set(applied.map((row) => row.migration_name));
    const missing = expected.filter((name) => !appliedNames.has(name));
    if (missing.length > 0) {
      throw new Error(`Pending database migrations: ${missing.join(', ')}`);
    }
  }

  private async check(name: string, probe: () => Promise<unknown>): Promise<'ok' | 'failed'> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        probe(),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`${name} check timed out`));
          }, CHECK_TIMEOUT_MS);
        }),
      ]);
      return 'ok';
    } catch (error) {
      this.deps.logger.warn({ err: error, check: name }, 'Readiness check failed');
      return 'failed';
    } finally {
      clearTimeout(timer);
    }
  }
}
