# ADR 0015 – An order's costs on its invoices

- Status: accepted (client meeting of 2026-12-22, answers from the project lead on 2026-12-30)
- Date: 2026-12-30
- Amends: ADR 0009 (invoice lines, invoice scope, reversal of expenses)

## Context

An invoice draft listed the order's charges and operations again even when an earlier invoice billed
them, left out Finance expenses, and let the user change every amount. The client pays costs over
several weeks and wants them to collect on the file's invoice, each cost once, at what was paid.

## Decisions

The first four rows are the project lead's answers to the questions raised before building.

| Topic                 | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Where it is enforced                                                         |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Already invoiced      | A **charge** is matched by order, customer and charge **kind**, because a recalculation creates a new id. An **operation** or **Finance expense** is matched by its id. Cancelled invoices do not count. An invoiced cost is not offered again                                                                                                                                                                                                           | `orderCosts` (`GET /invoices/draft`)                                         |
| Changed afterwards    | **Warn only; an issued invoice never changes.** Another amount: the old amount, new amount and invoice number are shown. A charge the order no longer has: the invoice bills a charge that no longer applies. A kind never invoiced is offered as new. An order moved to another customer: its charges are offered to the new customer, with a warning about the old customer's invoice. To bill a new amount, the invoice is cancelled and issued again | `orderCosts` (`issue`: `AMOUNT_CHANGED`, `NOT_APPLICABLE`, `OTHER_CUSTOMER`) |
| Amounts are locked    | Quantity, price and amount of a line that bills a cost come **from the ledger**; the API refuses a different one and asks to refresh the costs. The description can be edited and the line removed; a removed cost stays listed as not yet invoiced. Lines typed by hand are as before. Existing invoices keep their amounts                                                                                                                             | `billedCosts`; trigger `invoice_lines_check_write`                           |
| Reversing an expense  | **Refused while the expense is on an invoice that is not cancelled**, naming the invoice. Allowed again once it is cancelled                                                                                                                                                                                                                                                                                                                             | `LedgerService.reverse`; trigger `ledger_transactions_check_invoiced`        |
| Lines per invoice     | **At most 200** (was 50). With more costs, the first 200 are filled in and the rest are listed as not yet invoiced                                                                                                                                                                                                                                                                                                                                       | `MAX_INVOICE_LINES`; `invoice_lines_line_number_chk`                         |
| Finance expenses      | Billed when posted to the order's **customer** for the **order**, not reversed and **not linked to an operation**. The line keeps the ledger entry                                                                                                                                                                                                                                                                                                       | `orderCosts`; `invoice_lines_source_chk`, `invoice_lines_check_write`        |
| What a cost line says | The expense type's name, and under it the supplier reference and "3 × 3,000 DJF", both **stored on the line**. The operation's number is a link on screen and is not printed. The expense's internal remark is not shown                                                                                                                                                                                                                                 | `invoice_lines` (`supplier_reference`, `cost_quantity`, `unit_cost_djf`)     |
| Quantity 1            | A cost paid in local currency is billed as **quantity 1 at its exact USD amount**. Three times a rounded unit price can miss the ledger's amount by cents: 3 × 3,000 DJF at 177.70 is USD 50.65, but 3 × USD 16.88 is USD 50.64                                                                                                                                                                                                                          | `orderCosts`; trigger `invoice_lines_check_write`                            |

## Two users at once

The check runs again in the transaction that issues, with the order locked. Everything that could
cross it takes the same lock first:

| Action                             | Lock on the order                                                  |
| ---------------------------------- | ------------------------------------------------------------------ |
| Issue an invoice                   | `FOR UPDATE`                                                       |
| Change or recalculate the order    | `FOR UPDATE` (as before)                                           |
| Reverse a customer's order expense | `FOR UPDATE`                                                       |
| Correct an operation               | `FOR SHARE`, before the operation's own lock (it took none before) |

There is no unique index: invoices issued before this change may share a cost, and those stay valid.

## Consequences

- Issuing an invoice still posts nothing to the ledger, and payments work as in ADR 0009.
- `GET /invoices/draft` is also open to `invoices.view`, because the order's page shows the costs not
  yet invoiced to those users. It shows nothing that an issued invoice would not.
- In draft and invoice responses a line's `operationId` is replaced by `operation` (id and File Number);
  the web app and the API are therefore deployed together.
- A Finance expense linked to an operation is not billed on its own. If such an expense is an extra
  cost for the customer, it has to be typed as a line by hand.
- An expense paid in ETB or USD has no DJF detail on its line, and a Finance expense has no supplier
  reference, because neither is recorded.
- An operation corrected after it was invoiced stays on the ledger at the new amount; the difference
  is not on any invoice until the invoice is cancelled and issued again.
