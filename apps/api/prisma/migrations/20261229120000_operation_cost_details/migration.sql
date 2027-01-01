-- Cost details of operations (ADR 0014; client request 3).
--
-- An operation records the supplier's invoice number, who was paid, and a
-- quantity and unit cost in DJF. Its DJF amount is quantity x unit cost.
--
-- Existing operations and versions become quantity 1 at a unit cost equal to
-- their amount, so no amount, ledger entry or balance changes. Their supplier
-- reference and payee stay empty.

-- ---------------------------------------------------------------------------
-- 1. Columns, filled for existing rows
-- ---------------------------------------------------------------------------
-- Versions are append-only and an operation changes only with its next
-- version, so the rows are not updated: ALTER COLUMN ... TYPE ... USING
-- rewrites the table without firing row triggers.

ALTER TABLE "operations"
    ADD COLUMN "supplier_reference" TEXT,
    ADD COLUMN "paid_to" TEXT,
    ADD COLUMN "quantity" DECIMAL(19,4) NOT NULL DEFAULT 1,
    ADD COLUMN "unit_cost_djf" DECIMAL(19,2);
ALTER TABLE "operations"
    ALTER COLUMN "unit_cost_djf" TYPE DECIMAL(19,2) USING "amount_djf";
ALTER TABLE "operations"
    ALTER COLUMN "unit_cost_djf" SET NOT NULL,
    ALTER COLUMN "quantity" DROP DEFAULT;

ALTER TABLE "operation_versions"
    ADD COLUMN "supplier_reference" TEXT,
    ADD COLUMN "paid_to" TEXT,
    ADD COLUMN "quantity" DECIMAL(19,4) NOT NULL DEFAULT 1,
    ADD COLUMN "unit_cost_djf" DECIMAL(19,2);
ALTER TABLE "operation_versions"
    ALTER COLUMN "unit_cost_djf" TYPE DECIMAL(19,2) USING "amount_djf";
ALTER TABLE "operation_versions"
    ALTER COLUMN "unit_cost_djf" SET NOT NULL,
    ALTER COLUMN "quantity" DROP DEFAULT;

-- ---------------------------------------------------------------------------
-- 2. Checks
-- ---------------------------------------------------------------------------

ALTER TABLE "operations"
    ADD CONSTRAINT "operations_supplier_reference_chk" CHECK (
        "supplier_reference" IS NULL
        OR ("supplier_reference" = btrim("supplier_reference") AND char_length("supplier_reference") BETWEEN 1 AND 100)
    ),
    ADD CONSTRAINT "operations_paid_to_chk" CHECK (
        "paid_to" IS NULL OR ("paid_to" = btrim("paid_to") AND char_length("paid_to") BETWEEN 1 AND 100)
    ),
    ADD CONSTRAINT "operations_quantity_chk" CHECK ("quantity" > 0),
    ADD CONSTRAINT "operations_unit_cost_djf_chk" CHECK ("unit_cost_djf" > 0),
    -- The quantity times the unit cost, rounded half away from zero to cents (ADR 0013).
    ADD CONSTRAINT "operations_amount_product_chk" CHECK ("amount_djf" = round("quantity" * "unit_cost_djf", 2));

ALTER TABLE "operation_versions"
    ADD CONSTRAINT "operation_versions_supplier_reference_chk" CHECK (
        "supplier_reference" IS NULL
        OR ("supplier_reference" = btrim("supplier_reference") AND char_length("supplier_reference") BETWEEN 1 AND 100)
    ),
    ADD CONSTRAINT "operation_versions_paid_to_chk" CHECK (
        "paid_to" IS NULL OR ("paid_to" = btrim("paid_to") AND char_length("paid_to") BETWEEN 1 AND 100)
    ),
    ADD CONSTRAINT "operation_versions_quantity_chk" CHECK ("quantity" > 0),
    ADD CONSTRAINT "operation_versions_unit_cost_djf_chk" CHECK ("unit_cost_djf" > 0),
    -- The quantity times the unit cost, rounded half away from zero to cents (ADR 0013).
    ADD CONSTRAINT "operation_versions_amount_product_chk" CHECK ("amount_djf" = round("quantity" * "unit_cost_djf", 2));

