# Deployment runbook

The hosting platform is still to be confirmed by the client (spec section 19.1). Until then the
reference deployment is a single Docker host running `infrastructure/compose/compose.stack.yaml`
(Caddy, web, API, PostgreSQL). The application contract is the same on a managed container
platform.

For a free, no-cost client demo (Neon + Render), see [free-demo-hosting.md](free-demo-hosting.md).

## Environments

| Environment | Purpose                                  | Data                           |
| ----------- | ---------------------------------------- | ------------------------------ |
| Development | Local work (`compose.yaml` + `pnpm dev`) | Synthetic only                 |
| CI          | Automated checks (GitHub Actions)        | Temporary database per run     |
| Staging     | Client demonstrations, UAT, rehearsals   | Approved realistic test data   |
| Production  | Business use                             | Private; backed up; restricted |

## Release steps

1. CI green on the release commit (quality, tests, security scan, image build and scan).
2. Take or confirm a fresh backup (`backup.sh`) before any migration.
   - Releasing migration `20261219120000_money_in_cents` (ADR 0013) for the first time: run
     `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f infrastructure/scripts/cent-rounding-preview.sql`
     against the database first. It changes nothing and lists every customer and employee whose
     balance as shown will move when amounts are rounded to cents; check the list before deploying.
3. Set `APP_RELEASE` in `stack.env` to the release tag.
4. `docker compose -f compose.stack.yaml --env-file stack.env build`
5. `docker compose -f compose.stack.yaml --env-file stack.env up -d`
   - `migrate` applies migrations and synchronises reference data, then exits;
   - `api` starts only after `migrate` succeeded; `web` after the API is healthy.
6. Smoke test:
   ```bash
   curl -fsS https://$SITE_DOMAIN/api/v1/health/live
   curl -fsS https://$SITE_DOMAIN/api/v1/health/ready   # all checks "ok"
   ```
   then sign in, open `/auth/me`, sign out.
7. Record the release version, time and result.

First installation only: after step 5, create the first administrator with a one-off API
container (it uses the API service's database settings). The command prints a one-time temporary
password; hand it over privately. It must be replaced at the first sign-in:

```bash
docker compose -f compose.stack.yaml --env-file stack.env run --rm \
  api node dist/database/cli.js bootstrap-admin --username admin
```

Account recovery when nobody can sign in: see [account recovery](account-recovery.md).

## Rollback

- Application only: set `APP_RELEASE` back to the previous tag and `up -d`.
- With an irreversible migration: restore the pre-release backup (backup runbook), then deploy
  the previous release.

## Health and alerts

- Liveness `/api/v1/health/live` (container health check; restarts a hung process).
- Readiness `/api/v1/health/ready` (database, migrations, storage) for load balancers and uptime monitoring.
- Alerts to client-approved contacts: downtime, elevated 5xx rate, sustained latency, database
  pool exhaustion, failed backups. The monitoring provider is chosen with the hosting decision.
