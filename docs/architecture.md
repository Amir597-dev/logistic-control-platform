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

| Module   | Owns                                                                      | Phase |
| -------- | ------------------------------------------------------------------------- | ----- |
| identity | Users, sessions, password hashing, login throttle, department permissions | 2–3   |
| audit    | Append-only audit events; depends on no business module                   | 2     |
| health   | Liveness and readiness                                                    | 2     |
| …        | master-data, orders, operations, waybills, finance, reporting, documents  | 3–8   |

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
