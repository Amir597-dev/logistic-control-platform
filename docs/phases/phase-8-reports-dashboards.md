# Phase 8 – Reports and dashboards: delivery notes

Implementation plan scope: incomplete and completed order dashboard; customer transaction reports;
employee transaction reports; operation expense reports; expenses grouped by order; invoice-style
customer reports; filters, pagination and date ranges; PDF export and printing; permission-
controlled report access. Added at the client's request: the role dashboards of the home page
(Role-Specific Dashboards templates).

Rules confirmed on 2026-12-14 are in [ADR 0010](../decisions/0010-phase-8-reporting-rules.md):
export jobs with a Generated reports page, one permission code per report, role dashboards by
permission with a switcher, an order's expenses are every amount debited to its customer for it,
only derivable dashboard items, queue owner = order creator and High priority after 48 hours
without activity, activity strips by module view permission, transaction groups with reversals
netted in place, whole-account balances under type / currency filters, Expenses by order columns
by source, template-only fields dropped, mixed default periods, all permitted exports visible,
PDFs kept for good.

## Delivered

| Item                                                                   | API                                                          | Screen                                                 |
| ---------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------ |
| Overview: order totals, customer / employee expenses, catalogue        | `GET /reports/overview`                                      | Reports › Overview                                     |
| Order dashboard: status counts, completion split, incomplete/completed | `GET /reports/order-dashboard`                               | Reports › Order dashboard                              |
| Customer transaction report with reconciliation                        | `GET /reports/customer-transactions`                         | Reports › Financial reports › Customer transactions    |
| Employee transaction report with reconciliation                        | `GET /reports/employee-transactions`                         | Reports › Financial reports › Employee transactions    |
| Operation expense report with the selected order's operations          | `GET /reports/operation-expenses`                            | Reports › Financial reports › Operation expense report |
| Expenses by order, comparison chart and selected order's lines         | `GET /reports/expenses-by-order`, `…/expenses-by-order/:id`  | Reports › Financial reports › Expenses by order        |
| Invoice-style customer operation report, sections, device share        | `GET /reports/customer-operation/:id`                        | Expenses by order › BL › Formal report                 |
| Print (any report)                                                     | `POST /reports/print`                                        | Print buttons                                          |
| PDF exports: queue, progress, download, retry                          | `POST/GET /reports/exports`, `…/:id`, `…/retry`, `…/content` | Export PDF buttons; Reports › Generated reports        |
| Filter pickers (customers, employees, agents, expense types, orders)   | `GET /reports/options`                                       | Report filter bars                                     |
| Operations / Finance / Admin dashboards                                | `GET /dashboards/operations`, `/finance`, `/admin`           | Dashboard (home page) with a switcher                  |

### Deliberate differences from the templates

- **Brand**: "Sora General" on screens; PDFs print the company profile, never the templates'
  sample name.
- **Look of earlier sections**: page header, cards, tables, status colours (Partially Shipped is
  amber as everywhere else), buttons, breadcrumbs and the mobile bottom bar (Reports is under
  "More") follow Phases 3–7. Filters apply as they change (no Apply / Reset buttons), as on the
  order and finance lists.
- **Dropped template items** (ADR 0010): permission-change approvals, access reviews, invoice
  drafts, missing rate snapshots, missing required attachments, validation failures, blocked
  operations, "Assign agent", Route, customer Type, "Internal audit data", the Company filter and
  the dashboard currency selector (all figures are USD equivalents of locked snapshots).
- **Replaced by derivable items**: stale orders, orders waiting for a first operation or waybill,
  partially shipped orders, unrecorded containers, operations without optional documents,
  negative balances, reversals, partially paid and unpaid invoices, locked accounts, temporary
  passwords, inactive users, failed exports and system services from the readiness checks.
- **Customer operation report preview** is an HTML rendering of the PDF's content (the API keeps
  PDFs out of embedded frames, as in Phase 7); Print and Download PDF use the controlled template.
- **Generated reports**: one number per job (`RPT-000001`) from request to download (the template
  shows `JOB-` while generating and `RPT-` when ready). There is no separate request identifier.
- **Device share** appears only where the browser can share files (typically phones).

## Rules and where they are enforced

