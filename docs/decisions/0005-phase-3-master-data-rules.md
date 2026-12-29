# ADR 0005 – Phase 3 administration and master-data rules

- Status: accepted (decisions confirmed with the project lead on 2026-12-03; File Number
  initials revised on 2026-12-04 and 2026-12-29)
- Date: 2026-12-03

## Context

The client's initial document, the proposal and the technical specification describe the
"New" and "Setup" screens (customer, employee, agent, expense type, user, department, company
detail, rate, user role) but leave several rules open. Each was put to the project lead before
the Phase 3 schema was created, because changing them later would mean migrating data.

## Decisions

| Topic                        | Decision                                                                                                                                                 | Where it is enforced                                                                                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Record codes                 | System-generated, never reused: `CUS-00001`, `EMP-00001`, `AGT-00001`, `EXP-00001`                                                                       | Database sequences and defaults; format check constraints                                                  |
| Customer / employee balance  | Read-only, calculated from posted ledger entries; never typed in                                                                                         | `BalanceReader` port (zero until Phase 7); not in any request schema                                       |
| User and employee department | A user is created from an employee and always has the employee's department; moving the employee moves the account                                       | `UserService.followEmployeeDepartment` (audited); deferred constraint triggers in the database             |
| Exchange rates               | Entered as the client states them, 1 USD = X ETB/DJF; history kept; a correction is a new rate                                                           | `exchange_rates` append-only triggers; rate in force = latest effective date ≤ day, then latest entry      |
| Expense types                | Delivery Order and No9 Approved are protected system types (used by later business rules)                                                                | `system_key` + check constraint + trigger; seeded by `db:sync`                                             |
| File Cost and Service Charge | The company's own fees, not expenses: charged automatically on every order, to the customer only (2026-12-08)                                            | Removed from the system expense types (existing rows archived, audited); `order_charge_rates`              |
| Order charge rates           | USD; File Cost 30 per order; Service Charge 250 per 20-foot, 400 per 40-foot container, 6 per bulk ton                                                   | Seeded by `db:sync`; `charge-rates.view` / `charge-rates.manage` (Admin by default)                        |
| Rate changes                 | A new rate from a chosen date (future allowed); history kept; an order uses the rate in force on its order date                                          | Append-only triggers; rate in force = latest effective date ≤ day, then latest entry                       |
| Charge basis (Phase 4)       | Planned 20/40-foot container quantities; bulk weight in tons to 3 decimals, never rounded; amounts to 4 decimals (cents since ADR 0013)                  | Phase 4 order charges store inputs, rate and amount; corrections add entries                               |
| Expense-type default value   | Always in US dollars (`default_value_usd`; changed from Djiboutian Francs on 2026-12-04)                                                                 | Column name and contract                                                                                   |
| Company bank accounts        | Several accounts, at most one active primary                                                                                                             | Partial unique index; service clears the previous primary                                                  |
| Salary visibility            | Separate permission `employees.salary`; without it salaries are hidden and cannot be sent                                                                | `EmployeeService`; audit redacts salary values                                                             |
| Agent duplicates             | Two active agents may not share a name (ignoring case and repeated spaces)                                                                               | Normalised-name partial unique index + service check                                                       |
| Company profile              | The system owner's company (the logistics company running the system); no File Number initials                                                           | `company_profile` has no initials column                                                                   |
| File Number initials         | Per customer, from the customer's company name: generated by the system, never typed in, 2–5 capital letters (2026-12-29; suggested and editable before) | `customers.initials` check constraint; `initialsCandidates` in `@lcs/contracts`; not in any request schema |
| Initials uniqueness          | Unique across all customers, archived ones included, so a File Number always identifies one customer                                                     | `customers_initials_key` unique index; `CustomerService` picks the first free ones under an advisory lock  |
| Initials already taken       | More letters of the company name (`ST` → `SUT`, `SUTE`), then a letter added at the end; a name without two English letters is refused (2026-12-29)      | `initialsCandidates`                                                                                       |
| Company name corrected       | The initials are generated again from the new name until the first File Number is issued (2026-12-29)                                                    | `CustomerService.update`                                                                                   |
| Initials lock                | Locked once the customer's first File Number is issued (Phase 5 sets `initials_locked_at`)                                                               | `customers_protect_initials` trigger; `CustomerService` keeps locked initials                              |
| File Number sequence         | Six digits per customer: `ST-000001`, `ST-000002` for one customer, `AB-000001` for another (Phase 5)                                                    | Phase 5: one locked counter per customer                                                                   |
| Customer date                | Registration date, defaults to today, editable, never in the future                                                                                      | Contract + `assertNotInFuture` (Africa/Addis_Ababa)                                                        |

Also applied, following the specification's general rules: master data is archived, never
deleted; every write carries the version that was read; every change is audited with
sensitive values (salaries, bank account numbers) redacted.

## Consequences

- Balances will appear automatically when the ledger is delivered; nothing has to be migrated.
- Because rates cannot be edited, historic documents keep the rate that applied to them.
- Bank account numbers are shown in full only to holders of `company.manage`.
- The specification's "company initials" means the customer's company: the File Number of an
  operation carries the initials of the customer whose order it belongs to. Phase 5 must set
  `customers.initials_locked_at` (and increment the customer's `version`) in the same
  transaction that issues a customer's first File Number, so an edit of the customer read
  before then fails with `VERSION_CONFLICT` instead of reaching the trigger.
- Changing an employee's department can be refused by the lock-out protection when that
  employee's account is the last one able to administer users and permissions.
