# Phase 4 – Order management: delivery notes

Implementation plan scope: manually entered unique Bill of Lading / Order Number; customer and
agent selection; order date, goods description and remarks; bulk or container shipment; bulk
quantity and weight; planned 20-foot and 40-foot containers; individual container numbers, seal
numbers and weights; default Pending status; order list and detail page; default order charges
(File Cost USD 30 per order, USD 250 per 20-foot and USD 400 per 40-foot container, USD 6 per bulk
ton).

Rules confirmed on 2026-12-09 are in [ADR 0006](../decisions/0006-phase-4-order-rules.md).

## Delivered

| Item                                     | API                                                     | Screen                                               |
| ---------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------- |
| Order list: status tabs, search, filters | `GET /orders`                                           | Orders                                               |
| Order summary beside / below the list    | `GET /orders/:id`                                       | Orders (selected row)                                |
| Create order (bulk or container)         | `POST /orders`                                          | Orders › New order, header Create                    |
| Order detail                             | `GET /orders/:id`                                       | Orders › BL-…                                        |
| Edit order, version-conflict review      | `PUT /orders/:id`                                       | Orders › BL-… › Edit                                 |
| Duplicate B/L warning while typing       | `GET /orders/number-availability`                       | New / Edit order                                     |
| Automatic charges preview                | `GET /orders/charge-preview`                            | New / Edit order                                     |
| Customer and agent combo boxes           | `GET /orders/customer-options`, `/orders/agent-options` | New / Edit order, list Agent filter                  |
| Customers and agents with open orders    | existing archive endpoints refuse (409)                 | Master data › Customers, Agents                      |
| Navigation                               | —                                                       | Main menu, mobile bar, Create, dashboard "New order" |

### Screens (approved Order templates, 2026-12-08)

- **List**: status tabs (All, Pending, Processing, Goods in Freezone, Partially Shipped,
  Completed), date range, search over B/L, goods, customer, agent and container numbers, a
  Filters panel (agent, shipment type), sort (order date, order number, recently created),
  pagination. Desktop shows Planned / Shipped / Remaining; tablet a shorter table with the
  selected order's summary beside it; phones B/L + customer, shipment, progress bar, status and
  date. Everything lives in the URL (`status`, `search`, `agentId`, `shipmentType`, `from`, `to`,
  `sort`, `page`, `selected`).
- **New / Edit order**: Order details, Parties (searchable combo boxes), Shipment with the
  Bulk / Container switch, Bulk details or Container plan (− n + steppers) with one Container
  details row per planned container (rows left empty are recorded later). The right column shows
  the order summary, the automatic charges calculated by the API with the rates of the order date,
  and a validation checklist; phones show "n errors must be fixed" instead. The form validates
  with the same Zod contract as the API. Locked fields (order number, customer, shipment type once
  not Pending) show a lock and a reason. Leaving with unsaved changes asks first.
- **Version conflict** (ORD 09): saving over a newer version shows "This order was updated by … at
  …" with **Review latest** (loads the saved values to re-apply your change) and **Discard my
  changes**, plus server version / your version / changed by in the right column.
- **Detail**: order information, shipment progress, container details, automatic charges,
  status history and Edit. A Completed order shows the locked banner and a disabled Edit.
  After saving, the detail page confirms "Order … was created / saved".

Not in this phase (by decision): the **Reopen completed order** panel (Phase 6, ADR 0006);
shipped quantities and waybill numbers (Phase 6) show as 0 / "—" / "Not shipped".

### Deliberate differences from the templates (reviewed 2026-12-09)

- **Status stepper** shows Pending → Processing → Goods in Freezone → Completed (plus Partially
  Shipped when the order went through it). The template's three steps skip Goods in Freezone,
  which contradicts the state machine and the template's own status history.
- **Reopen**: the "Reopen completed order" panel, its text "Reopening requires a reason and
  elevated permission" and "Open full details to request an authorized reopen" are left out until
  Phase 6 builds reopening (ADR 0006); the locked banner and note remain.
- **B/L No. on Edit** is editable while Pending (template shows it locked); ADR 0006.
- **Weight unit** is shown as a fixed "ton" (template shows a drop-down with a single option);
  ADR 0006.
- **Charge wording** is "File Cost" and "Service Charge · 2 × 20 ft at USD 250" everywhere; the
  templates mix "File cost", "Container service", "Bulk service" and "1 × 40 ft service".
- **Agent and Shipment type** filters stay in the Filters panel, not separate toolbar buttons
  (decision 2026-12-09). A **date range** button is also kept on phones.
- **Phone container rows** use two fields per line instead of four, which are too narrow to read
  at 360–375 px.