| Rule                                                              | Service / API                                         | Database                                      |
| ----------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------- |
| Incomplete = every status but Completed                           | `classificationTotals`, `classificationSql`           | order state machine (Phases 4–6)              |
| Planned / waybilled / remaining from unreleased waybill lines     | `loadOrderFacts`, `progressOf`                        | `waybill_lines.released_at`                   |
| Opening + period totals = closing; filters never change balances  | `transactionReport`                                   | ledger (Phase 7)                              |
| Reversals counted in the group / source of the entry they reverse | `transactionGroupOf`, `EFFECTIVE_KIND`                | `reverses_id` copies references (Phase 7)     |
| Order expenses = customer debits for the order, net               | `orderExpenseEntriesSql`, `orderExpenseLines`         | —                                             |
| One code per report; checked at request, generation and download  | routes, `ReportExportService`, `ReportWorker`         | —                                             |
| Identical export in progress is reused                            | `ReportExportService.create` (fingerprint)            | `report_exports_in_progress_key`              |
| A job runs on one instance; a stopped instance's job resumes      | `ReportWorker.runOnce` (SKIP LOCKED, lease)           | `report_exports_status_chk`                   |
| Bounded retries, then Failed; manual retry by the requester       | `ReportWorker.fail`, `ReportExportService.retry`      | `report_exports_check_write` (allowed moves)  |
| Ready is final; jobs and PDFs never deleted                       | no delete route, no clean-up task                     | trigger, TRUNCATE trigger, privileges revoked |
| At most 5,000 rows per PDF                                        | `TooManyRowsError` (print 422, export Failed)         | —                                             |
| Dashboard panels need their records' view permission              | `DashboardService` (`can(...)`), `visibleEntityTypes` | —                                             |

## Permissions added

`reports.order-dashboard`, `reports.customer-transactions`, `reports.employee-transactions`,
`reports.operation-expenses`, `reports.expenses-by-order`, `reports.customer-operation`,
`dashboard.operations`, `dashboard.finance` and `dashboard.admin`. `db:sync` grants them to the
Admin department only (ADR 0010); grant them to Operation and Finance on User roles.

## Audit events added

`report.export.requested`, `report.export.completed`, `report.export.failed`,
`report.export.retried`, `report.export.downloaded`, `report.printed`.

## Configuration

- `ENABLED_MODULES` must include `reports`. While it is off, `/reports` and `/dashboards` answer
  404, Reports is shown disabled and the home page lists the sections the user may open.
- `REPORT_RATE_LIMIT_MAX_REQUESTS` (default 60 per `RATE_LIMIT_WINDOW_SECONDS`): prints, export
  requests and retries per IP.
- The report worker runs in every API process while the module is on; no extra container.

## Verification performed

- `pnpm verify` (format, lint, architecture, type checks, unit tests): contracts 76, API 122, web
  89 tests pass. New unit tests: report codes and groups, query and export schemas (groups as a
  list or an array), order progress, completion rate, transaction descriptions, export
  fingerprints and file names, next actions of the queue, the PDF template (pages, progress,
  repeatable output), report routes and navigation.
- `pnpm test:integration`: all suites pass; the new `reports.int.test.ts` (16 tests) posts its
  own records and checks: module flag; one code per report and the overview without other codes;
  dashboard classification, counts and bulk / container progress; customer report grouping,
  reversals netted, reconciliation, whole-account balances under filters, pagination, closing
  balance equal to the ledger balance over all dates (customer and employee); operation report at
  current amounts; Expenses by order by source, correction dated on its day, order lines and
  attachments, invoice-style report total and sections; export queue, reuse of an identical
  request, background rendering, PDF download, new job after Ready; permission re-checked at
  generation (Failed) and retry rules; unknown filters refused; DELETE / UPDATE refused by the
  database; print of every report type; operations queue (next action, High priority after 48
  hours); panels hidden without view permissions; negative balances and invoices on the finance
  dashboard.
- PDF layout reviewed from rendered samples (header, cards, reconciliation note, grouped tables
  with spanning labels, boxes of the invoice-style report, footer and page numbers).
- `pnpm --filter @lcs/web build` succeeds with every report route.
- Browser check on the development database (desktop 1490 px and phone 375 px): the three role
  dashboards and switcher, Overview, Order dashboard with selection, Customer transactions
  (grouped rows, per-order subtotal, reconciliation), Operation expenses, Expenses by order, the
  invoice-style report with a section switched off, and Generated reports. Export PDF was run end
  to end (queued, rendered by the worker, Ready, downloaded). Fixed during the check: bar fills
  not drawn, clipped amounts in six-card rows and on phones, wide tables cut off beside a side
  panel (now full width with the panel below), wrapping references and singular / plural
  wording.

## Before the client demonstration

1. `pnpm install`, then `pnpm db:migrate:deploy` and `pnpm db:sync` on the target database.
2. Add `reports` to `ENABLED_MODULES`.
3. Grant the report and dashboard codes to Operation and Finance on User roles (for example the
   order dashboard, operation expense and expenses-by-order reports and `dashboard.operations` to
   Operation; every report and `dashboard.finance` to Finance).
4. Prepare a customer with a container order, two operations (one corrected), a deposit, an
   order-related and an other expense (one reversed) and an invoice payment, so each report can be
   reconciled by hand against the Finance ledger.
