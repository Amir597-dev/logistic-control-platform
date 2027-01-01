# ADR 0007 – Phase 5 operation and document rules

- Status: accepted (decisions confirmed with the project lead on 2026-12-10)
- Date: 2026-12-10
- Amended by: ADR 0014 (supplier reference, paid to, quantity and unit cost)

## Context

The client's initial document, the proposal, the technical specification and the Operation
templates (2026-12-09) describe operations under an order (File Number, expense, documents,
status effects, corrections) but disagree or stay open on several rules. The templates, for
example, show drafts and a currency drop-down, while the client document says the amount is in
Djibouti Francs; the templates also show a company-style prefix ("EDL-000242"), while ADR 0005
uses the customer's initials. Each open rule was put to the project lead before the Phase 5
schema was created.

## Decisions

| Topic                       | Decision                                                                                                                                                                                                                | Where it is enforced                                                                                         |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Lifecycle                   | **No drafts.** An operation is created and posted in one step, with its PDF Invoice Attachment in the same request; there is no Draft status and no "Save draft"                                                        | One multipart `POST /operations`; deferred trigger `operations_require_invoice`                              |
| Amount currency             | **Djiboutian Francs only.** USD = DJF ÷ the DJF rate in force on the operation date, rounded half up to 4 decimals (cents since ADR 0013); the rate and the USD amount are stored with the operation                    | `amount_djf`, `units_per_usd`, `amount_usd` columns; `operations_amount_usd_chk` (exact arithmetic)          |
| Corrections                 | A reason and a new version (v2, v3…). Only the amount, Free Time and remarks change, plus replacement documents; type, date and Expense Type are fixed, so the order status never moves                                 | `operation_versions` (append-only); `operations_check_write` trigger                                         |
| Correction rate             | A correction keeps the version 1 rate snapshot; a later DJF rate never changes an operation                                                                                                                             | Trigger refuses any change of `units_per_usd` / `exchange_rate_id`                                           |
| Documents after posting     | Missing optional documents (Commercial Invoice, Packing List, Certificate of Origin) can still be uploaded. Replacing an uploaded document, the Invoice PDF included, needs a correction; the old file stays in history | `POST /operations/:id/documents` refuses a category already present; corrections replace                     |
| Paid by                     | A required **Paid by** employee (active), defaulting to the signed-in user's employee; Phase 7 deducts the amount from that employee's balance. "Created by" is recorded separately                                     | `paid_by_employee_id`; `operations_check_write` (active employee on insert)                                  |
| Malware scanning            | **Not in Phase 5.** Files are checked for size, declared type, PDF signature bytes and SHA-256 checksum; scanning is a follow-up before production                                                                      | `validatePdfUpload`; documented in the Phase 5 notes                                                         |
| Orders that take operations | Pending, Processing, Goods in Freezone and Partially Shipped; a **Completed** order takes none (reopening is Phase 6)                                                                                                   | `OperationService.create` (order row locked FOR UPDATE); trigger                                             |
| File Number                 | **Customer initials** (ADR 0005) and a six-digit sequence per customer: `BB-000001`, `BB-000002`… The templates' "EDL-" prefix is illustrative only                                                                     | `operation_file_counters` (one locked row per customer); `operations_file_number_key`; trigger checks format |

Also applied, following the specification and earlier ADRs:

- **File Numbers** are allocated in the transaction that creates the operation, so a failed
  request does not consume a number and numbers are never reused or skipped (OPS 03). The first
  File Number of a customer locks the customer's initials and increments the customer's
  `version` (ADR 0005 consequence).
- **Free Time** (whole days, 1–365) is required when the Expense Type is the system type
  Delivery Order and refused otherwise (OPS 05).
- **Status effects** (OPS 07), in the operation's transaction: an operation on a Pending order
  moves it to Processing; a No9 Approved operation moves a Processing order to Goods in Freezone.
  A No9 Approved operation on a Pending order makes both moves (two status-history rows). A No9
  Approved operation on an order already at Goods in Freezone or Partially Shipped changes
  nothing. The order's `version` increases with every status change. The operation stores the
  order status before and after it, shown as "Status effect".
- The **operation date** is not in the future (Africa/Addis_Ababa) and not before 2000-01-01; a
  DJF rate must be in force on that date.
- The **Expense Type** must be active when the operation is created (System types included).
- **Documents** are PDFs of at most `STORAGE_MAX_UPLOAD_MB` (default 10 MB) each, stored in the
  private store under random keys; the original file name is display metadata only. Downloads
  stream through the API after a fresh permission check. Documents are never deleted; a
  replaced document keeps its row (`replaced_at`) and file.
- **Duplicate submissions**: `POST /operations` accepts an `Idempotency-Key` header (spec 7.5).
  A repeat with the same key and content returns the operation already created; the same key
  with different content is refused with 409.
- **Permissions**: `operations.view`, `operations.manage` (create; upload missing documents) and
  `operations.correct` (corrections), granted to Admin by `db:sync`; spec 4.1 suggests
  Operation for `operations.manage` and Finance for `operations.correct`.

## Consequences

- Phase 7 posts each operation's USD amount to the customer ledger and, unless the expense is a
  company charge, deducts it from the Paid by employee; a correction posts the difference
  between versions (the "Adjustment summary" of the correction screen).
- Phase 6 decides Partially Shipped and Completed from waybills; operations never move an order
  to either.
- When malware scanning is added, files must be scanned before `storage.put`; the document row
  can then record the scan result without changing the operation flow.
- A file written to storage whose transaction then fails is deleted right away; if the process
  stops in between, the object stays unreferenced in the private store (no data is exposed).
