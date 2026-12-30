# ADR 0009 – Phase 7 financial rules

- Status: accepted (decisions confirmed with the project lead on 2026-12-12)
- Date: 2026-12-12
- Amended by: ADR 0015 (order costs on invoices, each once; reversal of invoiced expenses)

## Context

The client's initial document (Deposit menu, Customer and Employee Expense, Operation "Balance
Adjustments"), the proposal ("Financial transaction design"), the technical specification (FIN
01-11, section 5.4, section 19.1) and the Financial workflows templates (2026-12-12) describe
deposits, expenses, balances, internal invoices and payments, but disagree or stay open on several
rules. The client document limits the currency by payment method and lets users edit deposits;
the specification wants an immutable ledger with reversals; the templates show invoice drafts,
a currency per invoice line and leave overpayment "configurable". ADR 0006, 0007 and 0008 left the
ledger effect of order charges, operations and waybill tariffs to this phase. Each open rule was
put to the project lead before the Phase 7 schema was created.

## Decisions

| Topic                     | Decision                                                                                                                                                                                                                                                                                                                              | Where it is enforced                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Automatic postings        | **Order charges and operations post; waybill tariffs do not.** Each order charge line in force debits the order's customer. Each operation debits the customer and its Paid-by employee. Existing order charges and operations are back-posted by the migration                                                                       | `LedgerPostingService` (ports `OrderChargeLedger`, `OperationLedger`); migration section 5              |
| Invoices and balances     | **An invoice is a billing document**: issuing it does not change the balance (the charges and expenses it lists are already posted). Lines are prefilled from the linked order's charges and operations and may be edited or added. **Payments credit the customer's ledger**                                                         | `InvoiceService.create` posts nothing; `InvoiceService.recordPayment` posts `INVOICE_PAYMENT`           |
| Overpayment and lifecycle | **No drafts.** Issued → Partially Paid → Paid. A payment may exceed the outstanding amount: the invoice becomes Paid and the excess stays on the customer's balance as credit. An invoice without posted payments can be cancelled with a reason. A wrong payment is reversed                                                         | `invoice_status` derived from payments; deferred `invoices_check_totals` trigger                        |
| Manual entry rules        | **As in the templates and the specification**: Cash or Bank, in ETB, DJF or USD; a bank reference is required for Bank. Expenses need a PDF invoice; a deposit receipt is optional. Expenses are Order-related (order required, operation optional) or Other, with an Expense Type. Balances may become negative (a warning is shown) | Contracts (`CreateDepositRequestSchema`, `CreateExpenseRequestSchema`); `ledger_transactions_shape_chk` |
| Reversal scope            | **Correct at source.** Automatic entries cannot be reversed from the ledger: an operation correction posts an adjustment for the USD difference (ADR 0007), an order-charge recalculation reverses the superseded lines and posts the new ones. Ledger reversal is for manual deposits, expenses and invoice payments                 | `LedgerService.reverse` (`reversibility`); trigger refuses reversing automatic kinds by hand            |
| Permissions               | **Admin only by default**, as in phases 3–6. `db:sync` grants the new codes to Admin; the administrator grants them to Finance on User roles                                                                                                                                                                                          | Permission catalogue (module `finance`)                                                                 |
| Invoice line currency     | **USD only.** Lines and totals are in US dollars; payments may be in ETB, DJF or USD and are converted to USD with a locked rate snapshot                                                                                                                                                                                             | `CreateInvoiceRequestSchema`; `invoice_lines_amount_chk`                                                |
| Invoice scope             | **Linked order optional; several invoices per order allowed.** The editor warns when the order already has an invoice that is not cancelled                                                                                                                                                                                           | `GET /invoices/draft` (`existingInvoices`)                                                              |

Also applied, following the specification and earlier ADRs:

- **Balance meaning** (client document, "Balance Adjustments" and the Deposit menu): a balance is
  credits minus debits in US dollars. Customer credits: deposits and invoice payments; debits:
  order charges, operation expenses and customer expenses. Employee credits: deposits (cash given
  to the employee); debits: operations the employee paid and employee expenses. Balances are never
  stored: they are summed from the ledger (FIN 05), and each entry shows the balance before and
  after it in posting order.
- **Ledger entries are immutable** (FIN 01, FIN 08): no update or delete route, and the database
  refuses UPDATE, DELETE and TRUNCATE. A reversal is a new entry that references the original,
  copies its account, amount, currency and rate snapshot, has the opposite direction, a reason
  category and an explanation, a date not before the original's, and the original's number typed
  again. An entry is reversed at most once; a reversal is final.
- **Currency and rates** (FIN 03, FIN 11; ADR 0005): ETB and DJF use the rate in force on the
  transaction date (units per 1 USD); USD = amount ÷ rate, rounded half up to 4 decimals (cents since
  ADR 0013) with
  decimal arithmetic. USD entries carry rate 1 and no rate record. The rate and USD value are
  stored with the entry, so a later rate never changes it.
- **Settling invoices at cent precision** (superseded by ADR 0013: amounts are stored in cents and an
  invoice is Paid once paid ≥ total): converted amounts carry 4 decimals (an operation of
  USD 5.6148) while payments are made in cents, so an invoice is Paid once what remains rounds to
  USD 0.00 or less; a sub-cent remainder is shown as neither outstanding nor credit. The stored
  amounts keep 4 decimals (`invoiceStatusFor` in the contracts; `invoices_status_chk`).
- **Automatic entries**: an order charge line is posted on the order date; when the line is
  superseded, or the order's customer changes while Pending, its entry is reversed automatically
  (reason "Source corrected") and the new line is posted. An operation is posted on the operation
  date in DJF with its own rate snapshot; a correction that changes the amount posts an
  adjustment (debit or credit of the USD difference) to the customer and to the Paid-by employee
  on the correction day. Automatic entries are posted by the user whose action caused them.
- **Numbers** are allocated from locked counters in the posting transaction, never skipped or
  reused: `FTX-000001` (ledger), `INV-000001` (invoices), `PMT-000001` (payments).
- **Dates**: transaction, invoice, payment and reversal dates are not in the future
  (Africa/Addis_Ababa) and not before 2000-01-01; a payment is not dated before its invoice.
- **Accounts**: manual entries and invoices need an active customer or employee. A customer
  expense linked to an order needs an order of that customer; a linked operation must belong to the
  order.
- **Attachments**: an expense's invoice must be a PDF; optional receipts and reversal
  attachments may be PDF, JPEG or PNG (signature bytes checked). Files are stored privately under
  random keys, at most `STORAGE_MAX_UPLOAD_MB` each, and downloaded through the API.
- **Duplicate submissions**: posting deposits, expenses, invoices and payments accepts an
  `Idempotency-Key` header (spec 7.5).
- **Permissions**: `finance.view`, `finance.post`, `finance.reverse` (elevated), `invoices.view`,
  `invoices.manage` (issue and cancel) and `invoices.pay`.

## Consequences

- Customer and employee balances on the master-data screens now come from the ledger
  (`PrismaBalanceReader` replaces `ZERO_BALANCES`).
- Phase 8 reports read the ledger: a reversal carries the order, operation and expense type of
  the entry it reverses, so totals by order or employee net out without special cases.
- If the client later wants waybill tariffs on the ledger, they are a new automatic kind posted
  from the committed revision, with corrections and reversals posting adjustments as for
  operations; no existing entry changes.
- Invoice "Save draft" from the templates is not built; an invoice with a mistake and no payments
  is cancelled and issued again.
