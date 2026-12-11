# Phase 5 – Operation and document management: delivery notes

Implementation plan scope: multiple operations under one order; Direct Shipment and Free Zone
Shipment; operation date, Expense Type, amount and remarks; Free Time for Delivery Order; DJF to
USD with the saved rate; automatic creator; File Number generation and uniqueness; Commercial
Invoice, Packing List, Certificate of Origin and the required PDF Invoice Attachment; the operations
table under the selected order; first posted operation → Processing; No9 Approved → Goods in
Freezone; controlled corrections and audit history.

Rules confirmed on 2026-12-10 are in [ADR 0007](../decisions/0007-phase-5-operation-rules.md):
no drafts (create = post), DJF only, corrections change the amount, Free Time and remarks (plus
replacement documents), a required **Paid by** employee, no malware scanner yet, operations on any
order except Completed, File Numbers from the **customer's** initials (ADR 0005).

## Delivered

| Item                                                    | API                                                                                         | Screen                                    |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Operations list of the selected order (or all orders)   | `GET /operations`                                                                           | Operations                                |
| Selected operation summary below / beside the list      | `GET /operations/:id`                                                                       | Operations (selected row)                 |
| Create and post with the document package               | `POST /operations` (multipart, Idempotency-Key)                                             | Operations › New operation, header Create |
| Operation detail: summary, status effect, documents     | `GET /operations/:id`                                                                       | Operations › BB-000001                    |
| Download / open documents (current and replaced)        | `GET /operations/:id/documents/:documentId/content`                                         | Detail, list summary                      |
| Upload documents still missing                          | `POST /operations/:id/documents`                                                            | Detail and list summary (Upload)          |
| Correction (new version, reason, replacement documents) | `POST /operations/:id/corrections`, `GET …/correction-preview`                              | Detail › Correct operation                |
| Saved rate and Converted USD while typing               | `GET /operations/conversion`                                                                | New operation                             |
| Order, expense type and Paid by choices; defaults       | `/operations/order-options`, `/expense-type-options`, `/employee-options`, `/form-defaults` | New operation, list "Change order"        |
| Operations table under the order                        | `GET /operations?orderId=`                                                                  | Orders › BL-… (Operations section)        |
| Navigation                                              | —                                                                                           | Main menu, mobile bar, Create › Operation |

### Screens (approved Operation templates, 2026-12-09)

- **List**: order bar (B/L, customer, cargo, status, Change order), search, Filters (operation
  type, expense type), date range, sort (operation date, File No., posted), pagination. Desktop
  columns: File No., Type, Operation Date, Expense Type, Original Amount, Converted USD, Documents
  ("2/4, Invoice PDF ready"), Status, Created By. Tablet merges the amounts; phones show File
  No./Type, Date/Expense Type, Amount/Status and Documents. Selecting a row shows the operation's
  summary, status effect and documents with View operation and View audit history. Everything
  lives in the URL (`orderId`, `search`, `operationType`, `expenseTypeId`, `from`, `to`, `sort`,
  `page`, `selected`). Without `orderId` the list shows all orders' operations with an Order column.
- **New operation**: order bar (or an order picker of open orders), the File Number note,
  Operation details (type switch, date, Expense Type, Free Time with "days" for Delivery Order,
  Amount with the fixed DJF currency, Saved rate and Converted USD from the API, Paid by, Remarks,
  Created by) and the Document package table (Choose / Replace / Remove per category, "Required
  document ready" / "Invoice PDF missing"). The Posting effect box shows what the order status will
  become. Cancel asks before discarding entered values.
- **Detail**: header with Back to operations and Correct operation; operation bar (File Number,
  Posted / Corrected (vN), type, linked order, customer, order status); the "Posted operations
  cannot be edited directly" note; Operation summary and Status effect, Documents, History (built
  from the operation's own records) and Correction policy; Versions table; Replaced documents.
  On phones the document tables become one card per document.
- **Correction dialog**: reason, the current version beside the correction version (only Amount,
  Free Time and Remarks editable), adjustment summary from the API, replacement documents,
  preservation checklist and the confirmation checkbox.

### Deliberate differences from the templates (decided 2026-12-10, ADR 0007)

- **No drafts**: no "Save draft" button and no Draft status or "Invoice PDF missing" drafts in the
  list; the list's Status column shows Posted or Corrected (vN).
- **Currency** is fixed to DJF (no drop-down) on the form and in the correction dialog.
- **File Number prefix** is the customer's initials (`BB-000001`), not the templates' `EDL-`.
- **No "Scan failed / Retry"**: files are checked (type, PDF signature, size, SHA-256) when the
  operation is posted; "Validated" means those checks passed. The note under the documents reads
  "Each file is checked when the operation is posted" instead of "Files are scanned".
- **Paid by** field added (client document: the expense is deducted from the employee who paid).
- **History** on the detail page lists the operation's own events (created, documents, posted,
  status change, corrections); "View full audit history" opens Admin › Audit filtered to the
  operation for users with `audit.view`.
- **Upload missing documents** after posting (decision); replacing goes through a correction.
- **Shared look kept** from Phases 3–4: dates as "9 Dec 2026", 10 rows per page, the date range
  button, icon-only previous / next page buttons, the sliders icon on Filters.

