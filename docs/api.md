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

| Method | Path                             | Permission                                                 | Purpose                                                                                                   |
| ------ | -------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| GET    | `/departments?status=`           | `departments.view`, `employees.view` or `employees.manage` | Department list with active user and employee counts                                                      |
| GET    | `/departments/:id`               | `departments.view`                                         | One department                                                                                            |
| POST   | `/departments`                   | `departments.manage`                                       | Create (code derived from the name)                                                                       |
| PATCH  | `/departments/:id`               | `departments.manage`                                       | Rename (code never changes)                                                                               |
| POST   | `/departments/:id/archive`       | `departments.manage`                                       | Archive; refused for seeded departments or while in use                                                   |
| POST   | `/departments/:id/restore`       | `departments.manage`                                       | Restore                                                                                                   |
| GET    | `/department-permissions`        | `department-permissions.manage` or `departments.view`      | User Role matrix (catalogue + grants per department)                                                      |
| PUT    | `/departments/:id/permissions`   | `department-permissions.manage`                            | Replace one department's grants (lock-out protected)                                                      |
| PUT    | `/permissions/:code/departments` | `department-permissions.manage`                            | Grant/withdraw one permission for several departments at once                                             |
| GET    | `/users`                         | `users.view`                                               | Search; `status` and `departmentId` take comma-separated lists                                            |
| GET    | `/users/linkable-employees`      | `users.manage`                                             | Active employees without an account (max 50, search)                                                      |
| GET    | `/users/:id`                     | `users.view`                                               | One account                                                                                               |
| POST   | `/users`                         | `users.manage`                                             | Create for an employee, with a temporary password                                                         |
| PATCH  | `/users/:id`                     | `users.manage`                                             | Display name; link or move to an employee                                                                 |
| POST   | `/users/:id/status`              | `users.manage`                                             | Enable / disable (disable ends sessions; not yourself)                                                    |
| POST   | `/users/:id/reset-password`      | `users.manage`                                             | Temporary password, ends sessions, clears lockout                                                         |
| POST   | `/users/:id/sign-out`            | `users.manage`                                             | End every session of the user                                                                             |
| GET    | `/audit-events`                  | `audit.view`                                               | Text `search`; `actor`, `action` (or its beginning) and `entityType` (comma lists), record id, date range |
| GET    | `/audit-events/usernames`        | `audit.view`                                               | Usernames that appear in the audit trail, for its filter                                                  |

### Master data (`ENABLED_MODULES` must include `master-data`; otherwise 404)

| Method      | Path                                                    | Permission (view / manage)                      | Purpose                                                                                  |
| ----------- | ------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------- |
| GET / PUT   | `/company`                                              | `company.view` / `company.manage`               | System owner's profile; `version: null` creates it                                       |
| GET / POST  | `/company/bank-accounts`                                | `company.view` / `company.manage`               | Accounts (numbers masked without `company.manage`)                                       |
| PATCH       | `/company/bank-accounts/:id`                            | `company.manage`                                | Update; one active primary account                                                       |
| POST        | `/company/bank-accounts/:id/archive`, `/restore`        | `company.manage`                                |                                                                                          |
| GET / POST  | `/customers`, `/employees`, `/agents`, `/expense-types` | `<resource>.view` / `<resource>.manage`         | Paged list with search, status, sort (`/employees`: `departmentId`, comma list) / create |
| GET / PATCH | `/<resource>/:id`                                       | `<resource>.view` / `<resource>.manage`         | One record / update                                                                      |
| POST        | `/<resource>/:id/archive`, `/restore`                   | `<resource>.manage`                             | Archive and restore (history kept)                                                       |
| GET         | `/exchange-rates/current`                               | `exchange-rates.view`                           | ETB and DJF rates in force today (Addis Ababa)                                           |
| GET / POST  | `/exchange-rates`                                       | `exchange-rates.view` / `exchange-rates.manage` | History (filter by currency) / record a new rate (append-only)                           |
| GET         | `/order-charge-rates/current`                           | `charge-rates.view`                             | File Cost and Service Charge rates in force, next scheduled                              |
| GET / POST  | `/order-charge-rates`                                   | `charge-rates.view` / `charge-rates.manage`     | History (`kind`, comma list) / record a rate, future date allowed                        |

Employee salaries additionally need `employees.salary`: without it the salary is returned as
`null` with `salaryHidden: true`, and sending one answers 403.

