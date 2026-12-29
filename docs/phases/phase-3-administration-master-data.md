# Phase 3 – Administration and master data: delivery notes

Implementation plan scope: company profile and initials (revised 2026-12-04: the company
profile is the system owner's company, and the File Number initials belong to each customer's
company); the seeded Admin, Operation and
Finance departments plus adding and archiving departments; users, roles and department
permissions; customers, employees and agents; expense types with default values; exchange
rates for ETB, DJF and USD; search, filters, pagination and archive.

## Delivered

| Item                                   | API                                                               | Screen                                  |
| -------------------------------------- | ----------------------------------------------------------------- | --------------------------------------- |
| Company profile (system owner)         | `GET/PUT /company`                                                | Admin › Company                         |
| Company bank accounts                  | `/company/bank-accounts` (+ archive/restore)                      | Admin › Company                         |
| Departments (add, rename, archive)     | `/departments` (+ archive/restore)                                | Admin › Departments                     |
| Department permissions ("User Role")   | `GET /department-permissions`, `PUT /departments/:id/permissions` | Admin › User roles                      |
| Users                                  | `/users` (+ status, reset-password, sign-out, linkable-employees) | Admin › Users                           |
| Audit search (AUD 02)                  | `GET /audit-events`                                               | Admin › Audit log                       |
| Customers (with File Number initials)  | `/customers` (+ archive/restore)                                  | Master data › Customers                 |
| Employees (salary behind a permission) | `/employees` (+ archive/restore)                                  | Master data › Employees                 |
| Agents                                 | `/agents` (+ archive/restore)                                     | Master data › Agents                    |
| Expense types (USD default values)     | `/expense-types` (+ archive/restore)                              | Master data › Expense types             |
| Exchange rates ETB / DJF per USD       | `GET /exchange-rates/current`, `GET/POST /exchange-rates`         | Admin › Exchange rates                  |
| File Cost and Service Charge rates     | `GET /order-charge-rates/current`, `GET/POST /order-charge-rates` | Admin › Charge rates                    |
| Navigation                             | —                                                                 | Main menu, mobile "More", header Create |

USD is the reference currency, so it carries no rate of its own; ETB and DJF rates are stored
as units per 1 USD.

Every list has search, an active / archived / all filter (active by default), sorting on
allow-listed columns and numbered pages of 10, 25, 50 or 100 rows. Archived records stay
visible under "Archived" and can be restored.

### Screen layout (approved list template, 2026-12-04)

- The section header shows the title, a subtitle and the page's action ("New customer",
  "New user", "Record rate"…), with the section tabs below.
- The list comes first: search and filters, the list title with its record count, the table
  and the pagination. On phones the table becomes cards with a "Load more" button.
- The client's entry form opens **above the list** from the New button, a row click or the
  row's ⋯ menu (Edit, Archive / Restore; Disable / Enable for users). After saving a new
  record or an update the form closes and the row is highlighted (new records since 2026-12-29).
- The toolbar has the search box and a **Filters** button whose badge counts the filter
  values in use. Filters open in a centred panel (full screen on phones) with one collapsible row
  per filter, which shows its chosen values and its own **Clear**; a lone filter starts open, and
  lists of more than 8 options have a search box and **Show all**. They apply with **Apply filters**
  (User roles counts the result: "Show 12 permissions"); **Clear all** returns the panel to its
  defaults and shows only when a choice differs from them. Each applied value has its own chip under the toolbar, whose x
  removes only that value; **Clear all** removes them all. Record status (active by default) is in every master-data panel; Users
  filter by several account statuses and departments at once (2026-12-05); so do employees
  (department), charge rates (charge) and the audit log (record type) (2026-12-29).
- The audit log has a date-range button in the top-left corner that opens a calendar (first
  and last day, both included; "All dates" by default), a search over username, action,
  record type and record id, and a panel for username, action, record type and record ID.
  Usernames and actions are searchable lists with several choices (2026-12-29); actions have
  readable names from `packages/contracts/src/audit-actions.ts`, which a new action must be added to.
- Search, filters, page, page size and the open form (`?form=new` or `?form=<id>`) live in
  the URL, so a reload keeps them. Switching record or closing the form asks before discarding
  unsaved changes, and the browser asks before a reload or tab close. Moving to another section
  tab does not ask; changes not saved there are lost.
- Opening the form scrolls to it and moves keyboard focus to its title; closing returns focus
  to the row (or the New button). The record name in each row is a button, so rows open from
  the keyboard as well.
