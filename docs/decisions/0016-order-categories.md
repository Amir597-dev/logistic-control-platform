# ADR 0016 – Order categories

- Status: accepted (client meeting of 2026-12-22, answers from the project lead on 2026-12-28 and 2026-12-30)
- Date: 2026-12-30
- Amends: ADR 0006 (what an order records and what may change)

## Context

Every file of the client is local, import, export, multimodal or transport, and staff need to tell them
apart. The system only knew Direct or Free Zone Shipment, which is chosen on each operation.

## Decisions

| Topic             | Decision                                                                                                                                                                        | Where it is enforced                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Categories        | Local (LOC), Import (IMP), Multimodal (ATD), Export (EXP) and Transport (TR), on the **order**                                                                                  | `order_category` enum; `ORDER_CATEGORIES`                                      |
| New orders        | A category is **required**                                                                                                                                                      | `CreateOrderRequestSchema`; trigger `orders_check_write`                       |
| Existing orders   | Stay empty and show **"Not set"**. They can still be edited and saved without one. A Completed order without a category stays "Not set" and opens, prints and reports as before | `UpdateOrderRequestSchema` (`null`)                                            |
| Changing it       | Until the order is Completed. Once set, a category can be **changed, not cleared**                                                                                              | `OrderService.update`; trigger `orders_check_write`                            |
| Multimodal fields | ATD/RTA Operation and ESL Operation: optional text, up to 100 characters                                                                                                        | `orders_atd_rta_operation_chk`, `orders_esl_operation_chk`                     |
| Partial Shipment  | Export only and **optional**: Yes, No or "Not set". No answer is preselected. "Not set" is stored as empty, never as No                                                         | `partial_shipment` is a nullable boolean                                       |
| Other categories  | A field is shown only for its category and refused for every other, also when the answer is No                                                                                  | `misplacedCategoryFields` (contract and service); `orders_category_fields_chk` |
| Category changes  | If the old category's fields have values, the form **warns before saving**, then they are cleared. The old values stay in the order's audit history                             | Order form; `order.updated` audit event                                        |
| Filter            | The five categories and then "Not set" (`NOT_SET`), several at once, together with every other filter and the status                                                            | `GET /orders?category=`                                                        |

## Still open

Question B3 of the client requests, whether any category field must be filled in, is **still open with
the client**. Partial Shipment is optional until it is answered and **may become required later**. It can
then be required on new entries without changing older orders, because "not answered" is stored apart
from No.

## Consequences

- Direct or Free Zone Shipment on operations is unchanged and independent of the category.
- An API client that changes the category is not warned: fields it leaves out are cleared, and the audit
  history keeps them.
- `POST /orders` and `PUT /orders/:id` now need `category`, so the migration, the API and the web app are
  deployed together.
- Reports do not show the category. Container Status, Additional Services and a file number that
  contains the category wait for the client's answers.
