# Environment variables

The API validates every variable at start-up (`apps/api/src/config/env.ts`) and refuses to start
when one is missing or malformed; error messages name the variable but never print its value.
Secrets are injected by the deployment environment and are never committed, baked into images
or logged.

## API (`apps/api`)

### Application

| Variable                        | Default                            | Secret | Notes                                                                                                                                                                                        |
| ------------------------------- | ---------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                      | `development`                      | no     | Must be `production` when `APP_ENV` is staging or production                                                                                                                                 |
| `APP_ENV`                       | `development`                      | no     | `development`, `test`, `staging`, `production`                                                                                                                                               |
| `APP_RELEASE`                   | `dev`                              | no     | Release identifier on logs and health responses                                                                                                                                              |
| `LOG_LEVEL`                     | `info`                             | no     | `fatal` … `trace`, `silent`                                                                                                                                                                  |
| `HOST`, `PORT`                  | `0.0.0.0`, `4000`                  | no     |                                                                                                                                                                                              |
| `WEB_ORIGINS`                   | required                           | no     | Comma-separated browser origins allowed to make state changes                                                                                                                                |
| `CORS_ORIGINS`                  | empty                              | no     | Only for deployments that cannot use one origin                                                                                                                                              |
| `TRUST_PROXY`                   | `loopback, linklocal, uniquelocal` | no     | Hop count or trusted subnets; `true` is rejected                                                                                                                                             |
| `REQUEST_BODY_LIMIT_KB`         | `1024`                             | no     | JSON body limit                                                                                                                                                                              |
| `ENABLED_MODULES`               | empty (`identity` is always on)    | no     | Comma-separated module ids visible to users: `master-data` (Phase 3), `orders` (4), `operations` (5), `waybills` (6), `finance` (7), `reports` (8: reports, role dashboards, report exports) |
| `API_DOCS_ENABLED`              | `false`                            | no     | Serves `/api/v1/openapi.json`; refused in production; requires sign-in in staging                                                                                                            |
| `SHUTDOWN_TIMEOUT_SECONDS`      | `15`                               | no     |                                                                                                                                                                                              |
| `HOUSEKEEPING_INTERVAL_MINUTES` | `60`                               | no     | Purges ended sessions (after 30 days) and stale login counters                                                                                                                               |

### Database

| Variable                        | Secret | Notes                                                                        |
| ------------------------------- | ------ | ---------------------------------------------------------------------------- |
| `DATABASE_URL`                  | yes    | Runtime role `lcs_app`, plain URL `postgresql://user:password@host:5432/lcs` |
| `DATABASE_POOL_MAX`             | no     | Connections per API process; default `10`                                    |
| `DATABASE_POOL_TIMEOUT_SECONDS` | no     | Wait for a free connection before failing; default `10`                      |
| `DATABASE_MIGRATION_URL`        | yes    | Owner role `lcs_owner`; used only by `db:migrate*` scripts and test setup    |

Statement timeout (30 s), idle-in-transaction timeout (60 s) and UTC time zone are set on the
`lcs_app` role (`infrastructure/postgres/sql/create-app-role.sql`).

### Sessions and security

| Variable                                                            | Default             | Secret | Notes                                                                         |
| ------------------------------------------------------------------- | ------------------- | ------ | ----------------------------------------------------------------------------- |
| `SESSION_SECRET`                                                    | —                   | yes    | ≥ 32 chars; keys the session-token hash; rotating it signs everyone out       |
| `CSRF_SECRET`                                                       | —                   | yes    | ≥ 32 chars, different from `SESSION_SECRET`                                   |
| `SESSION_IDLE_TIMEOUT_MINUTES`                                      | `480`               | no     | Must not exceed the absolute limit                                            |
| `SESSION_ABSOLUTE_TIMEOUT_MINUTES`                                  | `1440`              | no     |                                                                               |
| `COOKIE_SECURE`                                                     | `true`              | no     | `false` only for local HTTP development                                       |
| `LOGIN_ACCOUNT_FAILURE_THRESHOLD`                                   | `5`                 | no     | Failures per username before lockout                                          |
| `LOGIN_IP_FAILURE_THRESHOLD`                                        | `20`                | no     | Failures per client IP before lockout                                         |
| `LOGIN_LOCKOUT_BASE_SECONDS`                                        | `30`                | no     | First lockout; doubles per further failure                                    |
| `LOGIN_LOCKOUT_MAX_SECONDS`                                         | `900`               | no     | Lockout cap                                                                   |
| `LOGIN_FAILURE_WINDOW_MINUTES`                                      | `30`                | no     | Counters reset after this quiet period                                        |
| `RATE_LIMIT_WINDOW_SECONDS` / `RATE_LIMIT_MAX_REQUESTS`             | `300` / `600`       | no     | Per-IP API limit (per instance)                                               |
| `LOGIN_RATE_LIMIT_WINDOW_SECONDS` / `LOGIN_RATE_LIMIT_MAX_REQUESTS` | `900` / `30`        | no     | Per-IP login request limit                                                    |
| `UPLOAD_RATE_LIMIT_MAX_REQUESTS`                                    | `60`                | no     | Per-IP document uploads within `RATE_LIMIT_WINDOW_SECONDS` (Phase 5)          |
| `REPORT_RATE_LIMIT_MAX_REQUESTS`                                    | `60`                | no     | Per-IP report prints and exports within `RATE_LIMIT_WINDOW_SECONDS` (Phase 8) |
| `ARGON2_MEMORY_KIB` / `ARGON2_TIME_COST` / `ARGON2_PARALLELISM`     | `19456` / `2` / `1` | no     | Minimums enforced; raise for the production host                              |

