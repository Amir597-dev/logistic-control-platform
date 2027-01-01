# ADR 0006 – Phase 4 order rules

- Status: accepted (decisions confirmed with the project lead on 2026-12-09)
- Date: 2026-12-09
- Amended by: ADR 0016 (order categories)

## Context

The client's initial document, the proposal and the technical specification describe orders
(Bill of Lading number, customer, agent, bulk or container shipment, default charges) but leave
several rules open or in conflict. The spec, for example, asks for a "unique container number",
while the same physical container returns on later shipments. Each open rule was put to the
project lead before the Phase 4 schema was created.

## Decisions

| Topic                         | Decision                                                                                                                         | Where it is enforced                                                                                                                                    |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Container number uniqueness   | A container is on at most one **open** (not Completed) order at a time and never twice on one order; reuse after completion      | `order_containers_number_open_key` and `order_containers_order_number_key` partial unique indexes; `order_open` kept in step by triggers; service check |
| Container number format       | Free text: 4–20 letters, digits, dashes or spaces, stored in capitals; the same letters and digits are the same container        | `CONTAINER_NUMBER_PATTERN` and `containerNumberKey` in `@lcs/contracts`; `number_key` column with check constraints                                     |
| Container details on creation | Optional: plan counts are required, container rows may be filled now or later, never more of a size than planned                 | Contract refinement; deferred constraint triggers `order_containers_check_plan` / `orders_check_container_plan`                                         |
| Bulk units                    | Weight always in metric tons (3 decimals, the Service Charge basis); quantity unit from a fixed list: MT, bags, pieces, units    | `bulk_quantity_unit` enum; `orders_shipment_details_chk`                                                                                                |
| B/L / Order Number            | Correctable (audited) while the order is Pending; locked from Processing on                                                      | `orderEditRules`; `orders_check_write` trigger                                                                                                          |
| Shipment type and customer    | Change only while Pending; plan counts, bulk details, agent, date, goods and remarks may change until Completed                  | `orderEditRules`; `orders_check_write` trigger. Customer: File Numbers (Phase 5) carry the customer's initials (ADR 0005)                               |
| Completed orders              | Locked. Reopening (with reason and elevated permission) is built in **Phase 6**, when completion and its target status can occur | `orderEditRules`; `orders_check_write` trigger                                                                                                          |
| Archiving customers / agents  | Neither may be archived while it has an open order                                                                               | `CustomerService` / `AgentService` (row lock, `OpenOrderReader` port); `parties_prevent_archive_with_open_orders` trigger                               |

Also applied, following the specification and ADR 0005:

- The order number is stored trimmed, single-spaced and in capitals (3–50 characters: letters,
  digits and `space . / _ -` inside), unique across all orders (ORD 01).
- The order date cannot be in the future (Africa/Addis_Ababa) and is not before 2000-01-01, the
  date the initial charge rates take effect.
- Charges use the rates in force on the order date. Each charge line keeps its quantity, rate,
  amount and the rate record applied; a recalculation supersedes the lines that changed and adds
  new ones, so every amount ever charged is kept (append-only `order_charges`).
- A container order may plan 0–500 containers of each size, at least one in total.
- Removed containers keep their row (`removed_at`); orders, containers, charges and status
  history are never deleted.

## Consequences

- Phase 5 must, in the transaction that posts the first operation, move the order to Processing
  and write a status-history row (`order_status_changes`); a posted No9 Approved operation moves it
  to Goods in Freezone. The database refuses any other transition.
- Phase 6 decides partially shipped / completed from waybills and builds the reopen action. When
  an order is reopened, its containers become "open" again; if another open order has taken one of
  them meanwhile, the reopen fails with a unique violation that Phase 6 must report clearly.
- Phase 6 must also stop a container that is on a waybill from being removed or renumbered.
- Phase 7 posts the charge lines in force to the customer's ledger; superseded lines become
  reversals there.
