# Phase 6 – Waybill management: delivery notes

Implementation plan scope: selection of incomplete orders; only containers not yet waybilled;
bulk quantity handling; driver, vehicle, date, checkpoint and destination; Galafi or Dewele
inspection; weight, tariffs, goods and quantity; prevention of over-allocation; Partially Shipped
and Completed status calculation; waybill PDF generation, printing and downloading; correction and
reprint audit history.

Rules confirmed on 2026-12-11 are in [ADR 0008](../decisions/0008-phase-6-waybill-rules.md): no
drafts (commit = create), orders from Processing on, one or more containers per waybill, bulk
allocated in the order's own unit, USD tariffs, free-text places with suggestions, shipment totals
lock once shipped, reopening only by reversal, corrections change the details only.

## Delivered

| Item                                                        | API                                                     | Screen                                      |
| ----------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------- |
| Waybills workspace with search, filters, date range, sort   | `GET /waybills`                                         | Waybills                                    |
| Selected waybill: allocation, journey, status effect        | `GET /waybills/:id`                                     | Waybills (selected row)                     |
| Order picker (orders awaiting shipment) and allocation step | `GET /waybills/order-options`, `/order-options/:id`     | Waybills › New waybill, header Create       |
| Commit a container or bulk waybill                          | `POST /waybills` (Idempotency-Key)                      | New waybill (review & commit)               |
| Place suggestions for checkpoint / final destination        | `GET /waybills/place-suggestions`                       | New waybill                                 |
| Detail: document preview, status effect, history, actions   | `GET /waybills/:id`                                     | Waybills › WB-000001                        |
| Print / download (issue and reprints with reason)           | `POST /waybills/:id/outputs` (returns the PDF)          | Detail, workspace summary, Reprint tab      |
| Correction (new revision)                                   | `POST /waybills/:id/corrections`                        | Correct & reissue › Correction              |
| Reversal with impact preview                                | `GET /waybills/:id/reversal-preview`, `POST …/reversal` | Correct & reissue › Reverse waybill         |
| Orders: shipped progress, container waybill, totals locks   | `GET /orders/:id`, `PUT /orders/:id`                    | Order detail (Waybills section), order form |
| Navigation                                                  | —                                                       | Main menu, mobile bar, Create › Waybill     |

### Screens (approved Waybill templates, 2026-12-11)

- **Workspace**: header with New waybill; search (waybill, B/L, driver, vehicle, container),
  Filters (shipment type, status), date range and sort; columns Waybill No., Order / Customer,
  Allocation, Driver / Vehicle, Waybill Date, Status, PDF, Created By. Tablet and phone merge
  columns as in the templates. Selecting a row shows the allocation summary, journey details and
  status effect, with View waybill, Download PDF and View audit history.
- **New waybill**: three steps (Select order, Allocation, Review & commit); the order picker
  offers only orders from Processing to Partially Shipped; the cargo strip shows planned / shipped
  / remaining. Container orders list only containers not yet on a committed waybill, with "Selected
  n of m" and "After commit"; planned containers without a number are pointed out. Bulk orders get
  the quantity box, the progress bar (previously shipped, this waybill, remaining) and the live
  "within the remaining" check. Waybill details as in the templates; Weight defaults to the
  selected containers' weight (or MT × 1000 kg) until typed over; Description of Goods defaults to
  the order's goods; Quantity is derived from the allocation. The summary strip shows the
  over-allocation check, the status effect and what remains. Commit opens the review dialog.
- **Detail**: Print, Download PDF, Correct waybill and More (reprint, reverse, audit, waybills of
  the order); facts row; the waybill as its PDF prints it, with a revision selector; status effect
  (and reversal effect); history from the waybill's records; controlled actions.
- **Correct & reissue**: Correction / Reprint only / Reverse waybill tabs, each shown only with
  its permission; correction table (original and corrected values, changes marked), locked
  allocation, revision result, status impact, audit preview, "Print after creation"; reprint with
  revision, reason (required for a reprint), print or download, preview, reprint count; reversal
  with reason, permission strip, impact preview from the API, audit preview, typed confirmation and
  "I understand" checkbox.

### Deliberate differences from the templates

- **No drafts** (project lead): no "Save draft", no Draft status or "Not generated" PDF state.
- **Brand**: "Sora General Logistics Control System" on screens and PDFs, not the templates'
  sample name.
- **Checkpoint / Final Destination** are text boxes with suggestions from earlier waybills (no
  master list exists).
- **Quantity** is shown read-only, derived from the allocation, instead of a drop-down.
- **PDF preview** on the detail page is an on-screen rendering of the same content (viewing is not
  a copy); the real PDF is produced by Print / Download, which are recorded.
- **Printer and copies** (reprint template) are chosen in the browser's print dialog; "Print now"
  / "Download another copy" became one choice. The correction template's "Generate corrected PDF"
  and "Mark previous PDF as superseded" are always true, so they are stated, not offered.
- **QR code**: only the Code 128 barcode of the waybill number is printed (the stable identifier
  of WB 05); the templates' QR code had no defined content.
