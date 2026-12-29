# Database and migrations

## Roles

| Role        | Used by                                               | Privileges                                                                              |
| ----------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `lcs_owner` | `prisma migrate deploy`, reference-data sync, backups | Owns every table; creates and changes the schema                                        |
| `lcs_app`   | The running API                                       | SELECT/INSERT/UPDATE/DELETE on tables; no DDL; INSERT and SELECT only on `audit_events` |

Set-up scripts: `infrastructure/postgres/sql/create-app-role.sql` (once per server) and
`grant-app-privileges.sql` (once per database, before the first migration). Docker Compose runs
both automatically.

## Prisma 7 setup

| File                             | Purpose                                                                                |
| -------------------------------- | -------------------------------------------------------------------------------------- |
| `apps/api/prisma/schema.prisma`  | Data model; `prisma-client` generator                                                  |
| `apps/api/prisma.config.ts`      | CLI configuration: schema and migrations paths, `DATABASE_URL` for migrate commands    |
| `apps/api/src/generated/prisma/` | Generated TypeScript client (not committed; created by `prisma generate`)              |
| `apps/api/src/lib/prisma.ts`     | The only place that creates the client: node-postgres driver adapter and pool settings |

`pnpm install` does not generate the client. `build`, `typecheck`, `test` and `db:migrate` run
`prisma generate` first; after pulling schema changes, run `pnpm --filter @lcs/api db:generate`
if your editor shows missing Prisma types.

## Conventions

- snake_case tables and columns, mapped to camelCase in `schema.prisma` with `@map`/`@@map`.
- `TIMESTAMPTZ(3)` in UTC for every timestamp; UUID primary keys from `gen_random_uuid()`.
- Mutable business tables carry `version` for optimistic concurrency (409 `VERSION_CONFLICT`).
- Master data is archived (`archived_at`), never deleted when referenced. Financial and audit
  records are append-only.
- Integrity rules live in the database as well as the API: unique indexes, foreign keys and
  check constraints.

## Rules Prisma cannot express

Each migration that needs them adds them as SQL in section 4 of its `migration.sql`:

- partial unique indexes (for example `departments_name_active_key` on `lower(name)` for active rows);
- check constraints (formats, positive amounts, consistent timestamps);
- the append-only trigger and privilege revocation on `audit_events`;
- the seeded-department protection (`departments_seeded_not_archived_chk` and the
  `departments_protect_seeded` trigger);
- Phase 3: normalised-name partial unique indexes, the record-code sequences, the
  customer-initials-lock, system-expense-type, exchange-rate append-only and user/employee department
  triggers (see the Phase 3 table below).

**When generating a migration with `pnpm db:migrate:create`, read the generated SQL before
applying it and delete any statement that drops these objects** (Prisma does not know about
them and may try to remove partial indexes). Never edit a migration that has been applied to
staging or production; add a new one.

## Workflow

```bash
# 1. change apps/api/prisma/schema.prisma
pnpm --filter @lcs/api db:migrate:create   # writes prisma/migrations/<timestamp>_<name>/migration.sql
# 2. review the SQL; add constraints Prisma cannot express
pnpm db:migrate                            # applies it to the development database
pnpm db:sync                               # if the permission catalogue changed
pnpm test:integration
```

Deployments run `prisma migrate deploy` and then `node dist/database/cli.js sync-reference-data`
(the `migrate` job in `infrastructure/compose/compose.stack.yaml`). The API's readiness check
stays `not_ready` until every migration shipped in the image has been applied.

Prefer backward-compatible _expand → migrate data → contract_ changes so the previous release
keeps working until the new one is confirmed healthy. When a migration cannot be reversed, the
rollback plan is restore + application rollback (see the backup runbook) and it is rehearsed
on staging first.

## Phase 2 tables

| Table                    | Purpose                                                                             |
| ------------------------ | ----------------------------------------------------------------------------------- |
| `departments`            | Admin, Operation, Finance (seeded; cannot be archived) and administrator-added ones |
| `permissions`            | Catalogue mirrored from `@lcs/contracts`                                            |
| `department_permissions` | Grants per department (client "User Role")                                          |
| `users`                  | Internal accounts (Argon2id hash, department, status)                               |
| `sessions`               | Server-side sessions (keyed token hash, idle/absolute expiry, revocation)           |
| `login_throttles`        | Failed-login counters per account and per IP                                        |
| `audit_events`           | Append-only audit trail                                                             |

