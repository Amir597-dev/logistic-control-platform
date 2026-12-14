# Architecture overview

## Components and trust boundaries

```
Browser ──HTTPS──▶ Caddy (TLS, same-origin routing, size limits)
                    ├── /api/*  ──▶ API  (Express)  ──▶ PostgreSQL   (private network only)
                    │                               └─▶ Document storage (private)
                    └── /*      ──▶ Web  (Next.js) ──▶ API (server-side session check)
```

| Component  | Responsibility                                              | Trust rule                                               |
| ---------- | ----------------------------------------------------------- | -------------------------------------------------------- |
| Web        | Pages, forms, client-side interaction                       | Holds no business rules; never authoritative             |
| API        | Authentication, authorisation, validation, workflows, audit | The only component that writes business data             |
| PostgreSQL | Transactional records, sessions, audit trail, constraints   | No public port; runtime role cannot change the schema    |
| Storage    | Operation documents, attachments, generated reports         | Private; downloads only through authorised API endpoints |
| Caddy      | TLS termination, routing, compression, request limits, HSTS | Sole public entry point                                  |

The browser talks to one origin. `/api/*` reaches the API, everything else the web app. In
development the Next.js server forwards `/api/*` to the API, so cookies and CSRF behave the
same as in production.

## API request pipeline (`apps/api/src/app.ts`)

1. Correlation id (`X-Request-Id`), structured request log.
2. Security headers (Helmet; API CSP `default-src 'none'`), optional CORS allow list, `Cache-Control: no-store`.
3. Health probes (`/api/v1/health/live`, `/ready`) before limits and sessions.
4. JSON body limit and parsing; cookie parsing.
5. Origin check for state-changing requests; per-IP rate limit.
6. Session resolution (`req.auth`), then CSRF-token check for authenticated state changes.
7. Module routers. Each route declares `requireAuth()` or `requirePermission(...)` and validates
   input with Zod schemas from `@lcs/contracts` through `handle(...)`.
8. Not-found and central error handling: stable error codes, no stack traces to the browser.

## Module boundaries (`apps/api/src/modules`)

| Module      | Owns                                                                                           | Phase |
| ----------- | ---------------------------------------------------------------------------------------------- | ----- |
| identity    | Users, sessions, password hashing, login throttle, departments and their permissions           | 2–3   |
| audit       | Append-only audit events and audit search; depends on no business module                       | 2–3   |
| health      | Liveness and readiness                                                                         | 2     |
| master-data | Company profile and bank accounts, customers, employees, agents, expense types, exchange rates | 3     |
| orders      | Orders, containers, automatic order charges, status history and the state machine              | 4     |
| operations  | Operations, File Number allocation, versions and corrections, operation documents              | 5     |
| waybills    | Waybills, number allocation, allocation lines, revisions, recorded PDF copies, reversals       | 6     |
| finance     | Ledger, balances, deposits, expenses, reversals, ledger documents, invoices and payments       | 7     |
| reporting   | Report read models, PDF export jobs and their worker, report PDFs, role dashboards             | 8     |

