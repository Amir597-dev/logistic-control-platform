# Phase 9 – Integrated testing and user acceptance: delivery notes

Implementation plan scope: cross-module journeys (Customer → Order → Operation → Waybill → Finance →
Report; Employee → Expense / Deposit → Balance → Report), department permissions and unauthorized
access, duplicate submission and concurrent updates, file upload security, status transitions,
currency calculations, backup and restoration, performance, accessibility and browser
compatibility, then formal UAT with prepared scenarios. Exit condition: signed UAT approval.

Decisions confirmed on 2026-12-14 are in [ADR 0011](../decisions/0011-phase-9-testing-and-acceptance.md):
full Playwright browser matrix with axe, k6 installed locally for a baseline, malware scanning
deferred with a written risk, and a UAT pack as Markdown plus an Excel workbook.

## Delivered

| Item                                                                                 | Where                                            | Covers (spec 12.3 / plan)                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cross-module API journeys (14 tests)                                                 | `apps/api/test/integration/journeys.int.test.ts` | Department set-up; bulk and container orders with charges; duplicate Order Number; two operations with sequential File Numbers; Invoice Attachment required; No9 Approved; partial / final waybills and over-allocation; deposits and expenses in ETB / DJF / USD; later rate does not change a posted conversion; invoice partial and full payment with PDF; balances reconciled with the ledger and both transaction reports and by hand; audit trail |
| Security sweep (11 tests)                                                            | `security.int.test.ts`                           | Every documented operation (≈140) without a session → 401; with no permission → 403; state changes without CSRF or from a foreign Origin → 403; CSRF token bound to its session; tampered cookies; disabled user's open session; hardening headers; safe errors for unknown routes, malformed JSON and oversized bodies                                                                                                                                 |
| Concurrency and duplicate submission (10 tests)                                      | `concurrency.int.test.ts`                        | Stale order, customer and permission edits (one wins, `VERSION_CONFLICT`); parallel duplicate orders, customers and Idempotency-Key deposits create one record; parallel operations get distinct consecutive File Numbers; competing waybills never over-ship bulk or reuse a container; parallel postings keep balance = ledger                                                                                                                        |
| Upload security (13 tests)                                                           | `uploads.int.test.ts`                            | Exact size limit accepted and one byte more refused; empty, HTML, executable, PNG, ZIP and mis-declared files refused; unknown and repeated file fields; non-multipart bodies; finance attachments; random storage keys inside the root; hostile file names cannot inject headers; download needs the permission and cannot cross operations                                                                                                            |
| Browser journeys, axe and responsive checks (16 tests × 4 desktop projects + mobile) | `apps/e2e`                                       | Sign-in, wrong password, return to the requested page, session end; permissions in the browser; bulk order → operation with PDF upload → waybill PDF; deposit → ledger → reconciled report → PDF export download; WCAG 2.2 AA on 32 primary routes for three roles; keyboard operation; no horizontal overflow at 360 px                                                                                                                                |
| Load test                                                                            | `tests/performance`                              | Spec 11 thresholds at 50 virtual users with a read / write / report mix                                                                                                                                                                                                                                                                                                                                                                                 |
| Timed restore drill                                                                  | `infrastructure/scripts/restore-drill.mjs`       | Dump, restore into a fresh database, compare every table, migrations and ledger balances; timed against the 8-hour target                                                                                                                                                                                                                                                                                                                               |
| UAT pack                                                                             | `docs/uat`                                       | 36 scenarios (30 critical) with automated evidence, defect log, known risks, Excel workbook with Summary formulas and Sign-off                                                                                                                                                                                                                                                                                                                          |

Root scripts: `pnpm e2e`, `pnpm perf`, `pnpm restore-drill`, `pnpm uat:workbook`. CI runs the browser
matrix in a new `e2e` job and uploads the Playwright report.

## Defects found and fixed

See [the defect log](../uat/defect-log.md): nine defects, all fixed and covered by a test.

- **API**: D-001 a file of exactly the size limit was refused; D-002 a repeated file field ended in
  a generic 409.
- **Web**: D-003 a user name typed before the login page hydrated was cleared (seen on WebKit);
  D-004 at 360 px the orders list and the new-invoice form were wider than the screen.
- **Accessibility (WCAG 2.2 AA)**: A-001 accessible names of date filters; A-002 keyboard access to
  scrolling tables through a new `ScrollArea` component; A-003 green text contrast; A-004
  breadcrumb target size; A-005 focus ring invisible in Windows High Contrast.

No defect was found in business rules, permissions, concurrency, status transitions or financial
calculations.

## Evidence

- [Restore drill](../uat/evidence/restore-drill-2026-12-14.md): `lcs_test`, 37 tables, ledger
  balances and migrations identical; backup 40.7 s, restore 8.7 s (target 8 h).
- [Load test](../uat/evidence/load-test-2026-12-14.md): 50 users without think time, 44,147
  requests, 0 errors; p95 reads 336 ms, writes 652 ms, reports 399 ms (all within spec 11).
- Playwright HTML report: `apps/e2e/playwright-report` (CI artifact `playwright-report`).

## Known risks for the client's decision

See [known risks](../uat/known-risks.md): malware scanning (R-001), staging load test (R-002), restore
at production volume (R-003), real Safari / iOS (R-004), manual screen-reader checks (R-005).

## Verification performed

- `pnpm verify` (format, lint, architecture, type checks including `apps/e2e`, unit tests):
  contracts 76, API 122, web 89 tests pass.
- `pnpm test:integration`: 14 files, **198 tests pass** (150 before Phase 9, 48 new).
- `pnpm e2e`: **72 runs pass** – 16 tests on Chromium, Firefox, WebKit and Edge and the `@mobile`
  tests at 360 px. Fixed during the runs: D-003, D-004 and A-001 to A-005; test-side adjustments only
  for selectors and per-project test data.
- `pnpm perf`: all spec 11 thresholds met (see Evidence). Two script problems were found and fixed
  first: k6 cleared each user's session cookie after every iteration, and k6's own `K6_VUS` /
  `K6_DURATION` variables replaced the ramp-up scenario (now `LOAD_VUS` / `LOAD_DURATION`).
- `pnpm restore-drill`: PASSED (see Evidence).
- `pnpm uat:workbook`: workbook rebuilt from the Markdown; formulas checked by reading the file
  back (LibreOffice recalculation is not available on Windows; Excel computes them on opening).
- Observation, not a defect: the API logs a `pg` deprecation warning ("client.query() when the
  client is already executing a query") raised inside Prisma's PostgreSQL adapter; it goes away with
  a later adapter release and is tracked for the next dependency upgrade.

## Before UAT

1. Deploy the release to staging; `pnpm db:migrate:deploy` and `pnpm db:sync`.
2. Load the client's approved sample data (customers, agents, employees, rates, a few orders).
3. Run `pnpm e2e` against staging as a smoke test (`E2E_BASE_URL`), and `pnpm perf` against
   staging with representative data; copy the k6 summary into `docs/uat/evidence`.
4. Give the client `docs/uat/LCS-UAT-Workbook.xlsx`; agree the UAT dates and the decision on R-001.