- Shared look kept from Phases 3–5: dates as "6 Dec 2026", 10 rows per page, date range button.

## Rules and where they are enforced

| Rule                                                        | Service / API                                               | Database                                               |
| ----------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------ |
| Orders from Processing to Partially Shipped take waybills   | `acceptsWaybills` (order locked FOR UPDATE)                 | `waybills_check_write`, `waybills_status_effect_chk`   |
| Only available containers of the order; never twice         | `containerLines`                                            | `waybill_lines_check_write`, partial unique index      |
| No over-allocation (bulk and containers), under concurrency | `bulkLine`, order row lock                                  | deferred `orders_check_shipment`                       |
| Status follows the committed waybills                       | `shipmentStatus`, `OrderProgress.applyShipmentStatus`       | `orders_check_write`, deferred `orders_check_shipment` |
| Number WB-000001…, never reused                             | `allocateWaybillSequence`                                   | `waybill_counters`, `waybills_number_chk`              |
| Return tariff exactly for containers                        | contract, `correct`                                         | `waybills_tariffs_chk`                                 |
| Corrections: details only, next revision with reason        | `WaybillService.correct` (version checked)                  | `waybills_check_write`, append-only revisions          |
| Reversal: reason, confirmation, final, releases lines       | `WaybillService.reverse`                                    | `waybills_reversal_chk`, deferred consistency          |
| Reprints need a reason; copies numbered per revision        | `WaybillService.output`                                     | `waybill_outputs_reason_chk`, `…_check_write`          |
| Shipped orders' totals and waybilled containers locked      | `assertShipmentTotalsKept`, `assertWaybilledContainersKept` | `orders_check_write`, `order_containers_check_write`   |
| Duplicate submissions                                       | `IdempotencyStore`                                          | `idempotency_keys` primary key                         |

Concurrency: waybills of one order are serialised by the order row lock; two waybills for the last
bulk quantity end in one 201 and one 422; corrections and reversals of a stale version answer
`VERSION_CONFLICT`; copies of a waybill are serialised by its row lock (consecutive copy numbers).

## Permissions added

`waybills.view`, `waybills.manage`, `waybills.correct` and `waybills.reverse` (elevated).
`db:sync` grants them to the Admin department only; on User roles, grant `waybills.view` /
`waybills.manage` to Operation and `waybills.view` to Finance as spec section 4.1 suggests, and
`waybills.correct` / `waybills.reverse` to the supervisors who may correct or reverse.

## Audit events added

- `waybill.created` – number, allocation, every detail, containers, shipped before / after, order
  status before / after
- `waybill.corrected` – changed details (from / to), reason, revision
- `waybill.reversed` – reason, released quantity, order status before / after
- `waybill.printed`, `waybill.downloaded` – revision, copy number, reprint flag, reason, marking
- `order.status.changed` – each status step caused by a waybill, with the waybill number

## Configuration

- `ENABLED_MODULES` must include `waybills` (with `master-data`, `orders` and `operations`). While
  it is off, `/waybills` answers 404, the permissions are removed from sessions, and the web app
  shows Waybills disabled and hides Create › Waybill.
- New dependency: `pdfkit` (PDF rendering, standard fonts only) in the API.

## Verification performed

- Contracts 58, API 103 and web 79 unit tests pass (new: shipment arithmetic, request rules,
  Code 128 table and check symbol, PDF rendering and page breaks, transitions, edit rules,
  navigation, allocation preview, history, request building, file names).
- `pnpm test:integration`: 115 tests against PostgreSQL pass, 17 of them new for waybills:
  module flag and each permission; container orders shipped one container at a time and several
  at once; foreign, waybilled and unrecorded containers; return tariff and future dates; bulk
  partial, over-allocation (exact to 0.0001) and completion; two concurrent waybills for the last
  quantity; Idempotency-Key replay and reuse; corrections (no change, version conflict, audit
  diff); issue / reprint copies with reasons and superseded marking; reversals from Completed and
  Partially Shipped back to Processing or Goods in Freezone; reversal refused when a container is
  on another open order; totals and container locks (API and database); list filters and search;
  database triggers directly. Earlier tests that forced Completed now complete orders with a real
  waybill (`shipWholeOrder` helper), because the database refuses a status the waybills do not
  support.
- Browser check on the throwaway `lcs_test` database (desktop 1490 px and mobile 375 px):
  workspace and selected summary; server PDF opened in the viewer; new container waybill
  (validation, review, commit → Completed); correction to revision 2; reversal with preview
  (Completed → Partially Shipped, container available again); reprint tab; bulk allocation bar and
  over-allocation message; order detail Waybills section and status history; order form locks;
  phone layouts of the workspace, new waybill and detail. No console errors from the new screens.

## Before the client demonstration

1. `pnpm install`, then `pnpm db:migrate:deploy` and `pnpm db:sync` on the target database.
2. Add `waybills` to `ENABLED_MODULES` (with `master-data`, `orders` and `operations`).
3. Grant the waybill permissions on User roles (see above).
4. Prepare orders that have reached Processing (post an operation) and record their containers,
   so both container and bulk waybills can be shown, partially and completely.