`master-data` depends on `identity` (department checks, keeping a user's department in step with
its employee). `identity` needs employee data for the New User form but must not import
`master-data`, so it declares an `EmployeeDirectory` port that `master-data` implements
(`PrismaEmployeeDirectory`), wired in `container.ts`. Customer and employee balances come through
a `BalanceReader` port that `finance` implements (`PrismaBalanceReader`, summed from the ledger).
`orders` depends on `master-data` (charge rates, shared helpers). Master data must refuse to
archive a customer or agent with open orders without reading the orders tables, so it declares an
`OpenOrderReader` port that `orders` implements (`PrismaOpenOrderReader`), wired in `container.ts`.
`operations` depends on `orders` (`OrderProgress` locks the order and applies the status effect of a
posted operation in the same transaction) and on `master-data` (`CustomerInitials` locks a
customer's initials when its first File Number is issued; `ExchangeRateService.rateOn` gives the
DJF rate). Neither depends on `operations`. Documents are written to the private store through
`OperationDocumentStore` before the database transaction and removed again if it fails; downloads
stream through the API after a permission check.
`waybills` depends on `orders` (`OrderProgress.lock` and `applyShipmentStatus` move the order to
the status its committed waybills call for in the waybill's transaction). Orders must show shipped
totals and lock shipped containers without importing waybills, so they declare a `ShipmentReader`
port that `waybills` implements (`PrismaShipmentReader`), wired in `container.ts`. Waybill PDFs are
rendered on request from the stored revision with `pdfkit` (Code 128 barcode in
`modules/waybills/code128.ts`); nothing is written to the document store. Duplicate-sensitive requests use the
`IdempotencyStore` in `src/platform`, and multipart bodies are read by `src/http/multipart.ts`
(busboy, size-limited, in memory).
`finance` depends on `master-data` (exchange rates). Order charges and operations must post to
the ledger in their own transaction without importing finance, so `orders` declares an
`OrderChargeLedger` port and `operations` an `OperationLedger` port; `finance` implements both
(`LedgerPostingService`), wired in `container.ts`. Every ledger row is written by `LedgerWriter`
(number allocation and audit event in the caller's transaction). Ledger attachments go to the
private store under `finance-documents/` through `LedgerAttachmentStore` (stored before the
transaction, removed if it fails). Invoice PDFs are rendered on request with `pdfkit`.
`reporting` (Phase 8) reads the committed records of every earlier module directly (read models)
and imports only their public interfaces: `finance` (`totalBalance`, `entryTypeLabel`), `identity`
(`effectivePermissions`, `LoginThrottleService.lockedAccounts` for the admin dashboard), `health`
(readiness for the system services) and `master-data` (current exchange rates). No module depends
on `reporting`. Export jobs live in `report_exports`; `ReportWorker` runs inside each API process
while the module is on (started in `server.ts`), claims due jobs with `FOR UPDATE SKIP LOCKED` and a
renewed lease, reads one REPEATABLE READ snapshot, renders the PDF with the controlled template
(`report-pdf.ts`) and stores it privately under `report-exports/`; downloads stream through the API
after a permission check. Requesting an export wakes the worker in the same process.

Rules, enforced by `pnpm check:architecture` in CI:

- other modules are imported only through their `index.ts`;
- the audit module depends on no business module;
- route files do not access the database (controllers → services → Prisma);
- no circular imports; the web app never imports API code.

Services receive dependencies through constructors, assembled in `src/container.ts`, so tests
replace the clock, database client or storage provider.

## Authentication and authorisation

- Username + password, Argon2id hashes (OWASP-minimum parameters, configurable, upgraded on login).
- Server-side sessions in PostgreSQL. The cookie holds a 256-bit random token; the database
  stores only `HMAC(SESSION_SECRET, token)`. Idle limit 8 h, absolute limit 24 h (configurable).
- Cookie: `HttpOnly`, `Secure` (staging/production), `SameSite=Lax`, `Path=/`, `__Host-` prefix.
- CSRF: synchroniser token `HMAC(CSRF_SECRET, sessionId)` in `X-CSRF-Token` on every
  authenticated state change, plus an `Origin`/`Referer` check.
- Brute force: per-account and per-IP failure counters in PostgreSQL with progressive lockout
  (5 account failures → 30 s, doubling to 15 min). Unknown usernames are throttled identically
  and take the same time to reject, so responses reveal nothing about accounts.
- Permissions are granted to **departments** (client "User Role" screen); a user receives their
  department's permissions. Codes are explicit (`users.manage`), never derived from department
  names. Effective permissions exclude codes of disabled modules. See ADR 0002.
- Accounts created by an administrator start with `mustChangePassword`; until changed, only
  `/auth/me`, `/auth/logout` and `/auth/change-password` are allowed.
- Lock-out protection: every change that can remove administrative access (grants, user
  status, a user's employee link, an employee's department, department archive) takes a
  transaction-level advisory lock and
  then requires at least one active user in an active department holding both `users.manage`
  and `department-permissions.manage`.
- The web app hides navigation, tabs, buttons and Create-menu entries the user cannot use
  (`section-tab-model.ts`, `navigation-items.ts`) and section pages are guarded on the server
  (`require-section.ts`), but these only shape the UI; the API checks every request.

## Feature flags

`ENABLED_MODULES` lists the modules visible in an environment. Disabled modules' routes answer
404 (`requireModule`) and their permissions are removed from every session, so unfinished phases
can be deployed to staging without being reachable.

## Observability

- Structured JSON logs (Pino): service, environment, release, request id, user id, method, path,
  status, duration. Cookies, tokens, passwords and hashes are redacted; bodies and query strings
  are not logged.
- Business audit events (`audit_events`) are separate from diagnostic logs and append-only.
- Liveness never touches dependencies; readiness checks the database, that every shipped
  migration is applied, and document storage. Readiness fails as soon as shutdown begins.

## Time and money

Timestamps are stored as `TIMESTAMPTZ` in UTC and shown in Africa/Addis_Ababa. Monetary values
use `NUMERIC(19,4)`, exchange rates `NUMERIC(19,8)` and decimal arithmetic (from Phase 4).
