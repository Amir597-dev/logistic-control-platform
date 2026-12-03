# API conventions

Base path `/api/v1`. JSON with camelCase fields and ISO 8601 UTC timestamps. Identifiers are
opaque strings. The OpenAPI 3.1 document is generated from the shared Zod contracts and served
at `/api/v1/openapi.json` when `API_DOCS_ENABLED=true` (never in production).

## Envelopes

```json
{ "data": { "…": "…" }, "meta": { "requestId": "c0a8…" } }
```

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request contains invalid values",
    "fields": { "newPassword": "Use at least 12 characters" },
    "requestId": "c0a8…"
  }
}
```

Every response carries `X-Request-Id`; quote it when reporting a problem.

## Error codes

| HTTP | Code                            | Meaning                                                |
| ---- | ------------------------------- | ------------------------------------------------------ |
| 400  | `MALFORMED_REQUEST`             | Body is not valid JSON                                 |
| 401  | `UNAUTHENTICATED`               | No session                                             |
| 401  | `SESSION_EXPIRED`               | Session ended (idle, absolute, revoked); sign in again |
| 401  | `INVALID_CREDENTIALS`           | Generic login failure                                  |
| 403  | `FORBIDDEN`                     | Missing permission                                     |
| 403  | `PASSWORD_CHANGE_REQUIRED`      | Temporary password must be replaced first              |
| 403  | `CSRF_TOKEN_INVALID`            | Missing or wrong `X-CSRF-Token`                        |
| 403  | `ORIGIN_NOT_ALLOWED`            | State change from an untrusted origin                  |
| 404  | `NOT_FOUND`                     | Unknown route or record, or a disabled module          |
| 409  | `CONFLICT` / `VERSION_CONFLICT` | Duplicate value / stale `version`                      |
| 413  | `PAYLOAD_TOO_LARGE`             | Body over the limit                                    |
| 415  | `UNSUPPORTED_MEDIA_TYPE`        | Unsupported body encoding                              |
| 422  | `VALIDATION_ERROR`              | Field validation failed (`fields` lists them)          |
| 422  | `PASSWORD_POLICY_VIOLATION`     | New password rejected                                  |
| 429  | `RATE_LIMITED`                  | Too many requests or login lockout; see `Retry-After`  |
| 500  | `INTERNAL_ERROR`                | Unexpected failure (details only in server logs)       |
| 503  | `SERVICE_UNAVAILABLE`           | A dependency is unavailable                            |

## Phase 2 endpoints

| Method | Path                    | Auth                | Purpose                                               |
| ------ | ----------------------- | ------------------- | ----------------------------------------------------- |
| GET    | `/health/live`          | none                | Process liveness                                      |
| GET    | `/health/ready`         | none                | Database, migrations and storage readiness (200/503)  |
| POST   | `/auth/login`           | none (origin check) | Sign in; sets the session cookie                      |
| GET    | `/auth/me`              | session             | User, permissions, enabled modules, CSRF token        |
| POST   | `/auth/logout`          | session + CSRF      | End the current session                               |
| POST   | `/auth/change-password` | session + CSRF      | Replace password; ends all sessions, starts a new one |

## Rules for new endpoints

- Validate params, query and body with schemas from `@lcs/contracts` via `handle(...)`;
  request bodies use `z.strictObject` so unknown fields are rejected.
- Protect with `requirePermission('<code>')`; add new codes to the catalogue.
- Mutable resources accept the expected `version` and return 409 when stale.
- Lists: `page` (default 1) and `pageSize` (default 25, max 100), allow-listed sort fields,
  inclusive start / exclusive end date filters.
- Duplicate-sensitive posts (operations, waybills, ledger) accept an `Idempotency-Key` header
  (introduced with the first such endpoint in Phase 5).
- Use `DELETE` only for safe archive operations; posted financial and audit records have none.
