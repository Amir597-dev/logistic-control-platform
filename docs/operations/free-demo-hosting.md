# Free demo hosting (Neon + Render)

A no-cost deployment so the client can try the current system. It is a **demo**, not production:
free services sleep when idle, and there are no backups beyond what Neon keeps.

| Part          | Host                                  | Free-tier limits that matter                                 |
| ------------- | ------------------------------------- | ------------------------------------------------------------ |
| PostgreSQL    | [Neon](https://neon.tech)             | 0.5 GB storage; compute sleeps after ~5 min idle (wakes ~1s) |
| Documents     | Neon Object Storage (same project)    | 5 GB per project; 5 GB egress / month shared with Postgres   |
| API (Express) | [Render](https://render.com) free web | Sleeps after 15 min idle; first request then takes ~1 min    |
| Web (Next.js) | Render free web service               | Same as above; 750 free instance-hours per month in total    |

```
Browser ──► lcs-web.onrender.com ──(/api/* forwarded)──► lcs-api.onrender.com ──► Neon PostgreSQL
                                                                              └─► Neon Object Storage
```

The browser only talks to the web URL; the web server forwards `/api/*` to the API (enabled by the
build-time variable `API_PROXY_URL`). This keeps the session cookie same-origin, exactly like the
Caddy setup in [deployment.md](deployment.md).

Free-tier terms change; check each provider's pricing page when you sign up.

---

## Step 0 — Prepare

1. Push the repository (including the `API_PROXY_URL` change in `apps/web/next.config.ts` and
   `infrastructure/docker/web.Dockerfile`) to GitHub. Render deploys from GitHub.
2. Generate **four** random values on your PC and keep them in a password manager, not in a file
   in the repository. Run this four times:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```

   | Name              | Used for                                     |
   | ----------------- | -------------------------------------------- |
   | `APP_DB_PASSWORD` | password of the `lcs_app` database role      |
   | `SESSION_SECRET`  | API session signing                          |
   | `CSRF_SECRET`     | API CSRF tokens (must differ from the above) |
   | (spare)           | keep for later                               |

3. Choose **one region** for everything, close to the client: e.g. **Frankfurt** (Neon
   `AWS Europe Central 1` / Render `Frankfurt`) or **Singapore**. Same region = faster.

   > **Measured on staging (2026-12-17):** with the API in Virginia and the database in Frankfurt,
   > reads took 2.9 s and writes 5.5 s at the 95th percentile, because every request makes many
   > database round trips in sequence and each one crossed the Atlantic. With the API moved to
   > Frankfurt: 1.0 s and 1.6 s, measured from Ethiopia on free plans
   > ([evidence](../uat/evidence/staging-load-test-2026-12-17.md)). Render cannot move a service to
   > another region: create new services in the right region and delete the old ones. Keep the
   > S3-compatible document storage in the same region too.

---

## Step 1 — Neon (PostgreSQL)

1. Sign up at <https://neon.tech> (GitHub sign-in is fine). Choose the **Free** plan.
2. **Create project**: name `lcs-demo`, Postgres version **17**, region as chosen in step 0.
   Neon creates a database `neondb` and an owner role `neondb_owner`.
3. Open **SQL Editor** (database `neondb`) and run the following, replacing
   `<APP_DB_PASSWORD>` with the value from step 0. This creates the least-privilege runtime role
   (same as `infrastructure/postgres/sql/*.sql`). Create it with SQL, not in the Neon "Roles"
   page: roles created there get administrator rights.

   ```sql
   CREATE ROLE lcs_app LOGIN PASSWORD '<APP_DB_PASSWORD>'
       NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
   ALTER ROLE lcs_app SET statement_timeout = '30s';
   ALTER ROLE lcs_app SET idle_in_transaction_session_timeout = '60s';
   ALTER ROLE lcs_app SET timezone = 'UTC';

   GRANT CONNECT ON DATABASE neondb TO lcs_app;
   GRANT USAGE ON SCHEMA public TO lcs_app;
   ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
       GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO lcs_app;
   ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
       GRANT USAGE, SELECT ON SEQUENCES TO lcs_app;
   ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
       GRANT EXECUTE ON FUNCTIONS TO lcs_app;
   ```

4. Click **Connect** on the project dashboard and copy two connection strings:

   - **Migration URL** — role `neondb_owner`, **Connection pooling OFF** (direct host, no
     `-pooler` in it):
     `postgresql://neondb_owner:<owner-pw>@ep-xxxx.eu-central-1.aws.neon.tech/neondb?sslmode=require`
   - **App URL** — copy the string with **Connection pooling ON** (host contains `-pooler`), then
     replace the user and password with `lcs_app` and `<APP_DB_PASSWORD>`:
     `postgresql://lcs_app:<APP_DB_PASSWORD>@ep-xxxx-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require`

   Keep both private.

---

## Step 1b — Neon Object Storage (operation documents)

Operation documents (PDF invoices etc., Phase 5) must not be stored on Render's disk, which is
wiped on every redeploy and restart. The API writes them to an S3-compatible bucket; Neon Object
Storage in the same project works.

1. In the Neon project, on the **main** branch (storage is per branch: the API must use the
   branch its database runs on), open **Object storage** and create the bucket with access level
   **private** (the default). Here: `file-storage`. Never choose `public_read`: documents are
   downloaded only through the API, after a permission check, and the level cannot be changed
   later.
2. Create a credential for the API: **Settings → Credentials → Create credential**, scopes
   **`storage:read` and `storage:write`**, name e.g. `lcs-api`. Or with the CLI:
   `neon credentials create --scope storage:read --scope storage:write --name lcs-api`.
   The secret is shown **once**: keep it in the password manager.
   - `token_id` → `S3_ACCESS_KEY_ID`
   - `s3_secret_access_key` → `S3_SECRET_ACCESS_KEY`
3. Note the branch's S3 endpoint and region: **Connect → Storage → Parameters only**. The
   endpoint looks like `https://br-xxxx-xxxx.storage.c-2.eu-central-1.aws.neon.tech`; the region
   is the short form, e.g. `eu-central-1`. Use the endpoint **without** the bucket name.
4. Add these to the **API** service on Render (step 3):

   | Key                         | Value                                 | Why                                      |
   | --------------------------- | ------------------------------------- | ---------------------------------------- |
   | `STORAGE_PROVIDER`          | `s3`                                  |                                          |
   | `S3_BUCKET`                 | `file-storage`                        | The bucket from 1b.1                     |
   | `S3_REGION`                 | `<region, e.g. eu-central-1>`         | From 1b.3                                |
   | `S3_ENDPOINT`               | `https://br-….storage….aws.neon.tech` | From 1b.3, no trailing slash, no bucket  |
   | `S3_FORCE_PATH_STYLE`       | `true`                                | Neon supports path-style addressing only |
   | `S3_SERVER_SIDE_ENCRYPTION` | `false`                               | Neon does not implement the SSE header   |
   | `S3_ACCESS_KEY_ID`          | `<token_id>`                          | From 1b.2                                |
   | `S3_SECRET_ACCESS_KEY`      | `<s3_secret_access_key>`              | From 1b.2                                |
   | `STORAGE_MAX_UPLOAD_MB`     | `10`                                  | Optional; per-file limit shown in the UI |

   Remove `STORAGE_LOCAL_ROOT` if it was set earlier.

5. After the API redeploys, `https://lcs-api.onrender.com/api/v1/health/ready` must report the
   storage check `"ok"` (it asks the bucket with HeadBucket). Then post one operation with a
   small PDF and download it again from the operation page: that proves upload, storage and
   download end to end.

Notes:

- The 5 GB free storage and the 5 GB monthly egress are per project and shared with Postgres;
  every document download counts as egress. Plenty for a demo with 10 MB PDFs.
- If you ever create a Neon **child branch** for testing, it gets its own copy-on-write view of
  the bucket and its own endpoint; the demo API keeps using the main branch.
- Rotating the credential: `neon credentials rotate <token_id>`, then update
  `S3_SECRET_ACCESS_KEY` on Render.

---

## Step 2 — Create the schema and the first administrator (from your PC)

Run in **PowerShell** from the repository root. Variables set in the shell take priority over
`apps/api/.env`, so your local settings are not used.

```powershell
pnpm install
pnpm prepare:types
$env:DATABASE_MIGRATION_URL = "<Migration URL from step 1.4>"
$env:DATABASE_URL = "<Migration URL from step 1.4>"
pnpm db:migrate:deploy
pnpm db:sync
pnpm db:bootstrap-admin
```

- `db:migrate:deploy` creates all tables as `neondb_owner`; `lcs_app` gets access automatically
  through the default privileges from step 1.3.
- `db:bootstrap-admin` prints a **one-time temporary password** for user `admin`. Save it; you
  change it at the first sign-in.

Close the PowerShell window afterwards so the owner URL does not stay in the session.

---

## Step 3 — Render: the API

1. Sign up at <https://render.com> with GitHub and allow access to this repository.
2. **New → Web Service** → select the repository.
3. Settings:

   | Field                          | Value                                                                     |
   | ------------------------------ | ------------------------------------------------------------------------- |
   | Name                           | `lcs-api` (URL becomes `lcs-api.onrender.com`, or with a suffix if taken) |
   | Language / Runtime             | **Docker**                                                                |
   | Branch                         | `main`                                                                    |
   | Region                         | as in step 0                                                              |
   | Root Directory                 | _(empty)_                                                                 |
   | Dockerfile Path                | `infrastructure/docker/api.Dockerfile`                                    |
   | Docker Build Context Directory | `.`                                                                       |
   | Instance Type                  | **Free**                                                                  |
   | Health Check Path (Advanced)   | `/api/v1/health/live`                                                     |

4. **Environment Variables** (replace `<...>`; `WEB_ORIGINS` is the web URL you will create in
   step 4 — use the name you plan to give it and correct it later if Render adds a suffix):

   | Key                 | Value                                        |
   | ------------------- | -------------------------------------------- |
   | `NODE_ENV`          | `production`                                 |
   | `APP_ENV`           | `staging`                                    |
   | `APP_RELEASE`       | `demo`                                       |
   | `LOG_LEVEL`         | `info`                                       |
   | `HOST`              | `0.0.0.0`                                    |
   | `PORT`              | `4000`                                       |
   | `WEB_ORIGINS`       | `https://lcs-web.onrender.com`               |
   | `DATABASE_URL`      | `<App URL from step 1.4>`                    |
   | `DATABASE_POOL_MAX` | `5`                                          |
   | `SESSION_SECRET`    | `<SESSION_SECRET>`                           |
   | `CSRF_SECRET`       | `<CSRF_SECRET>`                              |
   | `COOKIE_SECURE`     | `true`                                       |
   | `ENABLED_MODULES`   | `identity,master-data,orders,operations`     |
   | `API_DOCS_ENABLED`  | `true` (optional: OpenAPI docs for the demo) |

   Plus the document storage variables from [step 1b](#step-1b--neon-object-storage-operation-documents).

5. **Create Web Service** and wait for the build (first build ~5–10 min). Check:
   `https://lcs-api.onrender.com/api/v1/health/ready` → every check `"ok"`.

---

## Step 4 — Render: the web app

1. **New → Web Service** → same repository.
2. Settings: Name `lcs-web`, **Docker**, branch `main`, same region, Root Directory empty,
   Dockerfile Path `infrastructure/docker/web.Dockerfile`, Build Context `.`, Instance Type
   **Free**, Health Check Path `/login`.
3. **Environment Variables** (use the real API URL from step 3):

   | Key                | Value                          | Why                                 |
   | ------------------ | ------------------------------ | ----------------------------------- |
   | `API_PROXY_URL`    | `https://lcs-api.onrender.com` | Build time: browser `/api/*` → API  |
   | `API_INTERNAL_URL` | `https://lcs-api.onrender.com` | Run time: server-side session check |
   | `PORT`             | `3000`                         |                                     |

   Render passes environment variables to the Docker build as build arguments, which is how
   `API_PROXY_URL` reaches `next build`.

4. **Create Web Service** and wait for the build.
5. If the web URL is not exactly the `WEB_ORIGINS` you set in step 3, change `WEB_ORIGINS` on
   the API service to the real URL (no trailing slash) and save; the API redeploys.

---

## Step 5 — Try it

1. Open `https://lcs-web.onrender.com` (allow ~1 minute if both services were asleep).
2. Sign in as `admin` with the temporary password from step 2, then set a new password.
3. Create accounts for the client testers in the application, and give them the web URL.

Before a demo, open the site a few minutes early to wake both services.

---

## Updating the demo

- Every push to `main` rebuilds and redeploys both Render services automatically (Render
  setting **Auto-Deploy**).
- If the push contains a **new Prisma migration**, run step 2's `db:migrate:deploy` and `db:sync`
  against Neon **before** pushing (skip `db:bootstrap-admin`).
- Forgotten admin password: `pnpm db:reset-password --username admin --reason "..."` with the
  same environment variables as step 2 (see [account-recovery.md](account-recovery.md)).

## Known limits of this setup

- **Sleeping services.** The 750 free hours a month are shared by both services, so do not keep
  both awake 24/7 with an uptime pinger.
- **Documents** live in Neon Object Storage (step 1b). Do not set `STORAGE_PROVIDER=local` on
  Render: its disk is ephemeral, so uploaded PDFs would disappear on the next redeploy while the
  database still lists them. Another S3-compatible bucket (e.g. Cloudflare R2: `S3_REGION=auto`)
  works the same way with `S3_SERVER_SIDE_ENCRYPTION` left at `true` if it supports SSE.
- **Client IPs.** The API sits behind two proxies (Render, then the web server). Login IP
  throttling may see Render's proxy address instead of the real client, so several testers
  signing in wrongly at once can briefly be throttled together. Acceptable for a demo.
- **Why not Vercel or Netlify for the web app:** the project requires Node 26 and builds the
  workspace packages from the monorepo; the Docker image on Render already does both.
