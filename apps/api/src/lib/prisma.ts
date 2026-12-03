import { PrismaPg } from '@prisma/adapter-pg';

import { Prisma, PrismaClient } from '../generated/prisma/client.js';

export interface DatabaseConnectionOptions {
  readonly url: string;
  /** Maximum open connections in this process's pool. Default 10. */
  readonly poolMax?: number;
  /** How long to wait for a free connection, in milliseconds. Default 10 000. */
  readonly poolTimeoutMs?: number;
}

/**
 * Database client (Prisma 7 with the node-postgres driver adapter).
 *
 * The API passes its validated configuration (DATABASE_POOL_MAX,
 * DATABASE_POOL_TIMEOUT_SECONDS); command-line tools use the defaults.
 * Statement timeouts, idle-in-transaction limits and the UTC time zone are
 * enforced on the database role (infrastructure/postgres/sql/create-app-role.sql).
 *
 * Every other file imports the client and Prisma types from here, never from
 * the generated folder, so the generator location can change in one place.
 */
export function createPrismaClient(options: DatabaseConnectionOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: options.url,
    max: options.poolMax ?? 10,
    connectionTimeoutMillis: options.poolTimeoutMs ?? 10_000,
    idleTimeoutMillis: 30_000,
  });
  return new PrismaClient({ adapter });
}

/** Either the root client or an interactive-transaction client. */
export type DbClient = PrismaClient | Prisma.TransactionClient;

export { Prisma, PrismaClient };