Search uses case-insensitive "contains" matching; `%`, `_` and `\` are matched literally. The lists of
orders, operations, waybills, invoices and ledger entries, and the three `order-options` endpoints,
also match container numbers, with or without spaces and dashes; removed containers do not match. An
order option names the container that matched in `matchedContainer` (null when none did).

## Phase 4 endpoints (`ENABLED_MODULES` must include `orders`; otherwise 404)

| Method | Path                          | Permission                       | Purpose                                                                                                                                               |
| ------ | ----------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/orders`                     | `orders.view`                    | Search; `status` (comma list), `category` (comma list; `NOT_SET` for none), `shipmentType`, `customerId`, `agentId` (comma list), `from` / `to`, sort |
| GET    | `/orders/:id`                 | `orders.view`                    | Order with active containers, charges in force, status history, `editable`                                                                            |
| POST   | `/orders`                     | `orders.manage`                  | Create (Pending) with containers and automatic charges                                                                                                |
| PUT    | `/orders/:id`                 | `orders.manage`                  | Save the whole order with `version`; containers reconciled; charges recalculated                                                                      |
| GET    | `/orders/number-availability` | `orders.manage`                  | Whether a (normalised) order number is free; `exceptId` for an edit                                                                                   |
| GET    | `/orders/charge-preview`      | `orders.manage`                  | Charges for `orderDate`, `shipmentType`, `planned20ft`, `planned40ft`, `weightTons`                                                                   |
| GET    | `/orders/customer-options`    | `orders.view` or `orders.manage` | Up to 50 customers (`search`; `status` active or all)                                                                                                 |
| GET    | `/orders/agent-options`       | `orders.view` or `orders.manage` | Up to 50 agents (`search`; `status` active or all)                                                                                                    |

The request body's `shipmentType` selects the detail structure: `bulk: { quantity, quantityUnit,
weightTons }` or `containerPlan: { planned20ft, planned40ft }` with `containers: [{ id?,
containerNumber, sealNumber, size, weightKg }]`; sending both is rejected. On `PUT`, containers with
an `id` are kept or changed, those without are added, and active ones left out are removed (kept as
history). Conflicts answer 409 with field-level messages, e.g. `orderNumber` or
`containers.0.containerNumber` (`Already on open order BL-…`). See ADR 0006 for what may change in
each status.

`category` is `LOCAL`, `IMPORT`, `MULTIMODAL`, `EXPORT` or `TRANSPORT`: required on `POST`. On `PUT` it may be
`null` only for an order that never had one. `atdRtaOperation` and `eslOperation` (`MULTIMODAL`) and
`partialShipment` (`EXPORT`: true, false, or null while not answered) are optional and refused for every
other category; a field left out is cleared. See ADR 0016.

## Phase 5 endpoints (`ENABLED_MODULES` must include `operations`; otherwise 404)

| Method | Path                                            | Permission                                  | Purpose                                                                                                                                          |
| ------ | ----------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/operations`                                   | `operations.view`                           | List; `orderId`, `operationType`, `expenseTypeId` (comma list), `from` / `to`, `search`, sort                                                    |
| GET    | `/operations/:id`                               | `operations.view`                           | Operation with its order, versions, documents in force, replaced documents and status effect                                                     |
| POST   | `/operations`                                   | `operations.manage`                         | **Multipart**: create and post with the PDF Invoice Attachment; optional `Idempotency-Key` header                                                |
| POST   | `/operations/:id/documents`                     | `operations.manage`                         | **Multipart**: upload documents still missing (409 when the category is already present)                                                         |
| POST   | `/operations/:id/corrections`                   | `operations.correct`                        | **Multipart**: next version (reason, `supplierReference`, `paidTo`, `quantity`, `unitCostDjf`, Free Time, remarks) and optional replacement PDFs |
| GET    | `/operations/:id/correction-preview`            | `operations.correct`                        | Amounts and change from the current version for `quantity` and `unitCostDjf`, with the saved rate                                                |
| GET    | `/operations/:id/documents/:documentId/content` | `operations.view`                           | Streams the PDF (`disposition=inline` to open it in the browser)                                                                                 |
| GET    | `/operations/order-options`                     | `operations.view` or `operations.manage`    | Up to 50 orders (`search`; `scope` open (default) or all)                                                                                        |
| GET    | `/operations/order-options/:id`                 | `operations.view` or `operations.manage`    | One order as the operation screens show it                                                                                                       |
| GET    | `/operations/expense-type-options`              | `operations.manage`                         | Active expense types                                                                                                                             |
| GET    | `/operations/employee-options`                  | `operations.manage`                         | Up to 50 active employees for Paid by (`search`)                                                                                                 |
| GET    | `/operations/form-defaults`                     | `operations.manage` or `operations.correct` | The signed-in user's employee (default Paid by) and the upload size limit                                                                        |
| GET    | `/operations/conversion`                        | `operations.manage` or `operations.correct` | DJF rate in force on `operationDate`, and the DJF and USD amounts of `quantity` × `unitCostDjf`                                                  |
| GET    | `/operations/paid-to-suggestions`               | `operations.manage` or `operations.correct` | Up to 20 names used before as Paid to (`search`)                                                                                                 |
| GET    | `/operations/reference-matches`                 | `operations.manage` or `operations.correct` | Operations that already carry the supplier `reference` (`excludeId` leaves one out)                                                              |