## Phase 3 tables (migration `20261203120000_master_data`)

| Table                   | Purpose and database-level rules                                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `company_profile`       | The system owner's company. Single row (`singleton` check + unique index)                                                                                                                                                                                                                                                                            |
| `company_bank_accounts` | Account number and SWIFT format checks; one active primary (partial unique index); active numbers unique; archived accounts cannot be primary                                                                                                                                                                                                        |
| `customers`             | Code `CUS-00001` from `customers_code_seq`; active company names unique ignoring case and repeated spaces; File Number initials `^[A-Z]{2,5}$`, unique across all customers (`customers_initials_key`), and refused changes once `initials_locked_at` is set (trigger `customers_protect_initials`). `telephone` is optional and printed on waybills |
| `employees`             | Code `EMP-00001`; department FK; salary amount and currency both set or both empty, never negative                                                                                                                                                                                                                                                   |
| `agents`                | Code `AGT-00001`; active names unique ignoring case and repeated spaces                                                                                                                                                                                                                                                                              |
| `expense_types`         | Code `EXP-00001`; `default_value_usd ≥ 0`; the system types Delivery Order and No9 Approved (`system_key`) cannot be archived or have their key changed (trigger `expense_types_protect_system`)                                                                                                                                                     |
| `exchange_rates`        | ETB/DJF units per 1 USD (`NUMERIC(19,8)`, > 0); append-only: UPDATE, DELETE and TRUNCATE are refused by triggers                                                                                                                                                                                                                                     |
| `order_charge_rates`    | Migration `20261208120000_order_charge_rates`. USD rates (`NUMERIC(19,4)`, > 0) of File Cost (per order) and the Service Charge (per 20-foot or 40-foot container, per bulk ton); effective date from 2000-01-01, future allowed; append-only like `exchange_rates`; initial rates (30 / 250 / 400 / 6) seeded by `db:sync` with no recorder         |
| `users.employee_id`     | Unique link to the employee. Deferred constraint triggers on `users` and `employees` require, at commit, that a linked user's department equals the employee's                                                                                                                                                                                       |

Record codes come from sequences and are never reused, including after archiving. Customer,
agent and expense-type duplicate checks use the expression
`lower(regexp_replace(name, '\s+', ' ', 'g'))`, the same as `findActiveByNormalizedName` in the
API, so the friendly API message and the database index agree.

`pnpm db:sync` also seeds the system expense types (File Cost, Service Charge, Delivery Order,
No9 Approved) by `system_key`; it stops with a clear error if an active, unrelated type already
uses one of those names.

## Phase 4 tables (migration `20261209120000_orders`)

| Table                  | Purpose and database-level rules                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `orders`               | Unique `order_number` (capitals, single spaces); exactly one detail set matching `shipment_type` (`orders_shipment_details_chk`; bulk weight to 3 decimals; 0–500 planned per size, at least one). Trigger `orders_check_write`: new orders are Pending with an active customer and agent (locked FOR SHARE); status changes follow spec 5.1; order number, customer and shipment type change only while Pending; a Completed order is locked. Never deleted |
| `order_containers`     | Containers of container orders. `number_key` = letters and digits of the number, also used by searches; unique among active containers of open orders (`order_containers_number_open_key`) and within an order. `order_open` mirrors the order's status (triggers). Deferred constraint triggers keep active containers within the plan and off bulk orders. Removed containers keep their row; never deleted                                                |
| `order_charges`        | Automatic charge lines: quantity, USD rate, amount (= `round(quantity × rate, 2)`, ADR 0013), the `order_charge_rates` row applied. One line in force per order and kind; append-only except superseding a line once                                                                                                                                                                                                                                         |
| `order_status_changes` | Status history, append-only (UPDATE, DELETE and TRUNCATE refused)                                                                                                                                                                                                                                                                                                                                                                                            |

Also added: `customers` and `agents` refuse `archived_at` while they have an order that is not
Completed (`parties_prevent_archive_with_open_orders`). The integration-test setup disables the
TRUNCATE triggers of the four order tables for its reset, as it does for the rate tables.