-- Finds a supplier reference recorded before, ignoring letter case (the forms' warning).
CREATE INDEX "operations_supplier_reference_lower_idx" ON "operations" (lower("supplier_reference"));

-- ---------------------------------------------------------------------------
-- 3. Trigger functions (replace those of 20261210120000_operations)
-- ---------------------------------------------------------------------------
-- As before, and: a new operation has a supplier reference, and a correction
-- may change the cost details but not remove a reference. Operations posted
-- before this migration may stay without one.

CREATE OR REPLACE FUNCTION "operations_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    parent record;
    customer record;
    expense record;
    rate record;
    allocated INTEGER;
    expected_after "order_status";
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Operations are never deleted' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT "system_key", "archived_at" INTO expense FROM "expense_types" WHERE "id" = NEW."expense_type_id";
    IF (NEW."free_time_days" IS NOT NULL) <> (expense."system_key" IS NOT DISTINCT FROM 'DELIVERY_ORDER') THEN
        RAISE EXCEPTION 'Free Time is required for Delivery Order and only for it'
            USING ERRCODE = 'check_violation';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW."version" <> 1 OR NEW."updated_by_user_id" <> NEW."created_by_user_id" THEN
            RAISE EXCEPTION 'A new operation is version 1' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."supplier_reference" IS NULL THEN
            RAISE EXCEPTION 'A new operation needs the supplier reference' USING ERRCODE = 'check_violation';
        END IF;

        SELECT "status", "customer_id" INTO parent FROM "orders" WHERE "id" = NEW."order_id" FOR SHARE;
        IF parent."status" = 'COMPLETED' THEN
            RAISE EXCEPTION 'A Completed order takes no new operations' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."customer_id" <> parent."customer_id" THEN
            RAISE EXCEPTION 'The customer of an operation is the customer of its order'
                USING ERRCODE = 'check_violation';
        END IF;
        IF parent."status" <> NEW."order_status_after" THEN
            RAISE EXCEPTION 'The order must be % after posting, not %', NEW."order_status_after", parent."status"
                USING ERRCODE = 'check_violation';
        END IF;
        IF expense."system_key" IS NOT DISTINCT FROM 'NO9_APPROVED'
            AND NEW."order_status_before" IN ('PENDING', 'PROCESSING') THEN
            expected_after := 'GOODS_IN_FREEZONE';
        ELSIF NEW."order_status_before" = 'PENDING' THEN
            expected_after := 'PROCESSING';
        ELSE
            expected_after := NEW."order_status_before";
        END IF;
        IF NEW."order_status_after" <> expected_after THEN
            RAISE EXCEPTION 'Posting this operation moves the order from % to %, not %',
                NEW."order_status_before", expected_after, NEW."order_status_after"
                USING ERRCODE = 'check_violation';
        END IF;

        SELECT "initials", "initials_locked_at" INTO customer FROM "customers" WHERE "id" = NEW."customer_id";
        IF customer."initials_locked_at" IS NULL THEN
            RAISE EXCEPTION 'The customer initials must be locked before a File Number is issued'
                USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."file_number" <> customer."initials" || '-' || lpad(NEW."file_sequence"::TEXT, 6, '0') THEN
            RAISE EXCEPTION 'The File Number must be the customer initials and its sequence'
                USING ERRCODE = 'check_violation';
        END IF;
        SELECT "last_sequence" INTO allocated FROM "operation_file_counters" WHERE "customer_id" = NEW."customer_id";
        IF allocated IS NULL OR NEW."file_sequence" > allocated THEN
            RAISE EXCEPTION 'The File Number sequence was not allocated' USING ERRCODE = 'check_violation';
        END IF;

        IF expense."archived_at" IS NOT NULL THEN
            RAISE EXCEPTION 'The expense type of a new operation must be active' USING ERRCODE = 'check_violation';
        END IF;
        PERFORM 1 FROM "employees" WHERE "id" = NEW."paid_by_employee_id" AND "archived_at" IS NULL FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'The Paid by employee of a new operation must be active' USING ERRCODE = 'check_violation';
        END IF;

        SELECT "currency", "units_per_usd", "effective_date", "created_at", "id" INTO rate
        FROM "exchange_rates" WHERE "id" = NEW."exchange_rate_id";
        IF rate."currency" <> 'DJF' OR rate."units_per_usd" <> NEW."units_per_usd"
            OR rate."effective_date" > NEW."operation_date" THEN
            RAISE EXCEPTION 'The rate must be the DJF rate in force on the operation date'
                USING ERRCODE = 'check_violation';
        END IF;
        PERFORM 1 FROM "exchange_rates" AS later
        WHERE later."currency" = 'DJF'
          AND later."effective_date" <= NEW."operation_date"
          AND (later."effective_date", later."created_at", later."id") > (rate."effective_date", rate."created_at", rate."id");
        IF FOUND THEN
            RAISE EXCEPTION 'The rate must be the DJF rate in force on the operation date'
                USING ERRCODE = 'check_violation';
        END IF;
    ELSE
        IF (
            NEW."id", NEW."file_number", NEW."file_sequence", NEW."customer_id", NEW."order_id",
            NEW."operation_type", NEW."operation_date", NEW."expense_type_id", NEW."paid_by_employee_id",
            NEW."exchange_rate_id", NEW."units_per_usd", NEW."order_status_before", NEW."order_status_after",
            NEW."created_by_user_id", NEW."created_at"
        ) IS DISTINCT FROM (
            OLD."id", OLD."file_number", OLD."file_sequence", OLD."customer_id", OLD."order_id",
            OLD."operation_type", OLD."operation_date", OLD."expense_type_id", OLD."paid_by_employee_id",
            OLD."exchange_rate_id", OLD."units_per_usd", OLD."order_status_before", OLD."order_status_after",
            OLD."created_by_user_id", OLD."created_at"
        ) THEN
            RAISE EXCEPTION 'Only the cost details, Free Time and remarks of an operation can be corrected'
                USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."version" <> OLD."version" + 1 THEN
            RAISE EXCEPTION 'A correction creates the next version' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."supplier_reference" IS NULL AND OLD."supplier_reference" IS NOT NULL THEN
            RAISE EXCEPTION 'A correction cannot remove the supplier reference' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- As before; the cost details, too, are exactly those of the latest version.

CREATE OR REPLACE FUNCTION "operations_check_consistency"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    target UUID;
    op record;
    latest record;
    version_count INTEGER;
BEGIN
    IF TG_TABLE_NAME = 'operations' THEN
        target := NEW."id";
    ELSE
        target := NEW."operation_id";
    END IF;

    SELECT "version", "supplier_reference", "paid_to", "quantity", "unit_cost_djf",
           "amount_djf", "units_per_usd", "amount_usd", "free_time_days", "remarks"
    INTO op FROM "operations" WHERE "id" = target;

    PERFORM 1 FROM "operation_documents"
    WHERE "operation_id" = target AND "category" = 'INVOICE_ATTACHMENT' AND "replaced_at" IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'An operation needs a PDF Invoice Attachment' USING ERRCODE = 'check_violation';
    END IF;

    SELECT count(*) INTO version_count FROM "operation_versions" WHERE "operation_id" = target;
    SELECT "supplier_reference", "paid_to", "quantity", "unit_cost_djf",
           "amount_djf", "units_per_usd", "amount_usd", "free_time_days", "remarks" INTO latest
    FROM "operation_versions" WHERE "operation_id" = target AND "version" = op."version";
    IF version_count <> op."version" OR NOT FOUND OR (
        latest."supplier_reference", latest."paid_to", latest."quantity", latest."unit_cost_djf",
        latest."amount_djf", latest."units_per_usd", latest."amount_usd", latest."free_time_days", latest."remarks"
    ) IS DISTINCT FROM (
        op."supplier_reference", op."paid_to", op."quantity", op."unit_cost_djf",
        op."amount_djf", op."units_per_usd", op."amount_usd", op."free_time_days", op."remarks"
    ) THEN
        RAISE EXCEPTION 'An operation must match its latest version' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;
