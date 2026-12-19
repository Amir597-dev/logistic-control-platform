-- Money is stored in whole cents (ADR 0013).
--
-- USD amounts were kept at 4 decimals while everything was shown and paid in
-- cents, so paying a balance shown as USD 535.61 (really 535.6148) left
-- 0.0048 behind. Every money amount becomes NUMERIC(19,2), rounded half up
-- when it is calculated. Exchange rates (8 decimals) and quantities and
-- weights (4 decimals) are not money and are unchanged.
--
-- Existing amounts are recomputed from their sources, never by rounding the
-- 4-decimal value again (no double rounding):
--   * conversions: amount ÷ units_per_usd, rounded to cents;
--   * charges and invoice lines: quantity × (rate rounded to cents), rounded
--     to cents; invoice totals are the sum of their lines;
--   * order-charge ledger entries post their (recomputed) charge line;
--   * operation adjustments post the cent difference between the version
--     they bring the ledger to and what it held before;
--   * reversals copy the entry they reverse; invoice amounts paid and
--     statuses follow their payments.
--
-- Ledger entries, invoices and their lines are protected by write triggers;
-- they are switched off for this one transaction (as the owner) and the
-- result is checked against the sources before they are switched back on.
-- Any inconsistency aborts the migration and nothing changes.
--
-- Run infrastructure/scripts/cent-rounding-preview.sql first to list the
-- accounts whose shown balance moves.

-- ---------------------------------------------------------------------------
-- 1. Checks that encode 4-decimal rounding are dropped for the rewrite
-- ---------------------------------------------------------------------------

ALTER TABLE "order_charges" DROP CONSTRAINT "order_charges_amount_chk";
ALTER TABLE "operations" DROP CONSTRAINT "operations_amount_usd_chk";
ALTER TABLE "operation_versions" DROP CONSTRAINT "operation_versions_amount_usd_chk";
ALTER TABLE "ledger_transactions" DROP CONSTRAINT "ledger_transactions_amounts_chk";
ALTER TABLE "ledger_transactions" DROP CONSTRAINT "ledger_transactions_amount_usd_chk";
ALTER TABLE "invoice_lines" DROP CONSTRAINT "invoice_lines_amount_chk";
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_status_chk";

-- ---------------------------------------------------------------------------
-- 2. Columns become NUMERIC(19,2); row-local amounts are recomputed here
--    (ALTER ... TYPE rewrites the table without firing row triggers)
-- ---------------------------------------------------------------------------

ALTER TABLE "employees" ALTER COLUMN "salary_amount" TYPE DECIMAL(19,2) USING round("salary_amount", 2);
ALTER TABLE "expense_types" ALTER COLUMN "default_value_usd" TYPE DECIMAL(19,2) USING round("default_value_usd", 2);
ALTER TABLE "order_charge_rates" ALTER COLUMN "amount_usd" TYPE DECIMAL(19,2) USING round("amount_usd", 2);

ALTER TABLE "order_charges"
    ALTER COLUMN "amount_usd" TYPE DECIMAL(19,2) USING round("quantity" * round("rate_usd", 2), 2),
    ALTER COLUMN "rate_usd" TYPE DECIMAL(19,2) USING round("rate_usd", 2);

ALTER TABLE "operations"
    ALTER COLUMN "amount_usd" TYPE DECIMAL(19,2) USING round("amount_djf" / "units_per_usd", 2),
    ALTER COLUMN "amount_djf" TYPE DECIMAL(19,2) USING round("amount_djf", 2);
ALTER TABLE "operation_versions"
    ALTER COLUMN "amount_usd" TYPE DECIMAL(19,2) USING round("amount_djf" / "units_per_usd", 2),
    ALTER COLUMN "amount_djf" TYPE DECIMAL(19,2) USING round("amount_djf", 2);

