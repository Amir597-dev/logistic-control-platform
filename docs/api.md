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

## Phase 3 endpoints

All require a session; writes also require the CSRF token. List endpoints return
`meta: { requestId, page, pageSize, total }`. Every write of an existing record carries the
`version` that was read and answers 409 `VERSION_CONFLICT` when it is stale.

### Identity administration (always on)

| Method | Path                           | Permission                                                 | Purpose                                                        |
| ------ | ------------------------------ | ---------------------------------------------------------- | -------------------------------------------------------------- |
| GET    | `/departments?status=`         | `departments.view`, `employees.view` or `employees.manage` | Department list with active user and employee counts           |
| GET    | `/departments/:id`             | `departments.view`                                         | One department                                                 |
| POST   | `/departments`                 | `departments.manage`                                       | Create (code derived from the name)                            |
| PATCH  | `/departments/:id`             | `departments.manage`                                       | Rename (code never changes)                                    |
| POST   | `/departments/:id/archive`     | `departments.manage`                                       | Archive; refused for seeded departments or while in use        |
| POST   | `/departments/:id/restore`     | `departments.manage`                                       | Restore                                                        |
| GET    | `/department-permissions`      | `department-permissions.manage` or `departments.view`      | User Role matrix (catalogue + grants per department)           |
| PUT    | `/departments/:id/permissions` | `department-permissions.manage`                            | Replace one department's grants (lock-out protected)           |
| GET    | `/users`                       | `users.view`                                               | Search; `status` and `departmentId` take comma-separated lists |
| GET    | `/users/linkable-employees`    | `users.manage`                                             | Active employees without an account (max 50, search)           |
| GET    | `/users/:id`                   | `users.view`                                               | One account                                                    |
| POST   | `/users`                       | `users.manage`                                             | Create for an employee, with a temporary password              |
| PATCH  | `/users/:id`                   | `users.manage`                                             | Display name; link or move to an employee                      |
| POST   | `/users/:id/status`            | `users.manage`                                             | Enable / disable (disable ends sessions; not yourself)         |
| POST   | `/users/:id/reset-password`    | `users.manage`                                             | Temporary password, ends sessions, clears lockout              |
| POST   | `/users/:id/sign-out`          | `users.manage`                                             | End every session of the user                                  |
| GET    | `/audit-events`                | `audit.view`                                               | Text `search`; actor, action prefix, record, date range        |

### Master data (`ENABLED_MODULES` must include `master-data`; otherwise 404)

| Method      | Path                                                    | Permission (view / manage)                      | Purpose                                                         |
| ----------- | ------------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------- |
| GET / PUT   | `/company`                                              | `company.view` / `company.manage`               | System owner's profile; `version: null` creates it              |
| GET / POST  | `/company/bank-accounts`                                | `company.view` / `company.manage`               | Accounts (numbers masked without `company.manage`)              |
| PATCH       | `/company/bank-accounts/:id`                            | `company.manage`                                | Update; one active primary account                              |
| POST        | `/company/bank-accounts/:id/archive`, `/restore`        | `company.manage`                                |                                                                 |
| GET / POST  | `/customers`, `/employees`, `/agents`, `/expense-types` | `<resource>.view` / `<resource>.manage`         | Paged list with search, status, sort / create                   |
| GET / PATCH | `/<resource>/:id`                                       | `<resource>.view` / `<resource>.manage`         | One record / update                                             |
| POST        | `/<resource>/:id/archive`, `/restore`                   | `<resource>.manage`                             | Archive and restore (history kept)                              |
| GET         | `/exchange-rates/current`                               | `exchange-rates.view`                           | ETB and DJF rates in force today (Addis Ababa)                  |
| GET / POST  | `/exchange-rates`                                       | `exchange-rates.view` / `exchange-rates.manage` | History (filter by currency) / record a new rate (append-only)  |
| GET         | `/order-charge-rates/current`                           | `charge-rates.view`                             | File Cost and Service Charge rates in force, next scheduled     |
| GET / POST  | `/order-charge-rates`                                   | `charge-rates.view` / `charge-rates.manage`     | History (filter by charge) / record a rate, future date allowed |

Employee salaries additionally need `employees.salary`: without it the salary is returned as
`null` with `salaryHidden: true`, and sending one answers 403.

