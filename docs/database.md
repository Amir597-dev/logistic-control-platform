# Database and migrations

## Roles

| Role        | Used by                                               | Privileges                                                                              |
| ----------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `lcs_owner` | `prisma migrate deploy`, reference-data sync, backups | Owns every table; creates and changes the schema                                        |
| `lcs_app`   | The running API                                       | SELECT/INSERT/UPDATE/DELETE on tables; no DDL; INSERT and SELECT only on `audit_events` |

Set-up scripts: `infrastructure/postgres/sql/create-app-role.sql` (once per server) and
`grant-app-privileges.sql` (once per database, before the first migration). Docker Compose runs
both automatically.

## Prisma 7 setup

| File                             | Purpose                                                                                |
| -------------------------------- | -------------------------------------------------------------------------------------- |
| `apps/api/prisma/schema.prisma`  | Data model; `prisma-client` generator                                                  |
| `apps/api/prisma.config.ts`      | CLI configuration: schema and migrations paths, `DATABASE_URL` for migrate commands    |
| `apps/api/src/generated/prisma/` | Generated TypeScript client (not committed; created by `prisma generate`)              |
| `apps/api/src/lib/prisma.ts`     | The only place that creates the client: node-postgres driver adapter and pool settings |

`pnpm install` does not generate the client. `build`, `typecheck`, `test` and `db:migrate` run
`prisma generate` first; after pulling schema changes, run `pnpm --filter @lcs/api db:generate`
if your editor shows missing Prisma types.

## Conventions

- snake_case tables and columns, mapped to camelCase in `schema.prisma` with `@map`/`@@map`.
- `TIMESTAMPTZ(3)` in UTC for every timestamp; UUID primary keys from `gen_random_uuid()`.
- Mutable business tables carry `version` for optimistic concurrency (409 `VERSION_CONFLICT`).
- Master data is archived (`archived_at`), never deleted when referenced. Financial and audit
  records are append-only.
- Integrity rules live in the database as well as the API: unique indexes, foreign keys and
  check constraints.

## Rules Prisma cannot express

Each migration that needs them adds them as SQL in section 4 of its `migration.sql`:

- partial unique indexes (for example `departments_name_active_key` on `lower(name)` for active rows);
- check constraints (formats, positive amounts, consistent timestamps);
- the append-only trigger and privilege revocation on `audit_events`;
- the seeded-department protection (`departments_seeded_not_archived_chk` and the
  `departments_protect_seeded` trigger).

**When generating a migration with `pnpm db:migrate:create`, read the generated SQL before
applying it and delete any statement that drops these objects** (Prisma does not know about
them and may try to remove partial indexes). Never edit a migration that has been applied to
staging or production; add a new one.

## Workflow

```bash
# 1. change apps/api/prisma/schema.prisma
pnpm --filter @lcs/api db:migrate:create   # writes prisma/migrations/<timestamp>_<name>/migration.sql
# 2. review the SQL; add constraints Prisma cannot express
pnpm db:migrate                            # applies it to the development database
pnpm db:sync                               # if the permission catalogue changed
pnpm test:integration
```

Deployments run `prisma migrate deploy` and then `node dist/database/cli.js sync-reference-data`
(the `migrate` job in `infrastructure/compose/compose.stack.yaml`). The API's readiness check
stays `not_ready` until every migration shipped in the image has been applied.

Prefer backward-compatible _expand → migrate data → contract_ changes so the previous release
keeps working until the new one is confirmed healthy. When a migration cannot be reversed, the
rollback plan is restore + application rollback (see the backup runbook) and it is rehearsed
on staging first.

## Phase 2 tables

| Table                    | Purpose                                                                             |
| ------------------------ | ----------------------------------------------------------------------------------- |
| `departments`            | Admin, Operation, Finance (seeded; cannot be archived) and administrator-added ones |
| `permissions`            | Catalogue mirrored from `@lcs/contracts`                                            |
| `department_permissions` | Grants per department (client "User Role")                                          |
| `users`                  | Internal accounts (Argon2id hash, department, status)                               |
| `sessions`               | Server-side sessions (keyed token hash, idle/absolute expiry, revocation)           |
| `login_throttles`        | Failed-login counters per account and per IP                                        |
| `audit_events`           | Append-only audit trail                                                             |
