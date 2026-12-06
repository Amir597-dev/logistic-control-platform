/**
 * Interactive-transaction limits for the operator commands (db:sync,
 * bootstrap-admin, reset-password).
 *
 * Prisma's defaults (wait 2 s for a connection, 5 s for the whole
 * transaction) suit API requests next to the database. These commands are
 * often run from an operator's machine against a remote database (for example
 * a managed PostgreSQL in another country), where every statement pays a full
 * network round trip and a sleeping serverless database first has to wake up.
 * Reference-data synchronisation issues dozens of statements, so it exceeded
 * 5 s there. The commands run rarely and alone, so a generous limit is safe.
 */
export const OPERATOR_TRANSACTION_OPTIONS = {
  maxWait: 30_000,
  timeout: 120_000,
} as const;
