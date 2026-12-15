# Logistics Control System

Internal web application for the client's Djibouti–Ethiopia logistics operations: orders,
operations and documents, waybills, deposits and expenses, balances, reports and user
permissions. Quotation reference QTN LCS 2026 1128.

Delivered as a **modular monolith**: a Next.js web application and an Express API that
deploy as separate containers, one PostgreSQL database and private document storage.

| Path                     | Contents                                                               |
| ------------------------ | ---------------------------------------------------------------------- |
| `apps/api`               | Express REST API, domain modules, Prisma schema and migrations         |
| `apps/web`               | Next.js App Router web application                                     |
| `packages/contracts`     | Shared Zod schemas, error codes, permission catalogue, module ids      |
| `packages/configuration` | Shared TypeScript compiler settings                                    |
| `infrastructure`         | Dockerfiles, Compose stacks, Caddy, PostgreSQL roles, backup scripts   |
| `docs`                   | Architecture, decisions, environment, database and operations runbooks |
| `apps/e2e`               | Playwright browser journeys, accessibility and responsive checks       |
| `tests/performance`      | k6 load test                                                           |
| `scripts`                | Repository tooling (architecture boundary check, UAT workbook)         |

## Prerequisites

- Node.js 26.9.0 LTS (`.nvmrc`)
- pnpm 10.12.1, the version in `packageManager`: `npm install --global pnpm@10.12.1`
  (Node 25 and later no longer include Corepack)
- Docker Desktop (PostgreSQL for development)

## First-time setup

```bash
pnpm install                        # creates pnpm-lock.yaml on first run: commit it

cp .env.example .env                # Docker Compose passwords
cp apps/api/.env.example apps/api/.env
cp apps/api/.env.test.example apps/api/.env.test
cp apps/web/.env.example apps/web/.env.local
# Put the same database passwords in all three files and generate
# SESSION_SECRET and CSRF_SECRET (see apps/api/.env.example).

docker compose up -d                # PostgreSQL with databases lcs and lcs_test
pnpm db:migrate:deploy              # apply migrations (owner role)
pnpm db:sync                        # permissions, seeded departments and system expense types
pnpm db:bootstrap-admin             # first administrator "admin"; prints a one-time temporary
                                    # password (add --prompt to type your own instead)

pnpm dev                            # API on :4000, web on :3000 (open http://localhost:3000)
```

Master data (Phase 3), orders (Phase 4), operations (Phase 5), waybills (Phase 6), finance
(Phase 7) and reports (Phase 8) are behind feature flags: set
`ENABLED_MODULES=identity,master-data,orders,operations,waybills,finance,reports` in `apps/api/.env`
to see the Master data section, the Company, Exchange rates and Charge rates pages, Orders,
Operations, Waybills, Finance (ledger, deposits, expenses, reversals, invoices and payments),
Reports (order dashboard, transaction and expense reports, PDF exports) and the role dashboards
on the home page.

On Windows, run the commands in PowerShell or Git Bash; every `pnpm` script is cross-platform.

## Common commands

| Command                   | Purpose                                                        |
| ------------------------- | -------------------------------------------------------------- |
| `pnpm dev`                | Run contracts watcher, API and web app                         |
| `pnpm verify`             | Format check, lint, architecture check, type check, unit tests |
| `pnpm test`               | Unit tests in every workspace                                  |
| `pnpm test:integration`   | API integration tests against `lcs_test`                       |
| `pnpm e2e`                | Browser journeys and accessibility (Playwright, `apps/e2e`)    |
| `pnpm perf`               | k6 load test with the spec 11 targets (`tests/performance`)    |
| `pnpm restore-drill`      | Timed backup and restore drill against a database              |
| `pnpm uat:workbook`       | Rebuild the UAT Excel workbook from `docs/uat`                 |
| `pnpm build`              | Production builds                                              |
| `pnpm db:migrate`         | Create and apply a new migration in development                |
| `pnpm db:migrate:deploy`  | Apply pending migrations                                       |
| `pnpm db:sync`            | Synchronise reference data (run after every migration)         |
| `pnpm check:architecture` | Module boundaries and circular-import check                    |

API documentation (development): `http://localhost:4000/api/v1/openapi.json`.

## Documentation

- [Architecture](docs/architecture.md) and [decision records](docs/decisions)
- [Environment variables](docs/environment-variables.md)
- [Database and migrations](docs/database.md)
- [API conventions](docs/api.md)
- [Backup and restore runbook](docs/operations/backup-and-restore.md)
- [First administrator and account recovery](docs/operations/account-recovery.md)
- [Deployment runbook](docs/operations/deployment.md)
- [Phase 2 delivery notes](docs/phases/phase-2-technical-foundation.md)
- [Phase 3 delivery notes](docs/phases/phase-3-administration-master-data.md)
- [Phase 4 delivery notes](docs/phases/phase-4-order-management.md)
- [Phase 5 delivery notes](docs/phases/phase-5-operation-document-management.md)
- [Phase 6 delivery notes](docs/phases/phase-6-waybill-management.md)
- [Phase 7 delivery notes](docs/phases/phase-7-financial-workflows.md)
- [Phase 8 delivery notes](docs/phases/phase-8-reports-dashboards.md)
- [Phase 9 delivery notes](docs/phases/phase-9-integrated-testing-uat.md) and the [UAT pack](docs/uat)
