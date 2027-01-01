# ADR 0014 – Cost details of operations

- Status: accepted (client meeting of 2026-12-22, answers from the project lead up to 2026-12-29)
- Date: 2026-12-29
- Amends: ADR 0007 (operation fields and corrections)

## Context

An operation held one DJF amount. The client works with a unit price times a quantity, needs the
supplier's invoice number to ask for another copy when an invoice is lost, and wants to see who
received the money.

## Decisions

| Topic                  | Decision                                                                                                                                                                 | Where it is enforced                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Supplier reference     | **Required on new operations**, at most 100 characters. Operations posted before this change stay without one and show "—"                                               | `CreateOperationRequestSchema`; trigger `operations_check_write`                                 |
| Repeated reference     | **A warning, never a refusal.** Any operation with the same reference counts, ignoring letter case; the forms name up to 5                                               | `GET /operations/reference-matches`                                                              |
| Paid to                | **Optional free text** with suggestions from the operations' current values; no master list                                                                              | `GET /operations/paid-to-suggestions`                                                            |
| Quantity and unit cost | **The API calculates the amount**: quantity (4 decimals) × unit cost (DJF, cents), rounded half up to cents (ADR 0013). A request that sends an amount is refused        | `operationAmount`; `operations_amount_product_chk`, `operation_versions_amount_product_chk`      |
| Corrections            | May also change the four cost details. The ledger gets the difference only when the **amount** changes; a new reference, payee or split of the same amount posts nothing | `OperationService.correct`; `operations_check_consistency` compares them with the latest version |
| Removing a reference   | A correction may change a reference but **not remove it**. An old operation without one can still be corrected without adding it                                         | `OperationService.correct`; trigger `operations_check_write`                                     |
| Existing operations    | Every operation and version becomes **quantity 1 at a unit cost equal to its amount**. No amount, ledger entry or balance changes                                        | migration `20261229120000_operation_cost_details`                                                |

## Consequences

- `amountDjf` is no longer accepted by `POST /operations`, corrections, `conversion` and
  `correction-preview`; they take `quantity` and `unitCostDjf`. Responses still return `amountDjf`.
- The migration fills the new columns by rewriting the tables (`ALTER COLUMN … TYPE … USING`), which
  fires no row trigger, so the append-only rules stay switched on.
- An amount worth less than USD 0.01 is refused with a message on the unit cost; the ledger never
  accepted it.
- The PDF Invoice Attachment stays required and a Completed order still takes no operations.