## Rules and where they are enforced

| Rule                                                         | Service / API                                 | Database                                          |
| ------------------------------------------------------------ | --------------------------------------------- | ------------------------------------------------- |
| File Number = customer initials + sequence, never reused     | `allocateFileSequence`, `CustomerInitials`    | counter table, `operations_check_write`, uniques  |
| Initials lock at the first File Number                       | `CustomerInitials.lockForFileNumber`          | `customers_protect_initials` (Phase 3)            |
| Completed orders take no operations                          | `acceptsOperations` (order locked FOR UPDATE) | `operations_check_write`                          |
| Status effect: Pending → Processing; No9 → Goods in Freezone | `OrderProgress.applyOperationPosted`          | `operations_check_write`, `orders_check_write`    |
| Free Time exactly for Delivery Order                         | `assertFreeTime`                              | `operations_check_write`                          |
| DJF ÷ rate in force on the date, half up to 4 decimals       | `djfToUsd` (60-digit decimal)                 | `operations_amount_usd_chk` (exact), rate check   |
| Invoice Attachment required; PDF only; size limit            | `validateDocuments`, multipart limits         | deferred `operations_check_consistency`           |
| Corrections: amount, Free Time, remarks; saved rate kept     | `OperationService.correct` (version checked)  | `operations_check_write`, append-only versions    |
| Documents never deleted; one in force per category           | `addDocuments` / `correct`                    | `operation_documents_check_write`, partial unique |
| Duplicate submissions                                        | `IdempotencyStore`                            | `idempotency_keys` primary key                    |

Concurrency: operations of one customer posted at the same time get consecutive File Numbers
(the counter row is locked); two corrections of the same version end in one success and one
`VERSION_CONFLICT`; an order edit opened before an operation was posted meets a
`VERSION_CONFLICT` because posting increments the order version.

## Permissions added

`operations.view`, `operations.manage` (create; upload missing documents) and
`operations.correct` (corrections). `db:sync` grants them to the Admin department only; on User
roles, grant `operations.view` / `operations.manage` to Operation and `operations.view` /
`operations.correct` to Finance, as spec section 4.1 suggests.

## Audit events added

- `operation.created` – all fields, File Number, rate, status before / after, documents (name,
  size, SHA-256)
- `operation.documents.added` – documents uploaded after posting
- `operation.corrected` – changed amount (DJF and USD), Free Time, remarks and replaced documents,
  with the reason and version
- `order.status.changed` – each status step caused by an operation, with the reason
- `customer.initials.locked` – the customer's first File Number

## Configuration

- `ENABLED_MODULES` must include `operations` (with `master-data` and `orders`). While it is off,
  `/operations` answers 404, the permissions are removed from sessions, and the web app shows
  Operations disabled and hides Create › Operation.
- `UPLOAD_RATE_LIMIT_MAX_REQUESTS` (default 60 per `RATE_LIMIT_WINDOW_SECONDS`) limits uploads.
- `STORAGE_MAX_UPLOAD_MB` (default 10) is the per-file limit; the form shows it.
- New dependency: `busboy` (multipart parsing) in the API.

Also fixed: the Audit screen's record-type filter now lists Operation, Order and Charge rate
(orders and charge rates were audited since Phases 3–4 but could not be picked).

## Verification performed

- Contracts 45, API 94 and web 66 unit tests pass (new: conversion and rounding, status path,
  document validation, file names, Content-Disposition, request fingerprints, display helpers,
  navigation, history timeline, contract rules).
- `pnpm test:integration`: 98 tests against PostgreSQL pass, 16 of them new for operations:
  File Numbers per customer and under concurrency (6 parallel posts → 000001–000006), initials
  lock, DJF conversion and later rates, Pending → Processing, No9 → Goods in Freezone (also from
  Pending), Free Time rules, missing / non-PDF / oversized / unknown files (no number consumed,
  stored files removed), Completed orders, stale order edits, Idempotency-Key replay / reuse /
  concurrency, uploads after posting, corrections (preview, versions, replaced files, stale
  version, saved rate), list filters and search, permissions per action, module flag, and the
  database triggers directly.
- Browser check on the throwaway `lcs_test` database (desktop 1440 px and mobile 375 px): new
  operation with validation messages, Delivery Order with Free Time, live rate and USD, Paid by
  defaulted, documents chosen, posted as `BBL-000001` with the order moving to Processing;
  detail page, upload of a missing Packing List, download; correction v2 with the adjustment
  summary; No9 Approved operation moving the order to Goods in Freezone; list with the selected
  operation's summary; phone list and document cards; the order detail's Operations table. No
  console or server errors.

## Before the client demonstration

1. `pnpm db:migrate:deploy` and `pnpm db:sync` on the target database.
2. Add `operations` to `ENABLED_MODULES` (with `master-data` and `orders`).
3. Grant the operations permissions on User roles (see above).
4. Record a DJF exchange rate effective on or before the operation dates to be shown, and make
   sure the employees who pay expenses exist (users linked to an employee get it as Paid by).
5. Before production: decide the malware scanner (ADR 0007 follow-up) and confirm the private
   document store's backup (spec section 15).