- **Shared look kept from Phase 3** for consistency across lists and forms: dates as "9 Dec 2026"
  (templates "09 Dec 2026"), 10 rows per page by default (template 25), icon-only previous / next
  page buttons, the sliders icon on Filters (template funnel), the native date input, and input
  heights and label sizes of the design system.
- **Added**: Created / Last changed on the detail page, "Rows left empty can be completed later",
  the rate note under the charges, and a close (×) button on the list's order summary.

## Rules and where they are enforced

Every rule is checked by the API service and again by the database:

| Rule                                                       | Service                                  | Database                                             |
| ---------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------- |
| Unique order number (ORD 01)                               | `assertOrderNumberAvailable`             | `orders_order_number_key`                            |
| Active customer and agent (ORD 02)                         | `assertActiveParty` (row lock FOR SHARE) | `orders_check_write` (FOR SHARE)                     |
| One detail set per shipment type (ORD 03-04)               | Contract discriminated union             | `orders_shipment_details_chk`                        |
| Containers ≤ plan, no duplicates (ORD 05)                  | Contract refinement                      | Deferred plan triggers, partial unique indexes       |
| Container on one open order                                | `assertContainersAvailable`              | `order_containers_number_open_key`                   |
| State machine (ORD 08)                                     | `ORDER_STATUS_TRANSITIONS`               | `orders_check_write`                                 |
| Stale updates refused (ORD 09)                             | `assertVersion`, row lock FOR UPDATE     | `update … where version`                             |
| Completed locked; identity fields Pending-only (ORD 10)    | `orderEditRules`                         | `orders_check_write`, `order_containers_check_write` |
| Charge = quantity × rate, cents half up (FIN 04; ADR 0013) | `chargeAmount` (decimal.js)              | `order_charges_amount_chk`                           |
| Charges, history, orders never deleted or rewritten        | —                                        | append-only triggers, privileges revoked             |
| No archive of a customer / agent with open orders          | `OpenOrderReader` port                   | `parties_prevent_archive_with_open_orders`           |

Concurrency: two simultaneous orders with the same number, or with the same container, end with
one 201 and one field-level 409 (the losing transaction's unique violation is mapped back to the
field, as in Phase 3).

## Permissions added

`orders.view` (orders, containers, charges, status history) and `orders.manage` (create; update
open orders and their containers). `db:sync` grants them to the Admin department only; grant them
to Operation (both) and Finance (`orders.view`) on the User roles screen, as spec section 4.1
suggests.

## Audit events added

- `order.created` – all fields, containers and the charge lines in the metadata
- `order.updated` – changed fields, including the container list
- `order.charges.recalculated` – total before / after, superseded and added lines

## Feature flag

Orders ship behind `ENABLED_MODULES` (`orders`; needs `master-data` too). While it is off, the
`/orders` endpoints answer 404 and are left out of OpenAPI, the permissions are removed from
sessions, and the web app shows Orders disabled ("Available in a later phase") in the main menu
and the mobile bar, and hides the Create › Order entry and the dashboard's New order action.

Also fixed: `/order-charge-rates` was missing from the master-data module guard, so with
`master-data` off it answered 403 instead of 404 (Phase 3 defect).

## Verification performed

- `pnpm verify`: format, lint, architecture check, type checks, unit tests (contracts 35, API 78,
  web 54) pass.
- `pnpm test:integration`: 82 tests against PostgreSQL pass, 26 of them new for orders: bulk and
  container charges, duplicate order numbers (also concurrent), mixed structures, plan overrun,
  duplicate and concurrent containers, reuse after completion, archived / unknown parties, future
  dates, rates by order date, stale versions, charge recalculation and supersession, container
  add / change / swap / remove, Bulk ↔ Container while Pending, Pending-only fields, Completed
  lock, list filters, party options, archive protection, and the database triggers directly.
- `pnpm build`: API and web production builds pass.
- Browser check on the throwaway `lcs_test` database (desktop 1440 px, 800 px, mobile 375 px):
  create a container order through the combo boxes and steppers with the live charge preview;
  duplicate B/L warning; edit with a concurrent change, conflict banner, Review latest, save;
  list with the selected-order summary; mobile list. No console errors besides the expected 409.

## Before the client demonstration

1. `pnpm db:migrate:deploy` and `pnpm db:sync` on the target database.
2. Add `orders` to `ENABLED_MODULES` (with `master-data`).
3. Grant `orders.view` / `orders.manage` to Operation and `orders.view` to Finance on User roles.
4. Have some customers and agents ready; check Admin › Charge rates shows 30 / 250 / 400 / 6.
