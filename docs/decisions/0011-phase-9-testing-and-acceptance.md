# ADR 0011 – Phase 9 integrated testing and user acceptance

- Status: accepted (decisions confirmed with the project lead on 2026-12-14)
- Date: 2026-12-14

## Context

Phase 9 of the implementation plan tests complete cross-module journeys, permissions and
unauthorized access, duplicate submission and concurrent updates, upload security, status
transitions, currency calculations, backup and restoration, performance, accessibility and browser
compatibility, then hands the client a formal UAT. The technical specification names the tools and
targets (sections 11 and 12): Playwright with axe for browser journeys and accessibility, k6 for
load, a timed restore exercise, and a UAT record of expected result, actual result, evidence and
status per scenario with a defect log. Phases 2–8 already carry per-module integration tests; the
open questions were how far to take browser and load testing on this machine, whether the deferred
malware scan (ADR 0007) is built now, and the format of the UAT pack.

## Decisions

| Topic                 | Decision                                                                                                                                                                                                                                                                                 | Where                                                    |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| API journeys          | **Spec 12.3 scenarios as API integration tests** through the public routes only (no service shortcuts): order → operations → waybills → finance → reports, and employee → deposit / expense → balance → report                                                                           | `apps/api/test/integration/journeys.int.test.ts`         |
| Security sweep        | **Every documented route** (OpenAPI document with all modules on) is called without a session (401), without the permission (403 or 404 for unknown records, never 2xx or 5xx) and, for state changes, without the CSRF token or from a foreign Origin (403)                             | `security.int.test.ts`                                   |
| Concurrency           | Stale versions, parallel duplicate submissions and parallel allocations are fired together; exactly one wins and the records stay consistent                                                                                                                                             | `concurrency.int.test.ts`                                |
| Browser tests         | **Full matrix**: a Playwright workspace (`apps/e2e`) with Chromium, Firefox, WebKit, branded Edge where installed and a 360 px phone project; axe (WCAG 2.2 AA tags) on every primary route; traces and screenshots on failure                                                           | `apps/e2e`                                               |
| Load testing          | **k6** scripts with the spec 11 thresholds (p95 reads < 500 ms, writes < 800 ms, reports < 5 s, 50 virtual users, errors < 1 %), installed locally with winget for a baseline; the release measurement is repeated on staging with representative data                                   | `tests/performance`                                      |
| Malware scanning      | **Deferred with written risk.** Uploads keep the Phase 5 checks (10 MB limit, declared type, PDF signature, checksum, private storage, authorized download). The open risk is listed in the UAT pack for the client to accept or to order scanning as a change request before production | `docs/uat/known-risks.md`; ADR 0007 follow-up stays open |
| Restore               | A scripted **timed restore drill** dumps a database, restores it into a fresh `_restore_drill` database, compares row counts of every table and reports the elapsed time against the 8-hour recovery target                                                                              | `infrastructure/scripts/restore-drill.mjs`               |
| UAT pack              | **Markdown in the repository** (source of truth) **plus an Excel workbook** generated from it with Scenarios, Defect log, Risks and Sign-off sheets; each scenario has expected result, actual result, evidence, status and tester                                                       | `docs/uat`, `scripts/build-uat-workbook.py`              |
| Defect classification | Defect, Clarification, Scope change, Future enhancement (implementation plan, Phase 1); severity 1 – Critical to 4 – Low; release accepted when all critical scenarios pass and no severity 1 or 2 defect is open (spec 12.4)                                                            | Defect log sheet                                         |

## Consequences

- `pnpm test:integration` grows by the three Phase 9 suites; they post their own records and use
  2010 dates so no other suite's exchange rates apply.
- `pnpm e2e` needs the API and web app running against a seeded database (see `apps/e2e/README.md`);
  it is not part of `pnpm verify`, which stays fast and database-free.
- The malware scan remains a production prerequisite unless the client signs the risk in the UAT
  sign-off.
