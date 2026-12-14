-- Phase 7 follow-up: invoices settle at cent precision (ADR 0009).
--
-- Operation lines are converted from ETB or DJF to USD at four decimals (an
-- operation of USD 5.6148), while payments are made in cents. An invoice paid
-- to the cent could then stay Partially Paid with less than a cent
-- outstanding, which nobody can pay. An invoice is now Paid once what remains
-- rounds to USD 0.00 or less; the stored amounts are unchanged.

ALTER TABLE "invoices" DROP CONSTRAINT "invoices_status_chk";

-- Invoices already paid to the cent become Paid (each change increases the
-- version, as the invoices_check_write trigger requires).
UPDATE "invoices"
SET "status" = 'PAID', "version" = "version" + 1, "updated_at" = CURRENT_TIMESTAMP
WHERE "status" = 'PARTIALLY_PAID' AND round("total_usd" - "paid_usd", 2) <= 0;

ALTER TABLE "invoices"
    -- The status follows the posted payments at cent precision; overpayment
    -- leaves the invoice Paid (ADR 0009).
    ADD CONSTRAINT "invoices_status_chk" CHECK (
        ("status" = 'ISSUED' AND "paid_usd" = 0)
        OR ("status" = 'PARTIALLY_PAID' AND "paid_usd" > 0 AND round("total_usd" - "paid_usd", 2) > 0)
        OR ("status" = 'PAID' AND "paid_usd" > 0 AND round("total_usd" - "paid_usd", 2) <= 0)
        OR ("status" = 'CANCELLED' AND "paid_usd" = 0)
    );