ALTER TABLE "waybills"
    ALTER COLUMN "tariff_destination_usd" TYPE DECIMAL(19,2) USING round("tariff_destination_usd", 2),
    ALTER COLUMN "tariff_return_usd" TYPE DECIMAL(19,2) USING round("tariff_return_usd", 2);
ALTER TABLE "waybill_revisions"
    ALTER COLUMN "tariff_destination_usd" TYPE DECIMAL(19,2) USING round("tariff_destination_usd", 2),
    ALTER COLUMN "tariff_return_usd" TYPE DECIMAL(19,2) USING round("tariff_return_usd", 2);

-- Conversions are recomputed from the amount; order charges, adjustments and
-- reversals are set from their sources in step 3.
ALTER TABLE "ledger_transactions"
    ALTER COLUMN "amount_usd" TYPE DECIMAL(19,2) USING round("amount" / "units_per_usd", 2),
    ALTER COLUMN "amount" TYPE DECIMAL(19,2) USING round("amount", 2);

ALTER TABLE "invoice_lines"
    ALTER COLUMN "amount_usd" TYPE DECIMAL(19,2) USING round("quantity" * round("unit_price_usd", 2), 2),
    ALTER COLUMN "unit_price_usd" TYPE DECIMAL(19,2) USING round("unit_price_usd", 2);

-- Recomputed from lines and payments in step 3.
ALTER TABLE "invoices"
    ALTER COLUMN "total_usd" TYPE DECIMAL(19,2) USING round("total_usd", 2),
    ALTER COLUMN "paid_usd" TYPE DECIMAL(19,2) USING round("paid_usd", 2);

-- ---------------------------------------------------------------------------
-- 3. Amounts that come from other rows
-- ---------------------------------------------------------------------------

ALTER TABLE "ledger_transactions" DISABLE TRIGGER USER;
ALTER TABLE "invoices" DISABLE TRIGGER USER;

-- An order-charge entry (and its automatic reversal) posts its charge line.
UPDATE "ledger_transactions" t
SET "amount" = c."amount_usd", "amount_usd" = c."amount_usd"
FROM "order_charges" c
WHERE t."order_charge_id" = c."id"
  AND t."kind" IN ('ORDER_CHARGE', 'REVERSAL')
  AND (t."amount", t."amount_usd") IS DISTINCT FROM (c."amount_usd", c."amount_usd");

-- An operation adjustment posts the difference between the version it names
-- and what the account held for the operation before it, in posting order.
-- The direction follows the sign; a difference of USD 0.00 keeps the entry
-- (its DJF difference is real) at zero USD.
DO $$
DECLARE
    entry record;
    current_key TEXT := '';
    posted DECIMAL(19,2) := 0;
    target DECIMAL(19,2);
    difference DECIMAL(19,2);
BEGIN
    FOR entry IN
        SELECT t."id", t."kind", t."direction", t."amount_usd", t."operation_id", t."operation_version",
               t."account_type"::TEXT || ':' || coalesce(t."customer_id", t."employee_id")::TEXT
                   || ':' || t."operation_id"::TEXT AS "account_key"
        FROM "ledger_transactions" t
        WHERE t."kind" IN ('OPERATION_EXPENSE', 'OPERATION_ADJUSTMENT')
        ORDER BY "account_key", t."sequence"
    LOOP
        IF entry."account_key" <> current_key THEN
            current_key := entry."account_key";
            posted := 0;
        END IF;
        IF entry."kind" = 'OPERATION_EXPENSE' THEN
            posted := posted + CASE entry."direction" WHEN 'DEBIT' THEN entry."amount_usd" ELSE -entry."amount_usd" END;
        ELSE
            SELECT "amount_usd" INTO target FROM "operation_versions"
            WHERE "operation_id" = entry."operation_id" AND "version" = entry."operation_version";
            IF target IS NULL THEN
                RAISE EXCEPTION 'Adjustment % names a missing operation version', entry."id";
            END IF;
            difference := target - posted;
            UPDATE "ledger_transactions"
            SET "amount_usd" = abs(difference),
                "direction" = CASE
                    WHEN difference > 0 THEN 'DEBIT'::"ledger_direction"
                    WHEN difference < 0 THEN 'CREDIT'::"ledger_direction"
                    ELSE "direction"
                END
            WHERE "id" = entry."id";
            posted := target;
        END IF;
    END LOOP;
