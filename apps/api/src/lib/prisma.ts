import { type Prisma, PrismaClient } from '@prisma/client';

import type { Config } from '../config/env.js';

/**
 * Pool size and pool wait time are set on DATABASE_URL with the
 * `connection_limit` and `pool_timeout` parameters (docs/environment-variables.md).
 * Statement timeouts are enforced on the database role.
 */
export function createPrismaClient(config: Pick<Config, 'database'>): PrismaClient {
  return new PrismaClient({ datasourceUrl: config.database.url });
}

/** Either the root client or an interactive-transaction client. */
export type DbClient = PrismaClient | Prisma.TransactionClient;

export type { PrismaClient };
