# Phase 7 – Financial workflows: delivery notes

Implementation plan scope: customer and employee deposits and expenses; ETB, DJF and USD
transactions; exchange-rate snapshots; customer and employee ledger transactions; calculated
balances; reversals instead of deleting posted transactions; internal invoices and invoice lines;
partial and complete payment records; finance-only posting and correction permissions.

Rules confirmed on 2026-12-12 are in [ADR 0009](../decisions/0009-phase-7-financial-rules.md):
order charges and operations post automatically (waybill tariffs do not), an invoice is a billing
document and payments credit the customer, overpayment becomes customer credit, no drafts, ETB /
DJF / USD for Cash or Bank, automatic entries are corrected at their source, permissions granted to
Admin only by `db:sync`, invoice lines in USD, several invoices per order allowed with a warning.

## Delivered

| Item                                                           | API                                                          | Screen                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------- |
| Ledger cards, list with filters, date range, sort              | `GET /finance/overview`, `GET /finance/ledger`               | Finance › Ledger                       |
| Selected transaction: summary, currency snapshot, balance      | `GET /finance/ledger/:id`                                    | Finance › Ledger (selected row)        |
| Customer / employee deposit (Cash or Bank; ETB, DJF, USD)      | `POST /finance/deposits`                                     | New deposit, header Create › Deposit   |
| Customer / employee expense with PDF invoice                   | `POST /finance/expenses`                                     | New expense, header Create › Expense   |
| Transaction detail with document, balance impact, audit trail  | `GET /finance/ledger/:id`, `…/document/content`              | Finance › Ledger › FTX-000001          |
| Reversal with preview, typed confirmation                      | `POST /finance/ledger/:id/reversal`                          | Reverse transaction                    |
| Automatic postings of order charges and operations             | `OrderChargeLedger`, `OperationLedger` ports                 | Ledger (automatic entries)             |
| Invoices: cards, list, selected summary                        | `GET /invoices/overview`, `GET /invoices`                    | Finance › Invoices                     |
| Invoice editor with order prefill and existing-invoice warning | `GET /invoices/draft`, `POST /invoices`                      | New internal invoice, Create › Invoice |
| Invoice detail, payments, cancellation, print and PDF          | `GET /invoices/:id`, `…/payments`, `…/cancellation`, `…/pdf` | Finance › Invoices › INV-000001        |
| Exchange rate history (read-only)                              | `GET /exchange-rates`, `/exchange-rates/current`             | Finance › Exchange rate history        |
| Real balances on customers and employees                       | `PrismaBalanceReader`                                        | Master data › Customers / Employees    |

### Deliberate differences from the templates

- **No drafts** (project lead): no "Save draft", no Draft status or Draft card; the editor's
  invoice preview is stamped "NOT ISSUED" and the number is allocated on issue.
- **Brand**: "Sora General" on screens; the invoice PDF prints the company profile (name, address,
  telephone, TIN, primary bank account), never the templates' sample name.
- **Invoice lines are USD only** (ADR 0009), so the per-line currency drop-down is a fixed "USD".
- **"Employee Service Charge expenses do not reduce the employee balance"** (expense template) is
  replaced by a note that operations an employee pays post automatically: the Service Charge is a
  company charge, not an expense type (ADR 0005).
- **Document preview**: images preview inline; PDFs open or download through the API (the API's
  sandbox policy keeps PDFs out of embedded frames).
- Shared look kept from Phases 3–6: dates as "6 Dec 2026", 10 rows per page, date range button,
  amounts rounded to cents for display (database precision is 4 decimals).

## Rules and where they are enforced