### Document storage

| Variable                                   | Default     | Secret | Notes                                                |
| ------------------------------------------ | ----------- | ------ | ---------------------------------------------------- |
| `STORAGE_PROVIDER`                         | `local`     | no     | `local` or `s3`                                      |
| `STORAGE_LOCAL_ROOT`                       | `./storage` | no     | Must be on persistent, backed-up storage             |
| `STORAGE_MAX_UPLOAD_MB`                    | `10`        | no     | Per-file limit (spec section 7.6)                    |
| `S3_BUCKET`, `S3_REGION`                   | —           | no     | Required for `s3`; bucket must block public access   |
| `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`       | —           | no     | For MinIO, R2 and other S3-compatible stores         |
| `S3_SERVER_SIDE_ENCRYPTION`                | `true`      | no     | `false` for stores without SSE headers (Neon)        |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | —           | yes    | Optional; otherwise the default AWS credential chain |

### Passwords

No password is ever configured through environment variables or files. The bootstrap and
break-glass commands generate a one-time temporary password or read it from a hidden prompt
(see [account recovery](operations/account-recovery.md)).

## Web (`apps/web`)

| Variable           | Default                 | Notes                                                                                                                                                         |
| ------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_INTERNAL_URL` | `http://127.0.0.1:4000` | Server-side only; the browser never sees it                                                                                                                   |
| `API_PROXY_URL`    | _(unset)_               | **Build time.** When set, the production web server forwards `/api/*` to this URL. Only for hosts with no reverse proxy (free demo); leave unset behind Caddy |

No `NEXT_PUBLIC_*` variables are used: nothing secret or environment-specific reaches the browser bundle.

## Docker Compose

Root `.env` (development) and `infrastructure/compose/stack.env` (staging): see the
`.example` files next to them.

## Test and operations tools (Phase 9)

These variables configure the testing tools, **not the application**: set them in the terminal (or
as GitHub Actions secrets) for one run. Do not add them to `apps/api/.env`, `apps/web/.env.local` or
a deployed environment. Locally every tool works without them: the browser tests and the restore
drill read `apps/api/.env.test`, and the load test reads the accounts seeded by `pnpm e2e`.

### Browser tests (`pnpm e2e`, `apps/e2e`)

| Variable                       | Default        | Secret | Notes                                                                                                                                                                                                           |
| ------------------------------ | -------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E2E_BASE_URL`                 | _(unset)_      | no     | Runs against a site that is already running (staging smoke) instead of starting the local stack. Nothing is reset; sample records marked "E2E Sample" are reused, and each run adds its own orders and deposits |
| `E2E_SEED_FILE`                | _(unset)_      | yes    | Required with `E2E_BASE_URL`: path to a JSON file **outside the repository** with the admin, operations and finance accounts (shape in `apps/e2e/README.md`). Only read, never rewritten                        |
| `E2E_API_PORT`, `E2E_WEB_PORT` | `4100`, `3100` | no     | Ports of the local stack Playwright starts                                                                                                                                                                      |

### Load test (`pnpm perf`, `tests/performance`)

| Variable                                        | Default                        | Secret | Notes                                                                                                                 |
| ----------------------------------------------- | ------------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------- |
| `K6_API_URL`                                    | `http://127.0.0.1:4100/api/v1` | no     | API under test                                                                                                        |
| `K6_ORIGIN`                                     | `http://localhost:3100`        | no     | Must be one of the API's `WEB_ORIGINS`                                                                                |
| `K6_USERNAME`, `K6_PASSWORD`                    | from `apps/e2e/.auth`          | yes    | Account the virtual users sign in with; required against staging                                                      |
| `K6_BIN`                                        | `k6`                           | no     | Path to the k6 executable when it is not on `PATH`                                                                    |
| `LOAD_VUS`, `LOAD_DURATION`, `LOAD_SEED_ORDERS` | `50`, `3m`, `200`              | no     | Users, time at full load, orders created first. (`K6_VUS` / `K6_DURATION` are k6's own and would replace the ramp-up) |
| `K6_DEBUG`                                      | _(unset)_                      | no     | `1` prints the first failed requests of each virtual user                                                             |
| `LOAD_SETUP_TIMEOUT`                            | `15m`                          | no     | Time allowed for `setup()` (sign-in, sample customer and seed orders) before the users start                          |

During a staging load test, temporarily raise the API's `RATE_LIMIT_MAX_REQUESTS` and
`LOGIN_RATE_LIMIT_MAX_REQUESTS` (every request comes from one IP), restart the API, and restore the
values afterwards.

### Restore drill (`pnpm restore-drill`)

| Variable                   | Default                                          | Secret | Notes                                                                                 |
| -------------------------- | ------------------------------------------------ | ------ | ------------------------------------------------------------------------------------- |
| `RESTORE_DRILL_SOURCE_URL` | `DATABASE_MIGRATION_URL` of `apps/api/.env.test` | yes    | Owner-role URL of the database to drill; the role must be allowed to create databases |
| `PGPASSWORD`               | _(unset)_                                        | yes    | Password when it is not in the URL                                                    |
| `PG_BIN`                   | _(on `PATH`)_                                    | no     | Folder of `pg_dump`, `pg_restore` and `psql`                                          |
