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
