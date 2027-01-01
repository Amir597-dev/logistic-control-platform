-- Costs on invoices (ADR 0015; client request 5).
--
-- An invoice line can bill a Finance expense, keeps how its cost was paid, and
-- bills a cost at its exact amount. An invoice takes up to 200 lines.
--
-- Existing invoices and lines are not touched: the new columns stay empty on
-- them, and the new trigger rules apply only to lines written from now on.

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------

ALTER TABLE "invoice_lines"
    ADD COLUMN "ledger_transaction_id" UUID,
    ADD COLUMN "supplier_reference" TEXT,
    ADD COLUMN "cost_quantity" DECIMAL(19,4),
    ADD COLUMN "unit_cost_djf" DECIMAL(19,2);

ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_ledger_transaction_id_fkey"
    FOREIGN KEY ("ledger_transaction_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Finds the invoices that bill a cost. Not unique: invoices issued before this
-- migration may share a cost, so the API refuses a second one (ADR 0015).
CREATE INDEX "invoice_lines_order_charge_id_idx" ON "invoice_lines"("order_charge_id");
CREATE INDEX "invoice_lines_operation_id_idx" ON "invoice_lines"("operation_id");
CREATE INDEX "invoice_lines_ledger_transaction_id_idx" ON "invoice_lines"("ledger_transaction_id");

-- ---------------------------------------------------------------------------
-- 2. Checks
-- ---------------------------------------------------------------------------

ALTER TABLE "invoice_lines"
    DROP CONSTRAINT "invoice_lines_line_number_chk",
    DROP CONSTRAINT "invoice_lines_source_chk";

ALTER TABLE "invoice_lines"
    ADD CONSTRAINT "invoice_lines_line_number_chk" CHECK ("line_number" BETWEEN 1 AND 200),
    -- At most one source.
    ADD CONSTRAINT "invoice_lines_source_chk" CHECK (num_nonnulls("order_charge_id", "operation_id", "ledger_transaction_id") <= 1),
    ADD CONSTRAINT "invoice_lines_supplier_reference_chk" CHECK (
        "supplier_reference" IS NULL
        OR ("operation_id" IS NOT NULL AND "supplier_reference" = btrim("supplier_reference")
            AND char_length("supplier_reference") BETWEEN 1 AND 100)
    ),
    -- The DJF quantity and unit cost of an operation or Finance expense: both or neither.
    ADD CONSTRAINT "invoice_lines_cost_chk" CHECK (
        ("cost_quantity" IS NULL AND "unit_cost_djf" IS NULL)
        OR ("cost_quantity" IS NOT NULL AND "unit_cost_djf" IS NOT NULL
            AND "cost_quantity" > 0 AND "unit_cost_djf" > 0
            AND ("operation_id" IS NOT NULL OR "ledger_transaction_id" IS NOT NULL))
    );

-- ---------------------------------------------------------------------------
-- 3. Trigger functions
-- ---------------------------------------------------------------------------
-- As before (20261212120000_finance), and: a line that bills a cost bills it as
-- it is now, at the amount the customer's ledger holds:
--  * a charge in force of the order, at its quantity, rate and amount;
--  * an operation of the order, as quantity 1 at its USD amount, with its
--    supplier reference, quantity and unit cost;
--  * a Finance expense of the invoice's customer for the order, without an
--    operation and not reversed, as quantity 1 at its USD amount.
CREATE OR REPLACE FUNCTION "invoice_lines_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    parent record;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Invoice lines are fixed once issued; % is not permitted', TG_OP
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT "status", "version", "order_id", "customer_id" INTO parent FROM "invoices" WHERE "id" = NEW."invoice_id";
    IF parent."status" IS DISTINCT FROM 'ISSUED' OR parent."version" <> 1 THEN
        RAISE EXCEPTION 'Lines are written with their invoice' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."order_charge_id" IS NOT NULL THEN
        PERFORM 1 FROM "order_charges"
        WHERE "id" = NEW."order_charge_id" AND "order_id" = parent."order_id" AND "superseded_at" IS NULL
          AND "quantity" = NEW."quantity" AND "rate_usd" = NEW."unit_price_usd" AND "amount_usd" = NEW."amount_usd";
        IF NOT FOUND THEN
            RAISE EXCEPTION 'A charge line bills a charge in force of the invoice''s order at its amount'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    IF NEW."operation_id" IS NOT NULL THEN
        PERFORM 1 FROM "operations"
        WHERE "id" = NEW."operation_id" AND "order_id" = parent."order_id"
          AND NEW."quantity" = 1 AND "amount_usd" = NEW."amount_usd"
          AND "supplier_reference" IS NOT DISTINCT FROM NEW."supplier_reference"
          AND "quantity" = NEW."cost_quantity" AND "unit_cost_djf" = NEW."unit_cost_djf";
        IF NOT FOUND THEN
            RAISE EXCEPTION 'An operation line bills an operation of the invoice''s order at its amount'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    IF NEW."ledger_transaction_id" IS NOT NULL THEN
        PERFORM 1 FROM "ledger_transactions" t
        WHERE t."id" = NEW."ledger_transaction_id" AND t."kind" = 'EXPENSE'
          AND t."customer_id" = parent."customer_id" AND t."order_id" = parent."order_id"
          AND t."operation_id" IS NULL
          AND NEW."quantity" = 1 AND t."amount_usd" = NEW."amount_usd"
          AND NEW."cost_quantity" IS NOT DISTINCT FROM (CASE WHEN t."currency" = 'DJF' THEN 1 END)
          AND NEW."unit_cost_djf" IS NOT DISTINCT FROM (CASE WHEN t."currency" = 'DJF' THEN t."amount" END)
          AND NOT EXISTS (SELECT 1 FROM "ledger_transactions" r WHERE r."reverses_id" = t."id");
        IF NOT FOUND THEN
            RAISE EXCEPTION 'An expense line bills an expense of the invoice''s customer and order at its amount'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- A Finance expense is not reversed while an invoice that is not cancelled
-- bills it. The API locks the order for both, so they cannot cross.
CREATE FUNCTION "ledger_transactions_check_invoiced"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM "invoice_lines" l JOIN "invoices" i ON i."id" = l."invoice_id"
    WHERE l."ledger_transaction_id" = NEW."reverses_id" AND i."status" <> 'CANCELLED';
    IF FOUND THEN
        RAISE EXCEPTION 'An expense on an invoice that is not cancelled cannot be reversed'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "ledger_transactions_check_invoiced"
    BEFORE INSERT ON "ledger_transactions"
    FOR EACH ROW WHEN (NEW."reverses_id" IS NOT NULL)
    EXECUTE FUNCTION "ledger_transactions_check_invoiced"();