Multipart requests: the JSON body goes in the `operation` (create) or `correction` field; files in
`invoiceAttachment`, `commercialInvoice`, `packingList` and `certificateOfOrigin`, one PDF each, at
most `STORAGE_MAX_UPLOAD_MB`. A file that is not a PDF (declared type and `%PDF-` signature), empty
or too large answers 422 with the message on its field (e.g. `fields.invoiceAttachment`); a request
that is not `multipart/form-data` answers 415. Uploads have their own per-IP rate limit
(`UPLOAD_RATE_LIMIT_MAX_REQUESTS`). A repeated `POST /operations` with the same `Idempotency-Key`
and content returns the operation already created with `Idempotent-Replayed: true`; the same key
with other content answers 409. A new operation needs `supplierReference`, `quantity` and
`unitCostDjf`; the API calculates `amountDjf` and refuses a request that sends it. A correction states
every correctable value: an optional one left out is saved as empty. See ADR 0007 and ADR 0014 for the
business rules.

## Phase 6 endpoints (`ENABLED_MODULES` must include `waybills`; otherwise 404)

| Method | Path                             | Permission                              | Purpose                                                                                                  |
| ------ | -------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| GET    | `/waybills`                      | `waybills.view`                         | List; `orderId`, `status`, `shipmentType`, `from` / `to` (waybill date), `search`, sort                  |
| GET    | `/waybills/:id`                  | `waybills.view`                         | Waybill with its order (progress), lines, revisions, recorded copies, status effect and reversal         |
| POST   | `/waybills`                      | `waybills.manage`                       | Commit a container (`containerIds`) or bulk (`quantity`) waybill; optional `Idempotency-Key` header      |
| POST   | `/waybills/:id/corrections`      | `waybills.correct`                      | Next revision of the details with `version` and `reason`; the allocation never changes                   |
| GET    | `/waybills/:id/reversal-preview` | `waybills.reverse`                      | Status, shipped and remaining before / after, released containers, containers blocking a reopen          |
| POST   | `/waybills/:id/reversal`         | `waybills.reverse`                      | Reverse with `version`, `reason` and the number typed as `confirmation`; cannot be undone                |
| POST   | `/waybills/:id/outputs`          | `waybills.view`                         | Record a copy of `revision` (`purpose` PRINT or DOWNLOAD) and return the **PDF**; reprints need `reason` |
| GET    | `/waybills/order-options`        | `waybills.view` or `waybills.manage`    | Up to 50 orders (`search`; `scope` open = Processing to Partially Shipped (default), or all)             |
| GET    | `/waybills/order-options/:id`    | `waybills.view` or `waybills.manage`    | The allocation step: the order with its progress and its containers with the waybill carrying each       |
| GET    | `/waybills/place-suggestions`    | `waybills.manage` or `waybills.correct` | Up to 20 checkpoints or final destinations used before (`field`, `search`)                               |

`POST /waybills/:id/outputs` answers `application/pdf` (inline for PRINT, attachment for DOWNLOAD)
with the copy number in `x-waybill-copy`; the first copy of a revision is its issue, every later
copy is a reprint and answers 422 on `fields.reason` without a reason. Copies of a superseded
revision or a reversed waybill are marked across the page. Over-allocation answers 422 on
`fields.quantity` (bulk) or 409 on `fields.containerIds.N` (a container already on a waybill or not
on the order). A repeated `POST /waybills` with the same `Idempotency-Key` and content returns the
waybill already committed with `Idempotent-Replayed: true`. See ADR 0008 for the business rules.

The order of a waybill and both `order-options` answers give the customer's `telephone` (null when the
customer has none). The PDF prints it beside the name, or "—". Both are read from the customer record
when the copy is made, so a reprint shows the present name and number.

