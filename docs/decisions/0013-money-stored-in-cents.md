# ADR 0013 – Money is stored in whole cents

- Status: accepted (decisions confirmed with the project lead on 2026-12-19)
- Date: 2026-12-19
- Amends: ADR 0005 (rates), ADR 0006 (order charges), ADR 0007 (operations), ADR 0009 (ledger and
  invoices)

## Context

USD amounts were stored with 4 decimals: an ETB or DJF amount divided by its rate, an order
charge of a 3-decimal tonnage times its rate, an invoice line of a quantity times a 4-decimal unit
price. Balances are the sum of ledger entries (FIN 05) and the screens round that sum to cents only
when they show it. A customer shown a balance of USD 535.61 really owed 535.6148; paying the 535.61
shown left a remainder of 0.0048 that nobody can pay. The same applied to employees, invoices and
reports. ADR 0009 worked around it for invoices (Paid once the remainder rounds to USD 0.00) and the
screens hid sub-cent balances, but the stored figures stayed off.

## Decisions

| Topic           | Decision                                                                                                                                                                                                                                                                                                                          | Where                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| What is rounded | Every **money amount** is stored at 2 decimals, `NUMERIC(19,2)`: ledger amount and USD amount; invoice total, amount paid, unit price and line amount; order charge rate and amount; charge rate history; operation DJF and USD amount (and versions); salary; expense type default value; waybill tariffs                        | `schema.prisma`, migration `20261219120000_money_in_cents` |
| Not rounded     | **Exchange rates** keep 8 decimals; **quantities and weights** keep 4 (tons 3). They are not money, and rounding them would change conversions                                                                                                                                                                                    |                                                            |
| When            | **When an amount is calculated, before it is stored**: a conversion is amount ÷ rate rounded to cents; a charge or invoice line is quantity × rate rounded to cents; a total is the sum of rounded lines and is never rounded again. A balance is a sum of cent amounts, so it is always whole cents and nothing is rounded later | `toUsd`, `djfToUsd`, `chargeAmount`, `lineAmount`          |
| Rounding        | **Half up** (0.005 → 0.01; −0.005 → −0.01), as before and as PostgreSQL's `round()` does                                                                                                                                                                                                                                          |                                                            |
| Input           | Salary, expense default value, charge rates and invoice unit prices accept **at most 2 decimals** (was 4); trailing zeros up to 4 decimals ("250.0000") are accepted so values the API sent can be sent back                                                                                                                      | `MoneySchema`, `positiveDecimal`                           |
| Existing data   | **Rounded in the migration**, recomputed from the source rather than from the 4-decimal value (no double rounding): conversions from amount ÷ rate, charges and invoice lines from quantity × rounded rate. Invoice totals, amounts paid and statuses are recomputed from their lines and payments                                | migration `20261219120000_money_in_cents`                  |
| Adjustments     | An operation adjustment is the cent difference between the operation version it posts and what the ledger already held. Re-computed adjustments keep their entry and number; one whose difference is now **USD 0.00** stays as a zero-USD entry (its DJF difference is still real) and may flip direction                         | `ledger_transactions_amounts_chk`                          |
| Invoices        | Paid when **amount paid ≥ total**, Partially Paid when less. The half-cent tolerance of ADR 0009 is removed: amounts are exact cents                                                                                                                                                                                              | `invoiceStatusFor`, `invoices_status_chk`                  |
| API format      | **Unchanged**: money still travels as a 4-decimal string ("535.6100"), so clients and reports need no change; the last two digits are always 00                                                                                                                                                                                   | `moneyToString`                                            |
| Preview         | Before deploying, run `infrastructure/scripts/cent-rounding-preview.sql` against the database: it lists every customer and employee whose **shown** balance will move (by a cent or so, where many sub-cent remainders added up) and changes nothing                                                                              | `docs/operations/deployment.md`                            |

## Consequences

- Paying the balance shown always brings it to exactly USD 0.00, for customers, employees and
  invoices alike.
- Ledger entries, charge lines, rate histories and operation versions are append-only; the
  migration rewrites their amounts once, as the database owner, with their write triggers switched
  off for that one transaction. It then checks that every balance, invoice and operation still
  agrees with its sources and aborts (changing nothing) if any does not. Audit events keep the
  4-decimal values they recorded at the time.
- A shown balance can move by a cent where several sub-cent remainders used to add up; the preview
  lists those accounts so they can be checked before deployment. Take a backup first
  (`docs/operations/backup-and-restore.md`).
- A correction that changes an operation by less than half a cent in USD posts no adjustment, as
  before.
- `isNegativeBalance` on the screens no longer has sub-cent remainders to hide.