Search uses case-insensitive "contains" matching; `%`, `_` and `\` are matched literally.

## Phase 4 endpoints (`ENABLED_MODULES` must include `orders`; otherwise 404)

| Method | Path                          | Permission                       | Purpose                                                                                     |
| ------ | ----------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------- |
| GET    | `/orders`                     | `orders.view`                    | Search; `status` (comma list), `shipmentType`, `customerId`, `agentId`, `from` / `to`, sort |
| GET    | `/orders/:id`                 | `orders.view`                    | Order with active containers, charges in force, status history, `editable`                  |
| POST   | `/orders`                     | `orders.manage`                  | Create (Pending) with containers and automatic charges                                      |
| PUT    | `/orders/:id`                 | `orders.manage`                  | Save the whole order with `version`; containers reconciled; charges recalculated            |
| GET    | `/orders/number-availability` | `orders.manage`                  | Whether a (normalised) order number is free; `exceptId` for an edit                         |
| GET    | `/orders/charge-preview`      | `orders.manage`                  | Charges for `orderDate`, `shipmentType`, `planned20ft`, `planned40ft`, `weightTons`         |
| GET    | `/orders/customer-options`    | `orders.view` or `orders.manage` | Up to 50 customers (`search`; `status` active or all)                                       |
| GET    | `/orders/agent-options`       | `orders.view` or `orders.manage` | Up to 50 agents (`search`; `status` active or all)                                          |

The request body's `shipmentType` selects the detail structure: `bulk: { quantity, quantityUnit,
weightTons }` or `containerPlan: { planned20ft, planned40ft }` with `containers: [{ id?,
containerNumber, sealNumber, size, weightKg }]`; sending both is rejected. On `PUT`, containers with
an `id` are kept or changed, those without are added, and active ones left out are removed (kept as
history). Conflicts answer 409 with field-level messages, e.g. `orderNumber` or
`containers.0.containerNumber` (`Already on open order BL-…`). See ADR 0006 for what may change in
each status.

## Phase 5 endpoints (`ENABLED_MODULES` must include `operations`; otherwise 404)

| Method | Path                                            | Permission                                  | Purpose                                                                                           |
| ------ | ----------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| GET    | `/operations`                                   | `operations.view`                           | List; `orderId`, `operationType`, `expenseTypeId`, `from` / `to`, `search`, sort                  |
| GET    | `/operations/:id`                               | `operations.view`                           | Operation with its order, versions, documents in force, replaced documents and status effect      |
| POST   | `/operations`                                   | `operations.manage`                         | **Multipart**: create and post with the PDF Invoice Attachment; optional `Idempotency-Key` header |
| POST   | `/operations/:id/documents`                     | `operations.manage`                         | **Multipart**: upload documents still missing (409 when the category is already present)          |
| POST   | `/operations/:id/corrections`                   | `operations.correct`                        | **Multipart**: next version (reason, amount, Free Time, remarks) and optional replacement PDFs    |
| GET    | `/operations/:id/correction-preview`            | `operations.correct`                        | USD value and change from the current version for `amountDjf`, with the saved rate                |
| GET    | `/operations/:id/documents/:documentId/content` | `operations.view`                           | Streams the PDF (`disposition=inline` to open it in the browser)                                  |
| GET    | `/operations/order-options`                     | `operations.view` or `operations.manage`    | Up to 50 orders (`search`; `scope` open (default) or all)                                         |
| GET    | `/operations/order-options/:id`                 | `operations.view` or `operations.manage`    | One order as the operation screens show it                                                        |
| GET    | `/operations/expense-type-options`              | `operations.manage`                         | Active expense types                                                                              |
| GET    | `/operations/employee-options`                  | `operations.manage`                         | Up to 50 active employees for Paid by (`search`)                                                  |
| GET    | `/operations/form-defaults`                     | `operations.manage` or `operations.correct` | The signed-in user's employee (default Paid by) and the upload size limit                         |
| GET    | `/operations/conversion`                        | `operations.manage` or `operations.correct` | DJF rate in force on `operationDate` and the USD value of `amountDjf`                             |

Multipart requests: the JSON body goes in the `operation` (create) or `correction` field; files in
`invoiceAttachment`, `commercialInvoice`, `packingList` and `certificateOfOrigin`, one PDF each, at
most `STORAGE_MAX_UPLOAD_MB`. A file that is not a PDF (declared type and `%PDF-` signature), empty
or too large answers 422 with the message on its field (e.g. `fields.invoiceAttachment`); a request
that is not `multipart/form-data` answers 415. Uploads have their own per-IP rate limit
(`UPLOAD_RATE_LIMIT_MAX_REQUESTS`). A repeated `POST /operations` with the same `Idempotency-Key`
and content returns the operation already created with `Idempotent-Replayed: true`; the same key
with other content answers 409. See ADR 0007 for the business rules.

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