Orders also changed: `editable.shipmentTotals` (false once a committed waybill ships part of the
order), `progress.shipped` from committed waybills, and `containers[].waybillNumber` / `waybillId`.
An order update that changes the planned containers or the bulk quantity or unit of a shipped order,
or a container on a committed waybill, answers 409 with the field named.

## Phase 7 endpoints (`ENABLED_MODULES` must include `finance`; otherwise 404)

| Method | Path                                    | Permission                                          | Purpose                                                                                                                                                                                            |
| ------ | --------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/finance/overview`                     | `finance.view`                                      | Customer and employee balance totals, posted this month                                                                                                                                            |
| GET    | `/finance/ledger`                       | `finance.view`                                      | List; `accountType`, `customerId`, `employeeId`, `orderId`, `kind` and `currency` (comma lists), `status`, `from` / `to`                                                                           |
| GET    | `/finance/ledger/:id`                   | `finance.view`                                      | Entry with rate snapshot, balance before / after, links, reversal and whether it may be reversed                                                                                                   |
| GET    | `/finance/ledger/:id/document/content`  | `finance.view`                                      | The entry's attachment (`disposition` inline or attachment)                                                                                                                                        |
| POST   | `/finance/deposits`                     | `finance.post`                                      | Multipart: `deposit` JSON + optional `attachment` (PDF/JPEG/PNG); `Idempotency-Key`                                                                                                                |
| POST   | `/finance/expenses`                     | `finance.post`                                      | Multipart: `expense` JSON + required PDF `attachment`; `Idempotency-Key`                                                                                                                           |
| POST   | `/finance/ledger/:id/reversal`          | `finance.reverse`                                   | Multipart: `reversal` JSON (reason, explanation, date, number typed as `confirmation`) + optional file                                                                                             |
| GET    | `/finance/accounts`                     | `finance.view`, `finance.post` or `invoices.manage` | Up to 20 active customers or employees (`accountType`, `search`) with balances                                                                                                                     |
| GET    | `/finance/accounts/:accountType/:id`    | `finance.view`, `finance.post` or `invoices.manage` | One account with its balance                                                                                                                                                                       |
| GET    | `/finance/conversion`                   | `finance.post` or `invoices.pay`                    | Rate in force on `date` for `currency` and the USD value of `amount`                                                                                                                               |
| GET    | `/finance/expense-type-options`         | `finance.post`                                      | Active expense types                                                                                                                                                                               |
| GET    | `/finance/order-options[/:id]`          | `finance.post` or `invoices.manage`                 | Orders (optionally of `customerId`) for expenses and invoices                                                                                                                                      |
| GET    | `/finance/order-options/:id/operations` | `finance.post`                                      | The operations of an order                                                                                                                                                                         |
| GET    | `/invoices/overview`                    | `invoices.view`                                     | Issued, outstanding, paid this month                                                                                                                                                               |
| GET    | `/invoices`, `/invoices/:id`            | `invoices.view`                                     | List (`status`, `customerId`, `orderId`, dates, search) and detail with lines, cost summary and payments                                                                                           |
| GET    | `/invoices/draft`                       | `invoices.view` or `invoices.manage`                | Costs of `orderId`: `lines` not yet invoiced (charges in force, operations, Finance expenses), `alreadyInvoiced` with their invoice and what changed since, and the order's invoices not cancelled |
| POST   | `/invoices`                             | `invoices.manage`                                   | Issue (no drafts); up to 200 USD lines, each typed by hand or billing one cost (`orderChargeId`, `operationId` or `ledgerTransactionId`) at its present amount; `Idempotency-Key`                  |
| POST   | `/invoices/:id/cancellation`            | `invoices.manage`                                   | Cancel with `version`, `reason` and the number typed as `confirmation`; only without posted payments                                                                                               |
| POST   | `/invoices/:id/payments`                | `invoices.pay`                                      | Multipart: `payment` JSON + optional receipt; credits the customer; `Idempotency-Key`                                                                                                              |
| GET    | `/invoices/:id/pdf`                     | `invoices.view`                                     | The invoice as a **PDF** (rendered on request; audited)                                                                                                                                            |

Ledger entries have no update or delete route. Order charges and operations post automatically
(their reversal answers 409 with the source to correct). A second reversal of the same entry
answers 409, and so does reversing an expense that an invoice that is not cancelled bills. Issuing an
invoice answers 409, with a message on the line's `lines.N.description`, when a cost is already
invoiced or its amount changed. A missing rate on the date answers 422 on the date field. See ADR 0009
and ADR 0015 for the rules.

## Phase 8 endpoints (`ENABLED_MODULES` must include `reports`; otherwise 404)

"Any report code" means any of `reports.order-dashboard`, `reports.customer-transactions`,
`reports.employee-transactions`, `reports.operation-expenses`, `reports.expenses-by-order` and
`reports.customer-operation`. Dates are inclusive `from`, exclusive `to`.

| Method | Path                                    | Permission                                                  | Purpose                                                                                                        |
| ------ | --------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| GET    | `/reports/overview`                     | any report code                                             | Order totals, customer and employee expenses of the period (each needs its code), recent exports               |
| GET    | `/reports/options`                      | any report code                                             | Up to 50 `customers`, `employees`, `agents`, `expense-types` or `orders` (`kind`, `search`, `customerId`)      |
| GET    | `/reports/order-dashboard`              | `reports.order-dashboard`                                   | Status counts and a page of `INCOMPLETE` / `COMPLETED` orders (order date, customer, agent, type, B/L)         |
| GET    | `/reports/customer-transactions`        | `reports.customer-transactions`                             | `customerId`; opening / closing balance, period totals, grouped entries (`group`, `currency` filters)          |
| GET    | `/reports/employee-transactions`        | `reports.employee-transactions`                             | `employeeId`; the same for an employee (no invoice payments)                                                   |
| GET    | `/reports/operation-expenses`           | `reports.operation-expenses`                                | Operations by operation date at their current amounts (customer, order, type, expense type, File No.)          |
| GET    | `/reports/expenses-by-order`            | `reports.expenses-by-order`                                 | Per order: order charges, operations, other order expenses and total in the period                             |
| GET    | `/reports/expenses-by-order/:id`        | `reports.expenses-by-order` or `reports.customer-operation` | One order's expense lines (net per source), optionally for a period                                            |
| GET    | `/reports/customer-operation/:id`       | `reports.customer-operation`                                | The invoice-style report of one order (all dates); `orderDetails`, `operationExpenses`, `attachmentReferences` |
| POST   | `/reports/print`                        | the report's code                                           | Body `{ reportType, parameters }`; the **PDF** at once ("Print copy"; at most 5,000 rows; audited)             |
| POST   | `/reports/exports`                      | the report's code                                           | Queue an export: 201, or 200 with `reused: true` for the identical export in progress                          |
| GET    | `/reports/exports`, `/exports/overview` | any report code                                             | Exports of the reports the user may open (`reportType`, `status`, `createdBy`, dates, search); counts          |
| GET    | `/reports/exports/:id`                  | the report's code                                           | One export with status, stage, progress and timestamps (404 for another report's export)                       |
| POST   | `/reports/exports/:id/retry`            | the report's code                                           | Queue a failed export again (its requester only; 409 otherwise)                                                |
| GET    | `/reports/exports/:id/content`          | the report's code                                           | The ready **PDF** (checked again at download; audited; 409 until ready)                                        |
| GET    | `/dashboards/operations`                | `dashboard.operations`                                      | Order flow, queue, readiness, actions, activity (`from` / `to`, `shipmentType`, `owner`)                       |
| GET    | `/dashboards/finance`                   | `dashboard.finance`                                         | Balances, period postings, invoices, rates, actions, activity (`from` / `to`, `accountType`)                   |
| GET    | `/dashboards/admin`                     | `dashboard.admin`                                           | Users, sessions, services, governance, actions, audit activity (`from` / `to`, `departmentId`, `area`)         |

Dashboard panels are `null` when the user lacks the view permission of their records. Prints,
export requests and retries are limited by `REPORT_RATE_LIMIT_MAX_REQUESTS`. See ADR 0010.

## Rules for new endpoints

- Validate params, query and body with schemas from `@lcs/contracts` via `handle(...)`;
  request bodies use `z.strictObject` so unknown fields are rejected.
- Protect with `requirePermission('<code>')`; add new codes to the catalogue.
- Mutable resources accept the expected `version` and return 409 when stale.
- Lists: `page` (default 1) and `pageSize` (default 25, max 100), allow-listed sort fields,
  inclusive start / exclusive end date filters.
- Duplicate-sensitive posts (operations, waybills, ledger, invoices, payments) accept an
  `Idempotency-Key` header (introduced in Phase 5; waybills from Phase 6, finance from Phase 7).
- Use `DELETE` only for safe archive operations; posted financial and audit records have none.