## Phase 5 tables (migration `20261210120000_operations`)

| Table                     | Purpose and database-level rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `operation_file_counters` | One row per customer: the last File Number sequence issued (1–999 999). Allocated by `INSERT … ON CONFLICT DO UPDATE` in the operation's transaction, so numbers are never skipped or reused; the counter only moves forward by one and is never deleted                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `operations`              | Unique `file_number` (customer initials + `-` + six digits, matching `file_sequence`) and unique (`customer_id`, `file_sequence`). Trigger `operations_check_write`: a new operation is version 1, belongs to an order that is not Completed and already shows the stored "after" status, uses the customer's locked initials and an allocated sequence, an active expense type and Paid by employee, Free Time exactly for Delivery Order, and the DJF rate in force on the operation date. Afterwards only the amount, Free Time and remarks change, with the next version. `amount_usd` checked exactly against `amount_djf / units_per_usd` rounded half up to cents (ADR 0013). Never deleted |
| `operation_versions`      | Every version of the amount fields (version 1 has no reason; corrections require one), append-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `operation_documents`     | PDF metadata (display name, size, SHA-256, random `storage_key` under `operation-documents/`), added at the operation's current version. One document in force per operation and category (partial unique index); the only change allowed is marking a document replaced, once. Never deleted                                                                                                                                                                                                                                                                                                                                                                                                      |
| `idempotency_keys`        | (`user_id`, `scope`, `key`) → request fingerprint and the resource created; housekeeping deletes keys older than 24 hours                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Deferred constraint triggers (`operations_check_consistency`) check at commit that every operation
has an Invoice Attachment in force and that its current amount fields equal its latest version,
with versions 1…n all present. `operations`, `operation_documents` and `operation_file_counters`
refuse DELETE and TRUNCATE, `operation_versions` also UPDATE (triggers, and the privileges are
revoked from non-owner roles). The integration-test setup disables their TRUNCATE triggers for its
reset.

## Phase 6 tables (migration `20261211120000_waybills`)

| Table               | Purpose and database-level rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `waybill_counters`  | One row (`singleton`): the last waybill sequence (1–999 999). Allocated by `INSERT … ON CONFLICT DO UPDATE` in the waybill's transaction, so numbers are never skipped or reused; only moves forward by one; never deleted                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `waybills`          | Unique `waybill_number` (`WB-` + six digits matching `sequence`). The current details (driver, plate, date, checkpoint, destination, inspection location, weight, USD tariffs with the return tariff exactly for containers, goods), `quantity` and `quantity_unit` (the bulk order's unit), the order status before / after and the reversal columns. Trigger `waybills_check_write`: a new waybill is committed revision 1 of an order from Processing to Partially Shipped that already shows the "after" status; afterwards a correction changes only the details (next revision) and a reversal only the status and reversal columns; a reversed waybill is final; never deleted |
| `waybill_revisions` | Every revision of the details (revision 1 has no reason; corrections require one), append-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `waybill_lines`     | The allocation: one line per container (with its number, seal, size and weight as shipped, quantity 1) or one bulk line. A line belongs to the order of its waybill; the only change allowed is releasing it once (`released_at`, the reversal). A container is on at most one unreleased line (partial unique index `waybill_lines_container_active_key`)                                                                                                                                                                                                                                                                                                                            |
| `waybill_outputs`   | Every recorded PDF copy: revision, purpose, the copy's sequence within its revision (1 = issue, later = reprint with a reason), creator and time; append-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Deferred constraint triggers check at commit that a waybill's details equal its latest revision
(revisions 1…n present), that its lines add up to its quantity and are released exactly when it is
reversed (`waybills_check_consistency`), and that every order touched follows its committed
waybills (`orders_check_shipment`): unreleased lines never exceed the requirement (planned
containers or the bulk quantity), and the status is a pre-shipment status when nothing ships,
Partially Shipped for part and Completed for all. The migration also replaces
`orders_check_write` (Processing may move to Partially Shipped or Completed; a reversal may move
Completed to Partially Shipped and either back to Processing or Goods in Freezone; planned counts
and the bulk quantity and unit lock while an unreleased line exists) and
`order_containers_check_write` (a container on an unreleased line cannot change or be removed).
`waybills`, `waybill_lines` and `waybill_counters` refuse DELETE and TRUNCATE, `waybill_revisions` and
`waybill_outputs` also UPDATE. The integration-test setup disables their TRUNCATE triggers for its
reset.