| Rule                                                                            | Service / API                                      | Database                                                |
| ------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------- |
| Entries never change; no delete route                                           | `LedgerWriter` (insert only)                       | `ledger_transactions_check_write`, privileges revoked   |
| Rate snapshot and exact USD conversion                                          | `requireRate`, `toUsd`                             | `ledger_transactions_rate_chk`, `…_amount_usd_chk`      |
| What each kind of entry carries                                                 | contracts, `LedgerService`, `LedgerPostingService` | `ledger_transactions_shape_chk`                         |
| Expense needs a PDF invoice                                                     | `validateAttachment` (signature bytes)             | deferred `ledger_transactions_require_invoice`          |
| Reversal: once, same amounts, opposite direction, manual only                   | `LedgerService.reverse`, `reversalRefusal`         | trigger + unique `reverses_id`                          |
| Order charges follow the order (and its customer)                               | `LedgerPostingService.syncOrderCharges`            | trigger checks line in force and customer               |
| Operation corrections post the USD difference                                   | `LedgerPostingService.postCorrection`              | trigger checks operation, rate and account              |
| Numbers FTX- / INV- / PMT-, never reused                                        | `allocateSequence`                                 | `finance_counters`, number checks                       |
| Invoice total = lines; paid = unreversed payments; status (settled to the cent) | `InvoiceService`, `refreshInvoicePaid`             | `invoices_status_chk`, deferred `invoices_check_totals` |
| Cancel only without payments; cancelled is final                                | `InvoiceService.cancel`                            | `invoices_check_write`, `invoice_payments_check_write`  |
| Duplicate submissions                                                           | `IdempotencyStore`                                 | `idempotency_keys`                                      |

Concurrency: every posting takes the ledger counter row, so postings are serialised and "balance
before / after" follows commit order; two reversals of one entry end in one 200 and one 409;
payments and cancellation of an invoice are serialised by its row lock.

## Permissions added

`finance.view`, `finance.post`, `finance.reverse` (elevated), `invoices.view`, `invoices.manage`
and `invoices.pay`. `db:sync` grants them to the Admin department only (ADR 0009); grant them to
Finance on User roles.

## Audit events added

`ledger.posted`, `ledger.reversal.posted`, `ledger.reversed`, `invoice.issued`,
`invoice.payment.recorded`, `invoice.payment.reversed`, `invoice.cancelled`,
`invoice.pdf.generated`.

## Other changes

- **Multipart parts limit** (`src/http/multipart.ts`): busboy reports its parts limit when the
  count _reaches_ the limit, so a request with exactly the expected parts was refused with 413
  (for example an operation posted with all four documents). One spare part is now allowed; only a
  part beyond the expected ones fails.
- Customer and employee balances on the master-data screens come from the ledger.

## Configuration

- `ENABLED_MODULES` must include `finance` (with `master-data`, `orders` and `operations`). While
  it is off, `/finance` and `/invoices` answer 404 and Finance is shown disabled. Automatic
  postings of order charges and operations happen whether or not the module is on, so balances
  are complete when it is switched on.

## Verification performed

- Contracts 68, API 114 and web 85 unit tests pass (new: decimal arithmetic, request rules,
  conversion, type labels, reversibility, invoice status, attachment signatures, invoice PDF,
  display rounding, navigation).
- `pnpm test:integration`: all suites pass, 18 of them new for finance: module flag and each
  permission; ETB deposit with rate snapshot unchanged by a later rate; USD cash deposit with PNG
  receipt and download; bank reference, future date and fake file type refused; Idempotency-Key
  replay and reuse; expense PDF required, order of another customer and foreign operation refused;
  order charges posted and moved on a customer change; operation posted to customer and Paid-by
  employee, corrections up and down as adjustments; reversal (wrong confirmation, early date, once,
  reversal of a reversal and of automatic entries refused), concurrent reversals; invoice prefill,
  issue without balance change, partial ETB payment, overpayment to credit, payment reversal
  reopening the invoice, PDF; cancellation; balances reconcile to the ledger; UPDATE / DELETE
  refused by the database.
- Migration applied to a database with existing orders and operations: every charge in force and
  every operation (customer and employee) back-posted with consecutive numbers.
- Browser check on the throwaway `lcs_test` database (desktop 1490 px and phone 375 px): ledger
  cards and list, selected transaction; new expense with validation, PDF and negative-balance
  warning; transaction detail; reversal; invoices workspace; editor with order prefill and warning;
  issue and cancel; payment in ETB with overpayment; invoice PDF; exchange rate history.

## Before the client demonstration

1. `pnpm install`, then `pnpm db:migrate:deploy` and `pnpm db:sync` on the target database.
2. Add `finance` to `ENABLED_MODULES`.
3. Grant the finance and invoice permissions to Finance on User roles (and `finance.reverse` only
   to supervisors).
4. Record current ETB and DJF rates; prepare a customer with an order and an operation so the
   automatic postings, a deposit, an expense, an invoice and a payment can be reconciled by hand.
