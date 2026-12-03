# Phase 2 – Technical foundation: delivery notes

Implementation plan exit condition: _application foundation runs reliably in staging._
Client demonstration (with the approved UI template): login page, protected application shell
and navigation structure.

## Delivered

| Implementation-plan item                          | Where                                                                        |
| ------------------------------------------------- | ---------------------------------------------------------------------------- |
| TypeScript Next.js frontend                       | `apps/web` (App Router skeleton, API client, session guard; no UI yet)       |
| TypeScript Express backend                        | `apps/api` (Express 5, module structure, composition root)                   |
| PostgreSQL database                               | `compose.yaml`, two-role model, `infrastructure/postgres`                    |
| Prisma migrations                                 | `apps/api/prisma` (foundation migration with constraints and trigger)        |
| Private document storage                          | `apps/api/src/platform/storage` (local + S3-compatible, PDF signature check) |
| Monorepo and shared validation contracts          | pnpm workspaces, `packages/contracts`, `packages/configuration`              |
| Development, staging and production configuration | Validated env config, `.env.example` files, `compose.stack.yaml`             |
| CI pipeline                                       | `.github/workflows/ci.yml`                                                   |
| Authentication shell                              | `/api/v1/auth/login`, `/me`, `/logout`, `/change-password`; bootstrap admin  |
| Audit logging                                     | `audit_events` (append-only at database level), `AuditService`               |
| Error handling                                    | Central error mapping, stable codes, safe messages                           |
| Health checks                                     | `/api/v1/health/live`, `/api/v1/health/ready`                                |
| Backup and recovery foundation                    | `infrastructure/scripts/backup.sh`, `restore.sh`, runbook                    |
| Feature flags to hide unfinished modules          | `ENABLED_MODULES`, `requireModule`, permission filtering                     |

## Specification coverage

IAM 01 (no public registration; bootstrap only), IAM 02, IAM 04, IAM 06, IAM 08 (server-side
enforcement), AUD 01 (Phase 2 events), AUD 03, sections 4.2–4.3, 7.1–7.2, 7.4 (validation),
9.2–9.4, 10 (transport, authentication, CSRF, CORS, headers, rate limits, logs, database
privileges), 13.1–13.6, 14.1, 14.3, 15, 16.1 (repository documents).

Delivered in Phase 3 on this foundation: user, department and permission administration
screens and endpoints (IAM 03, IAM 05, IAM 07), audit search (AUD 02), master data.

## Audit events recorded in Phase 2

`auth.login.succeeded`, `auth.login.failed` (reason kept only in the audit trail),
`auth.login.blocked`, `auth.logout`, `auth.password.changed`, `auth.password.change_failed`,
`system.reference-data.synchronized`, `user.bootstrap-admin.created`, `user.password.reset`.

## Verification performed

- Foundation migration applied to PostgreSQL 16 as a non-superuser owner; 18 negative cases
  (duplicate active names and codes, format checks, plaintext password hash, session expiry and
  revocation consistency, audit UPDATE/DELETE/TRUNCATE by app role and owner, DDL by app role,
  deleting a referenced department) rejected; positive cases accepted.
- Docker init script simulated for the main and test databases; identical privileges.
- Backup, encrypted backup, restore, refusal on non-empty target, `--replace`, checksum tamper
  detection and audit privilege re-hardening after restore.
- Contracts and every dependency-free API and web module type-checked in strict mode; their unit
  tests (52 cases) pass.
- Architecture check passes and detects injected boundary violations and cycles.

Still to run on a machine with package access: `pnpm install`, `pnpm verify`,
`pnpm test:integration`, `pnpm build` and the Docker image builds (see the README).

## Decisions taken in this phase

| Decision                                         | Record                          |
| ------------------------------------------------ | ------------------------------- |
| Modular monolith                                 | ADR 0001                        |
| Permissions granted to departments               | ADR 0002 (confirmed 2026-12-02) |
| Server-side sessions, hashed tokens, CSRF tokens | ADR 0003                        |
| Toolchain versions; GitHub Actions for CI        | ADR 0004                        |

## Additions after the UI template review (2026-12-02)

- Login page built from the approved template ("User Name" label), connected to `/auth/login`.
- Dashboard shell and dashboard page as display-only layout (preview data until Phase 8).
- Change-password page: users with a temporary password (including the first administrator)
  must set their own password before using the application.
- Account menu in the header (click the user name) with Sign out.
- Seeded departments protected from archiving, deletion and code changes (confirmed by the client).
- First-administrator command generates a one-time temporary password (or reads it from a hidden
  prompt); no password is read from files or environment variables.
- Break-glass `reset-password` server command for when nobody can sign in to reset a password.

## Points for Phase 3 confirmation

- Users are created by selecting an Employee (client document). The `users.employee_id` link is
  added with the Employee entity in Phase 3; the bootstrap administrator has no employee record.
- Expected number of users and concurrent users (load-test baseline is 50).