END;
$$;

-- A reversal copies the amounts of the entry it reverses.
UPDATE "ledger_transactions" r
SET "amount" = o."amount", "amount_usd" = o."amount_usd"
FROM "ledger_transactions" o
WHERE r."reverses_id" = o."id"
  AND (r."amount", r."amount_usd") IS DISTINCT FROM (o."amount", o."amount_usd");

-- Invoice totals are the sum of their lines; amounts paid the sum of their
-- payments whose entry is not reversed; the status follows (Paid once the
-- amount paid reaches the total). Each changed invoice increases its version.
WITH recomputed AS (
    SELECT i."id",
           (SELECT coalesce(sum(l."amount_usd"), 0) FROM "invoice_lines" l WHERE l."invoice_id" = i."id") AS "total_usd",
           (SELECT coalesce(sum(t."amount_usd"), 0)
            FROM "invoice_payments" p
            JOIN "ledger_transactions" t ON t."id" = p."ledger_transaction_id"
            WHERE p."invoice_id" = i."id"
              AND NOT EXISTS (SELECT 1 FROM "ledger_transactions" x WHERE x."reverses_id" = t."id")) AS "paid_usd"
    FROM "invoices" i
),
target AS (
    SELECT i."id", c."total_usd", c."paid_usd",
           CASE
               WHEN i."status" = 'CANCELLED' THEN 'CANCELLED'::"invoice_status"
               WHEN c."paid_usd" = 0 THEN 'ISSUED'::"invoice_status"
               WHEN c."paid_usd" >= c."total_usd" THEN 'PAID'::"invoice_status"
               ELSE 'PARTIALLY_PAID'::"invoice_status"
           END AS "status"
    FROM "invoices" i JOIN recomputed c ON c."id" = i."id"
)
UPDATE "invoices" i
SET "total_usd" = t."total_usd", "paid_usd" = t."paid_usd", "status" = t."status",
    "version" = i."version" + 1, "updated_at" = CURRENT_TIMESTAMP
FROM target t
WHERE t."id" = i."id"
  AND (i."total_usd", i."paid_usd", i."status") IS DISTINCT FROM (t."total_usd", t."paid_usd", t."status");

-- ---------------------------------------------------------------------------
-- 4. The result agrees with its sources (any failure aborts the migration)
-- ---------------------------------------------------------------------------

DO $$
DECLARE
    bad record;
    invoice_id UUID;
BEGIN
    SELECT o."file_number" INTO bad FROM "operations" o
    JOIN "operation_versions" v ON v."operation_id" = o."id" AND v."version" = o."version"
    WHERE (v."amount_djf", v."amount_usd") IS DISTINCT FROM (o."amount_djf", o."amount_usd") LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'Operation % no longer matches its latest version', bad."file_number";
    END IF;

    SELECT t."number" INTO bad FROM "ledger_transactions" t
    JOIN "operation_versions" v ON v."operation_id" = t."operation_id" AND v."version" = t."operation_version"
    WHERE t."kind" = 'OPERATION_EXPENSE'
      AND (t."amount", t."amount_usd") IS DISTINCT FROM (v."amount_djf", v."amount_usd") LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'Ledger entry % no longer posts the amounts of its operation version', bad."number";
    END IF;

    SELECT t."number" INTO bad FROM "ledger_transactions" t
    JOIN "order_charges" c ON c."id" = t."order_charge_id"
    WHERE t."kind" = 'ORDER_CHARGE' AND t."amount_usd" <> c."amount_usd" LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'Ledger entry % no longer posts its order charge line', bad."number";
    END IF;

    SELECT r."number" INTO bad FROM "ledger_transactions" r
    JOIN "ledger_transactions" o ON o."id" = r."reverses_id"
    WHERE (r."amount", r."amount_usd") IS DISTINCT FROM (o."amount", o."amount_usd") LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'Reversal % no longer copies the entry it reverses', bad."number";
    END IF;

    SELECT x."number" INTO bad FROM "ledger_transactions" x
    WHERE x."amount_usd" <> round(x."amount_usd", 2) OR x."amount" <> round(x."amount", 2) LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'Ledger entry % is not in whole cents', bad."number";
    END IF;

    FOR invoice_id IN SELECT "id" FROM "invoices" LOOP
        PERFORM "invoices_check_amounts"(invoice_id);
    END LOOP;