## Phase 7 tables (migration `20261212120000_finance`)

| Table                 | Purpose and database-level rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `finance_counters`    | One row per series (`LEDGER`, `INVOICE`, `PAYMENT`): the last sequence (1–999 999), allocated by `INSERT … ON CONFLICT DO UPDATE` in the posting transaction; only moves forward by one; never deleted. Every posting takes the ledger counter, so ledger sequence order is commit order                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `ledger_transactions` | One immutable entry: `FTX-` number, one account (customer or employee), kind (deposit, expense, order charge, operation expense / adjustment, invoice payment, reversal), direction (credit / debit), date, original currency and amount, rate snapshot (`units_per_usd`, rate record; 1 and none for USD) and `amount_usd` checked exactly against amount ÷ rate rounded half up (adjustments excepted). `ledger_transactions_shape_chk` fixes what each kind carries. Trigger `ledger_transactions_check_write` refuses UPDATE / DELETE and checks automatic entries against their source and reversals against the entry they cancel (same account, amounts and references, opposite direction, not dated before it; operation entries never; order charges only automatically). Unique `reverses_id`: an entry is reversed at most once. An expense has its PDF at commit (deferred `ledger_transactions_require_invoice`) |
| `ledger_documents`    | The attachment of an entry (PDF, JPEG or PNG; display name, size, SHA-256, random `storage_key` under `finance-documents/`); one per entry; append-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `invoices`            | `INV-` number, customer, optional order of that customer, issue date, notes, `total_usd`, `paid_usd`, status and cancellation columns. Trigger `invoices_check_write`: issued as version 1 with nothing paid; afterwards only paid amount, status and cancellation change (version + 1); cancelled is final; never deleted. `invoices_status_chk` ties the status to the paid amount: Paid once `paid_usd >= total_usd` (overpayment stays Paid; amounts are whole cents, migration `20261219120000_money_in_cents`)                                                                                                                                                                                                                                                                                                                                                                                                           |
| `invoice_lines`       | Description, quantity, unit price and `amount_usd = round(quantity × unit price, 2)`; a prefilled line keeps its order charge or operation, which must belong to the invoice's order; written with the invoice; append-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `invoice_payments`    | `PMT-` number, invoice and the INVOICE_PAYMENT credit entry of the invoice's customer (not dated before the invoice; not on a cancelled invoice); append-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

A deferred trigger (`invoices_check_totals`) checks at commit that each touched invoice totals its
lines and that `paid_usd` equals its payments whose ledger entry is not reversed. Section 5 of the
migration back-posts the order charges in force and every operation (customer and Paid-by
employee) that existed before the ledger. The append-only tables also lose UPDATE, DELETE and
TRUNCATE for non-owner roles; `invoices` and `finance_counters` lose DELETE and TRUNCATE. The
integration-test setup disables their TRUNCATE triggers for its reset.

## Phase 8 tables (migration `20261214180000_reports`)

| Table            | Purpose and database-level rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `report_exports` | A PDF export job: `RPT-` number from `report_exports_number_seq`, report type, the validated parameters (JSON object) and their SHA-256 `fingerprint`, title and filter summary, status (Queued, Running, Ready, Failed), progress 0–100, row counts, attempts, `next_attempt_at` (retry backoff), `lease_expires_at` (worker lease), failure message, timestamps (requested, started, query completed, completed, failed, data snapshot), the stored file (`storage_key` under `report-exports/`, name, size, SHA-256) and the template version. `report_exports_status_chk` ties each status to its columns (a running job holds a lease; only a ready job has a file). Partial unique index `report_exports_in_progress_key` on (requester, fingerprint) while Queued or Running: an identical request reuses the job. Trigger `report_exports_check_write`: new jobs start queued; what was requested never changes; Ready is final; moves Queued → Running → Queued / Ready / Failed and Failed → Queued only; attempts never decrease; DELETE and TRUNCATE refused (non-owner roles lose both privileges). The integration-test setup disables its TRUNCATE trigger for its reset |

Reports read the tables of earlier phases and store nothing else. Generated PDFs are kept for good.
