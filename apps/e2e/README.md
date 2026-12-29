# Browser tests (Playwright + axe)

Phase 9 browser journeys, WCAG 2.2 AA checks and responsive checks (spec 11 and 12.1, ADR 0011).

## Run

```bash
pnpm --filter @lcs/e2e install-browsers     # once: Chromium, Firefox, WebKit (~400 MB)
pnpm e2e                                    # every project
pnpm e2e -- --project=chromium              # one browser
pnpm --filter @lcs/e2e e2e:report           # open the HTML report (traces, screenshots)
```

Prerequisites: PostgreSQL with the `lcs_test` database and `apps/api/.env.test` (as for
`pnpm test:integration`). Do not run the integration tests at the same time: both reset `lcs_test`.

Playwright starts its own stack, so a running `pnpm dev` (ports 3000 / 4000) is not touched:

| Process                                          | Port                  | Notes                                                               |
| ------------------------------------------------ | --------------------- | ------------------------------------------------------------------- |
| API (`tsx src/server.ts`, `NODE_ENV=production`) | `E2E_API_PORT` = 4100 | `_test` database, every module on, documents in `apps/e2e/.storage` |
| Web (`next build` + `next start`)                | `E2E_WEB_PORT` = 3100 | Production build; `/api/*` forwarded to the API                     |

`global-setup.ts` resets the database (as the integration tests do), creates three accounts with
fresh random passwords (`apps/api/test/e2e/seed.ts`, written to the git-ignored
`apps/e2e/.auth/seed.json`) and creates sample records through the public API.

## Projects

| Project                         | Browser                                                    | Runs                                                                                     |
| ------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `chromium`, `firefox`, `webkit` | Desktop Chrome, Firefox, Safari engines                    | every test                                                                               |
| `edge`                          | Installed Microsoft Edge (`channel: msedge`), when present | every test                                                                               |
| `mobile`                        | Chromium at 360 × 780, touch                               | tests tagged `@mobile`: sign-in, every primary route's axe check, no horizontal overflow |

## Against staging (smoke)

```bash
E2E_BASE_URL=https://staging.example E2E_SEED_FILE=/secure/staging-accounts.json pnpm e2e -- --project=chromium
```

The accounts file lives outside the repository and is only read:

```json
{
  "accounts": {
    "admin": { "username": "...", "password": "...", "displayName": "..." },
    "operations": { "username": "...", "password": "...", "displayName": "..." },
    "finance": { "username": "...", "password": "...", "displayName": "..." }
  }
}
```

Give the three accounts the permissions listed in `apps/api/test/e2e/seed.ts`, and sign in once with
each to replace the temporary password.

The run can be repeated on the same staging database. Nothing is reset:

- the reference records are found by their names and reused, and created only when missing: the
  customers "E2E Sample Imports PLC" and "E2E Sample Without Telephone PLC", the agent "E2E Sample Shipping Agency", the
  employee "E2E Sample Clerk" and the expense type "E2E Port Clearance";
- ETB and DJF rates are added only when a currency has none, so staging keeps its own rates. The
  tests compute their expected amounts from the rates and order charge rates in force;
- each run adds its own uniquely numbered orders, operations, waybill and deposit under the sample
  customers.

Use a staging database that may receive test data, never production.
