# ADR 0010 – Phase 8 reports and dashboard rules

- Status: accepted (decisions confirmed with the project lead on 2026-12-14)
- Date: 2026-12-14

## Context

The client's initial document ("Report" menu: Customer Transaction, Employee Transaction,
Operation Expense; the home-page order dashboard), the proposal ("Dashboard reports PDF export and
internal invoices"), the technical specification (REP 01-05, FIN 05, FIN 10, sections 7.3, 9.4 and 10) and two template sets — Reports-Dashboards (2026-12-12/14) and Role-Specific Dashboards
(2026-12-14) — describe reports and dashboards but leave several rules open or show items the
approved workflows do not support (permission-change approvals, access reviews, invoice drafts,
missing rate snapshots, missing required attachments, blocked operations, order owners and
priorities, a route, a customer type). Each open rule was put to the project lead before the
Phase 8 schema was created.

## Decisions

| Topic                        | Decision                                                                                                                                                                                                                                                                                                | Where it is enforced                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| PDF exports                  | **Export jobs.** Export PDF queues a PostgreSQL-backed job (`RPT-000001`) that a worker in the API renders from one REPEATABLE READ snapshot and stores privately; Generated reports lists jobs with progress, download and retry. An identical request in progress returns that job (spec 9.4, REP 05) | `ReportExportService`, `ReportWorker`; `report_exports`, `report_exports_in_progress_key`  |
| Print                        | Rendered at once with the same template ("Print copy"), at most 5,000 rows; beyond, the user narrows the filters                                                                                                                                                                                        | `ReportService.print`; `REPORT_PDF_MAX_ROWS`                                               |
| Order expenses               | **Everything debited to the order's customer for that order**: order charges (File Cost, Service Charge), operations with their corrections and manual order-related customer expenses, net of reversals. Employee entries are never added to order totals (an operation debits both)                   | `orderExpenseEntriesSql`, `expensesByOrder`, `orderExpenseLines`                           |
| Permissions                  | **One code per report**: `reports.order-dashboard`, `reports.customer-transactions`, `reports.employee-transactions`, `reports.operation-expenses`, `reports.expenses-by-order`, `reports.customer-operation`. Viewing allows print and export; downloads check the code again                          | Permission catalogue (module `reports`); routes; `ReportExportService.openContent`; worker |
| Home page                    | **Role dashboards** (Operations, Finance, Admin) opened by `dashboard.operations`, `dashboard.finance`, `dashboard.admin` (never by department name, ADR 0002); several codes show a switcher. Each panel also needs the view permission of its records, or it is left out                              | `DashboardService` (`can(...)` per panel); `permittedDashboards`; `HomeDashboards`         |
| Dashboard items              | **Only figures the records support.** Dropped: permission-change approvals, access reviews, invoice drafts, missing rate snapshots, missing required attachments, blocked operations, "Assign agent". Derived replacements are listed below                                                             | `DashboardService`                                                                         |
| Operational queue            | **Owner = the user who created the order** (filter, "Me" by default for users who create orders); **priority High** when the order has had no activity (status change, operation, document, waybill) for more than 48 hours, otherwise Medium                                                           | `nextActionOf`, `STALE_ORDER_HOURS`; `loadOrderFacts.lastActivityAt`                       |
| Activity strips              | **By module view**: order / operation / waybill events need their view permissions, ledger / invoice / rate events theirs; the admin dashboard needs `audit.view`. Titles name the record by its number; no before / after values                                                                       | `visibleEntityTypes`, `loadActivity`                                                       |
| Transaction report groups    | **Deposits, Invoice payments (customers), Order-related expenses (per order), Other expenses.** A reversal is listed in the group of the entry it reverses, with the opposite sign                                                                                                                      | `transactionGroupOf`, `GROUP_SQL`                                                          |
| Type and currency filters    | **Balances stay whole**: opening and closing balances and the period totals are always the whole account; a filtered report says so instead of "Reconciled"                                                                                                                                             | `transactionReport` (`filtered`, `periodTotals`, `reconciled`)                             |
| Expenses by order columns    | **By source**: Order charges, Operations, Other (manual order expenses), Total                                                                                                                                                                                                                          | `ExpensesByOrderRowSchema`                                                                 |
| Template fields without data | **Dropped**: Route, customer Type, "Internal audit data", the "Company" filter (one company)                                                                                                                                                                                                            | Screens; `CustomerOperationSectionsSchema`                                                 |
| Default periods              | Order dashboard and operations dashboard: **order date, all dates**. Financial and expense reports, finance dashboard, Generated reports: **current month to date** (Africa/Addis_Ababa). Admin dashboard: **today**                                                                                    | `usePeriod`                                                                                |
| Export visibility            | **Every export of the reports the user may open**, "Created by: Me" preselected; only the requester retries a failed export                                                                                                                                                                             | `ReportExportService.visibleWhere`, `retry`                                                |
| Retention                    | **Kept for good**: export jobs and their PDFs are never deleted (database refuses DELETE / TRUNCATE; no clean-up task)                                                                                                                                                                                  | `report_exports_check_write`, `report_exports_prevent_truncate`                            |

Derived dashboard items (replacing the dropped ones):

- **Operations:** orders without activity for over 48 hours; Pending orders waiting for their first
  operation; Processing / Goods in Freezone orders with nothing shipped (ready for a first
  waybill); Partially Shipped orders needing the remaining waybill; container orders whose planned
  containers are not all recorded; operations of incomplete orders without every optional
  document (Commercial Invoice, Packing List, Certificate of Origin). Next action: first
  operation, record containers, create waybill, create remaining waybill.
- **Finance:** accounts below zero (listed, at cent precision), reversals posted in the period,
  partially paid invoices, issued invoices without a payment. Invoice position: issued in the
  period (not cancelled), outstanding, paid in the period (payments net of their reversals).
- **Admin:** accounts locked by failed sign-ins, temporary passwords not replaced, active users
  without a sign-in for 30 days, report exports failed in the last 24 hours. System services from
  the readiness checks (database, migrations, storage) and the export queue (report worker:
  Down when an export waits over 5 minutes or a lease expired, Degraded after a failure in 24 h).

Also applied, following the specification and earlier ADRs:

- **Incomplete / completed** (REP 02, client "Order Dashboard"): incomplete is every status but
  Completed — the order state machine's own statuses (ADR 0006, 0008); the dashboards and the
  Orders API use the same definition. Planned / waybilled / remaining count containers for
  container orders and the order unit for bulk (ADR 0008), from unreleased waybill lines.
- **Balances** (FIN 05): the opening balance is the sum of the account's entries dated before the
  period; the closing balance the sum of those dated before its end; `reconciled` checks opening +
  period totals = closing at cent precision. Over all dates the closing balance equals the ledger
  balance shown in Finance.
- **Operation expense report** shows each operation's current version (corrections included) by
  operation date. **Expenses by order** follows the ledger: a correction's adjustment is dated on
  the day it was made, so a period total can differ from the operation report for the same
  period while the all-time totals agree.
- **Customer operation report** (client "Operation Expense": "a Company Report for the customer …
  similar to an invoice"): one order over all dates; one line per charge, operation or manual
  expense with its net amount; sources that net to zero are left out; sections Order details,
  Operation expenses and Attachment references can be switched off. Its total equals the order's
  total in Expenses by order over all dates.
- **Generation** (REP 04, REP 05, spec 9.4): the worker claims a job with `FOR UPDATE SKIP LOCKED`
  and a 2-minute lease renewed with each progress update, so several API instances never render
  the same job and a stopped instance's job is resumed. Each attempt checks that the requester is
  active and still holds the report's code. Transient failures retry after 30 s and 60 s (3
  attempts), then the job is Failed; a missing permission, a record that no longer exists or more
  than 5,000 rows fail at once. The browser polls the job (no server push).
- **Templates** (REP 03): every PDF is drawn by one renderer (`report-pdf.ts`, version `v1.0`)
  with the company profile (never a template's sample name: "Sora General" only when the profile
  has no name), the report ID, generation and data-snapshot times, filters, and page numbers.
- **Device share** (proposal: "PDF sharing is limited to generating, downloading, printing and
  using the device's normal share function"): the customer operation report offers the browser's
  share sheet where it supports files; no e-mail or WhatsApp delivery.
- **Rate limits** (spec 10): prints, export requests and retries share `REPORT_RATE_LIMIT_MAX_REQUESTS`
  per IP and window (default 60).
- **Permissions** are granted to the Admin department only by `db:sync`, as in phases 3–7; the
  administrator grants them to Operation and Finance on User roles (spec 4.1 suggests operational
  reports and the operations dashboard for Operation, every report and the finance dashboard for
  Finance).

## Consequences

- The Phase 2 dashboard preview data is gone; the home page needs the `reports` module and a
  dashboard code. Without one it lists the sections the user may open.
- Reports read the tables of earlier modules directly (read models, spec section 9.1) and import
  only their public interfaces (`finance`: `totalBalance`, `entryTypeLabel`; `identity`:
  `effectivePermissions`, `LoginThrottleService.lockedAccounts`; `health`; `master-data`).
- Generated PDFs grow the private store by a few hundred kilobytes each; if retention is ever
  limited, the job row should stay with an "Expired" state rather than be deleted.
- Template items that were dropped can return as scope changes (an approval workflow for
  permission changes, access reviews) without changing the figures already reported.