- No Email or Active-orders columns and no Import button (decided 2026-12-04); active orders
  may return with Phase 4.

## Rules and decisions

See [ADR 0005](../decisions/0005-phase-3-master-data-rules.md) for the decisions confirmed on
2026-12-03 and [ADR 0002](../decisions/0002-department-based-permissions.md) for the lock-out
protection. In short:

- codes are generated (`CUS-`, `EMP-`, `AGT-`, `EXP-` + five digits) and never reused;
- balances are read-only and come from the ledger (zero until Phase 7);
- a user always has their employee's department; moving the employee moves the account;
- exchange rates are append-only; the rate in force is the latest effective on or before a day;
- the two system expense types (Delivery Order, No9 Approved) cannot be archived;
- File Cost and the Service Charge are order charges, not expense types (2026-12-08): USD
  rates (30 per order; 250 per 20-foot and 400 per 40-foot container; 6 per bulk ton) kept as
  append-only history with effective dates, future dates allowed. An order uses the rates in
  force on its order date; the automatic charging arrives with orders in Phase 4;
- salaries need `employees.salary`; bank account numbers are masked without `company.manage`;
- each customer has File Number initials (2–5 letters), generated from its company name
  (never typed in since 2026-12-29); they are unique across all customers (archived
  included) and lock once that customer's first File Number is issued (Phase 5). File Numbers
  count per customer: `ST-000001`, `ST-000002`.

## Permissions added

`company.view`, `company.manage`, `customers.view`, `customers.manage`, `employees.view`,
`employees.manage`, `employees.salary`, `agents.view`, `agents.manage`, `expense-types.view`,
`expense-types.manage`, `exchange-rates.view`, `exchange-rates.manage`, `charge-rates.view`,
`charge-rates.manage`. As with every new
code, `db:sync` grants them to the Admin department only; other departments receive them on
the User roles screen.

## Audit events added

- `department.created`, `department.updated`, `department.archived`, `department.restored`,
  `department.permissions.updated`
- `user.created`, `user.updated` (also when the user follows their employee to another
  department, with reason `employee-department-changed`), `user.disabled`, `user.enabled`,
  `user.password.reset`, `user.sessions.revoked`
- `company.created`, `company.updated`
- `bank-account.*`, `customer.*`, `employee.*`, `agent.*`, `expense-type.*`, each with
  `created`, `updated`, `archived` and `restored`
- `exchange-rate.recorded`, `order-charge-rate.recorded`
- `expense-type.archived` written by the migration that retired the File Cost and Service
  Charge system types (no user; the reason is in the metadata)

Salaries and bank account numbers are recorded as `[REDACTED]`.

## Feature flag

Master data ships behind `ENABLED_MODULES` (`master-data`). While it is off, its endpoints
answer 404, they are left out of the OpenAPI document, their permissions are removed from
sessions, and the web app hides the Master data section, the Company, Exchange rates and
Charge rates pages and the matching Create entries. Identity administration (users, departments, user
roles, audit) is always on. The staging stack keeps `identity` only until the client accepts
the phase.

## Verification performed

- `pnpm verify`: format, lint, architecture check, type checks, unit tests (contracts 18, API 63,
  web 24) pass.
- `pnpm test:integration`: 50 tests against PostgreSQL pass, including lock-out protection,
  optimistic concurrency, duplicate-name races, salary hiding, masked account numbers,
  append-only rates, customer initials uniqueness and locking, employee/user department
  consistency, literal `%` and `_` in searches and the module flag.
- `pnpm build`: API and web production builds pass.
- Browser smoke test on a throwaway database (`lcs_test`): first company save and update,
  primary bank account, recording a rate with confirmation, employee with salary, user created
  from the employee with a generated password, disable / enable, self-protection on one's own
  account, User roles save and the lock-out refusal, department create / archive / restore,
  audit search with redacted salary, Create menu at desktop width. No console errors other
  than the expected 409 of the lock-out check.

No end-to-end test framework exists in the repository yet; adding one (for example Playwright
in CI with a seeded database) is a separate decision.

## Before the client demonstration

1. `pnpm db:migrate:deploy` and `pnpm db:sync` on the target database.
2. Add `master-data` to `ENABLED_MODULES` for that environment.
3. Enter the company profile, record the current ETB and DJF rates, then grant
   the new permissions to Operation and Finance on the User roles screen.
