# ADR 0008 – Phase 6 waybill rules

- Status: accepted (decisions confirmed with the project lead on 2026-12-11)
- Date: 2026-12-11

## Context

The client's initial document ("Management > Waybill"), the proposal, the technical specification
(WB 01-07, sections 5.1 and 5.2) and the Waybill templates (2026-12-11) describe waybills but
disagree or stay open on several rules. The client document lets any order that is not Completed
take a waybill, while the specification's state machine only moves an order to Partially Shipped
from Goods in Freezone; the templates show drafts, drop-downs for checkpoints and destinations,
USD tariffs and a correction that "cannot increase" the allocation. Each open rule was put to the
project lead before the Phase 6 schema was created.

## Decisions

| Topic                       | Decision                                                                                                                                                                                                      | Where it is enforced                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Lifecycle                   | **No drafts** (project lead, with the request). Creating a waybill commits it; there is no Draft status and no "Save draft"                                                                                   | `POST /waybills`; `waybills_check_write` (a new waybill is committed revision 1)                                 |
| Orders that take waybills   | **Processing, Goods in Freezone and Partially Shipped** (at least one operation posted; a Direct Shipment order without No9 Approved can ship). Pending and Completed orders take none                        | `acceptsWaybills` (order locked FOR UPDATE); `waybills_status_effect_chk`; state machine in `orders_check_write` |
| Containers per waybill      | **One or more** of the order's recorded containers that no committed waybill carries; one line per container                                                                                                  | `CreateWaybillRequestSchema`; `containerLines`; partial unique index `waybill_lines_container_active_key`        |
| Bulk basis                  | **The order's quantity in its own unit** (MT, bags, pieces or units). Completed when the shipped quantity equals the order quantity exactly (spec 5.2); the weight in kg is captured separately               | `shipmentStatus`; `orders_check_shipment` (deferred)                                                             |
| Tariffs                     | **USD only**, at most 2 decimals. The return-container tariff is required for container waybills and refused for bulk ("Not applicable for bulk")                                                             | Contract refinement; `WaybillService.correct`; `waybills_tariffs_chk`                                            |
| Checkpoint and destination  | **Free text with suggestions** from earlier waybills; no new master data                                                                                                                                      | `GET /waybills/place-suggestions`                                                                                |
| Order edits after shipping  | **Shipment totals lock** at the first committed waybill: planned 20 ft / 40 ft counts and the bulk quantity and unit. Containers not yet waybilled may still be recorded or edited                            | `orderEditRules(status, hasShipments)`; `assertShipmentTotalsKept`; `orders_check_write`                         |
| Reopening a Completed order | **Only by reversing a waybill.** The order status always follows the committed waybills; there is no separate "Reopen" action                                                                                 | `WaybillService.reverse`; `orders_check_shipment`                                                                |
| Corrections                 | **Details only**: driver, plate, date, checkpoint, destination, inspection location, weight, tariffs and goods, as the next revision with a reason. The allocation never changes; reverse and reissue instead | `CorrectWaybillRequestSchema`; `waybills_check_write`                                                            |

Also applied, following the specification and earlier ADRs:

- **Waybill numbers** are `WB-` and a six-digit sequence (as in the templates), allocated in the
  committing transaction from one locked counter row, so they are never skipped or reused (WB 01).
- **Status** (spec 5.1, 5.2): shipped = the unreleased lines of the order. Nothing shipped leaves
  the order in its pre-shipment status, part of the requirement makes it Partially Shipped, all of
  it Completed. The pre-shipment status is Goods in Freezone once a No9 Approved operation is
  posted, otherwise Processing. Status changes happen in the waybill's transaction, write a
  status-history row with the waybill number, and increase the order version. A container order
  is complete only when every planned container is recorded and shipped.
- **New transitions**: Processing → Partially Shipped / Completed (waybills from Processing on);
  Completed → Partially Shipped and Partially Shipped → Processing / Goods in Freezone (reversals).
  Completed → Processing / Goods in Freezone stays, now reached by reversing the last waybill.
- **Reversal** needs a reason, the waybill number typed again and the elevated permission
  `waybills.reverse`. It releases the lines (their containers become available), recalculates the
  order and is final. If the order was Completed and one of its containers has meanwhile started
  another open order (ADR 0006 allows reuse after completion), the reversal is refused and the
  preview names the container and order.
- **Containers on a committed waybill** cannot be renumbered, changed or removed (ADR 0006
  consequence); the waybill line keeps the container's number, seal, size and weight as shipped.
- **PDF copies** (WB 05, WB 07): rendered on request from the stored revision (A4, Code 128
  barcode of the number). Every print or download is recorded; the first copy of a revision is
  its issue, every later copy is a reprint and needs a reason. Copies of a superseded revision
  or a reversed waybill carry a diagonal marking. Viewing the waybill on screen makes no copy.
- The **waybill date** is not in the future (Africa/Addis_Ababa) and not before 2000-01-01.
- **Duplicate submissions**: `POST /waybills` accepts an `Idempotency-Key` header (WB 06).
- **Permissions**: `waybills.view` (read, print and download copies), `waybills.manage` (commit),
  `waybills.correct` (corrections) and `waybills.reverse` (elevated). `db:sync` grants them to the
  Admin department; spec 4.1 suggests Operation for view / manage and Finance for view.

## Consequences

- Phase 7 may post the tariffs (USD) to the ledger from the committed revision; a correction or
  reversal then needs the matching ledger adjustment or reversal.
- Reports (Phase 8) read shipped quantities from unreleased waybill lines only.
- The templates' printer selection and copy count are left to the browser's print dialog.