END;
$$;

ALTER TABLE "invoices" ENABLE TRIGGER USER;
ALTER TABLE "ledger_transactions" ENABLE TRIGGER USER;

-- ---------------------------------------------------------------------------
-- 5. Checks at cent precision
-- ---------------------------------------------------------------------------

ALTER TABLE "order_charges"
    -- The quantity times the rate, rounded half away from zero to cents (ADR 0013).
    ADD CONSTRAINT "order_charges_amount_chk" CHECK ("amount_usd" = round("quantity" * "rate_usd", 2));

-- amount_usd is amount_djf / units_per_usd rounded half up to cents, checked
-- with exact multiplication (no intermediate rounding).
ALTER TABLE "operations"
    ADD CONSTRAINT "operations_amount_usd_chk" CHECK (
        ("amount_usd" - 0.005) * "units_per_usd" <= "amount_djf"
        AND "amount_djf" < ("amount_usd" + 0.005) * "units_per_usd"
    );
ALTER TABLE "operation_versions"
    ADD CONSTRAINT "operation_versions_amount_usd_chk" CHECK (
        ("amount_usd" - 0.005) * "units_per_usd" <= "amount_djf"
        AND "amount_djf" < ("amount_usd" + 0.005) * "units_per_usd"
    );

ALTER TABLE "ledger_transactions"
    -- An operation adjustment recomputed in cents may be USD 0.00 (ADR 0013).
    ADD CONSTRAINT "ledger_transactions_amounts_chk" CHECK (
        "amount" > 0 AND "units_per_usd" > 0
        AND ("amount_usd" > 0 OR ("kind" = 'OPERATION_ADJUSTMENT' AND "amount_usd" = 0))
    ),
    -- amount_usd = amount / units_per_usd rounded half up to cents, checked with exact
    -- multiplication. An operation adjustment is the difference of two such roundings.
    ADD CONSTRAINT "ledger_transactions_amount_usd_chk" CHECK (
        "kind" = 'OPERATION_ADJUSTMENT'
        OR (
            ("amount_usd" - 0.005) * "units_per_usd" <= "amount"
            AND "amount" < ("amount_usd" + 0.005) * "units_per_usd"
        )
    );

ALTER TABLE "invoice_lines"
    ADD CONSTRAINT "invoice_lines_amount_chk" CHECK ("amount_usd" = round("quantity" * "unit_price_usd", 2));

ALTER TABLE "invoices"
    -- The status follows the posted payments; overpayment leaves the invoice Paid (ADR 0009, 0013).
    ADD CONSTRAINT "invoices_status_chk" CHECK (
        ("status" = 'ISSUED' AND "paid_usd" = 0)
        OR ("status" = 'PARTIALLY_PAID' AND "paid_usd" > 0 AND "paid_usd" < "total_usd")
        OR ("status" = 'PAID' AND "paid_usd" > 0 AND "paid_usd" >= "total_usd")
        OR ("status" = 'CANCELLED' AND "paid_usd" = 0)
    );
