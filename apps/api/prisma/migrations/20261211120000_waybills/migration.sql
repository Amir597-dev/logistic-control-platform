-- Phase 6 - Waybill management
-- Waybills with their number counter, revisions (revision 1 as committed,
-- then corrections), allocation lines (containers or bulk quantity) and the
-- recorded PDF copies; the order status follows the committed waybills.
-- Rules confirmed for this phase are recorded in
-- docs/decisions/0008-phase-6-waybill-rules.md.
--
-- Sections 1-3 are the SQL Prisma generates for schema.prisma. Section 4
-- contains integrity rules Prisma cannot express; keep it when generating
-- later migrations (see docs/database.md).

-- ---------------------------------------------------------------------------
-- 1. Types and tables
-- ---------------------------------------------------------------------------

-- CreateEnum
CREATE TYPE "waybill_status" AS ENUM ('COMMITTED', 'REVERSED');

-- CreateEnum
CREATE TYPE "inspection_location" AS ENUM ('GALAFI', 'DEWELE');

-- CreateEnum
CREATE TYPE "waybill_output_purpose" AS ENUM ('PRINT', 'DOWNLOAD');

-- CreateTable
CREATE TABLE "waybill_counters" (
    "singleton" BOOLEAN NOT NULL DEFAULT true,
    "last_sequence" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "waybill_counters_pkey" PRIMARY KEY ("singleton")
);

-- CreateTable
CREATE TABLE "waybills" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "waybill_number" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "order_id" UUID NOT NULL,
    "shipment_type" "shipment_type" NOT NULL,
    "status" "waybill_status" NOT NULL DEFAULT 'COMMITTED',
    "quantity" DECIMAL(19,4) NOT NULL,
    "quantity_unit" "bulk_quantity_unit",
    "driver_name" TEXT NOT NULL,
    "vehicle_plate" TEXT NOT NULL,
    "waybill_date" DATE NOT NULL,
    "checkpoint" TEXT NOT NULL,
    "final_destination" TEXT NOT NULL,
    "inspection_location" "inspection_location" NOT NULL,
    "weight_kg" DECIMAL(19,4) NOT NULL,
    "tariff_destination_usd" DECIMAL(19,4) NOT NULL,
    "tariff_return_usd" DECIMAL(19,4),
    "goods_description" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "order_status_before" "order_status" NOT NULL,
    "order_status_after" "order_status" NOT NULL,
    "reversed_at" TIMESTAMPTZ(3),
    "reversed_by_user_id" UUID,
    "reversal_reason" TEXT,
    "reversal_order_status_before" "order_status",
    "reversal_order_status_after" "order_status",
    "created_by_user_id" UUID NOT NULL,
    "updated_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "waybills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "waybill_revisions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "waybill_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "driver_name" TEXT NOT NULL,
    "vehicle_plate" TEXT NOT NULL,
    "waybill_date" DATE NOT NULL,
    "checkpoint" TEXT NOT NULL,
    "final_destination" TEXT NOT NULL,
    "inspection_location" "inspection_location" NOT NULL,
    "weight_kg" DECIMAL(19,4) NOT NULL,
    "tariff_destination_usd" DECIMAL(19,4) NOT NULL,
    "tariff_return_usd" DECIMAL(19,4),
    "goods_description" TEXT NOT NULL,
    "reason" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "waybill_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "waybill_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "waybill_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "container_id" UUID,
    "container_number" TEXT,
    "seal_number" TEXT,
    "size" "container_size",
    "weight_kg" DECIMAL(19,4),
    "quantity" DECIMAL(19,4) NOT NULL,
    "released_at" TIMESTAMPTZ(3),

    CONSTRAINT "waybill_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "waybill_outputs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "waybill_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "purpose" "waybill_output_purpose" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "reason" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "waybill_outputs_pkey" PRIMARY KEY ("id")
);

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------

-- CreateIndex
CREATE UNIQUE INDEX "waybills_waybill_number_key" ON "waybills"("waybill_number");

-- CreateIndex
CREATE UNIQUE INDEX "waybills_sequence_key" ON "waybills"("sequence");

-- CreateIndex
CREATE INDEX "waybills_order_id_status_idx" ON "waybills"("order_id", "status");

-- CreateIndex
CREATE INDEX "waybills_waybill_date_idx" ON "waybills"("waybill_date");

-- CreateIndex
CREATE INDEX "waybills_status_waybill_date_idx" ON "waybills"("status", "waybill_date");

-- CreateIndex
CREATE UNIQUE INDEX "waybill_revisions_waybill_id_revision_key" ON "waybill_revisions"("waybill_id", "revision");

-- CreateIndex
CREATE INDEX "waybill_lines_waybill_id_idx" ON "waybill_lines"("waybill_id");

-- CreateIndex
CREATE INDEX "waybill_lines_order_id_released_at_idx" ON "waybill_lines"("order_id", "released_at");

-- CreateIndex
CREATE INDEX "waybill_lines_container_id_idx" ON "waybill_lines"("container_id");

-- CreateIndex
CREATE UNIQUE INDEX "waybill_outputs_waybill_id_revision_sequence_key" ON "waybill_outputs"("waybill_id", "revision", "sequence");

-- ---------------------------------------------------------------------------
-- 3. Foreign keys
-- ---------------------------------------------------------------------------

-- AddForeignKey
ALTER TABLE "waybills" ADD CONSTRAINT "waybills_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waybills" ADD CONSTRAINT "waybills_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waybills" ADD CONSTRAINT "waybills_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waybills" ADD CONSTRAINT "waybills_reversed_by_user_id_fkey" FOREIGN KEY ("reversed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waybill_revisions" ADD CONSTRAINT "waybill_revisions_waybill_id_fkey" FOREIGN KEY ("waybill_id") REFERENCES "waybills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waybill_revisions" ADD CONSTRAINT "waybill_revisions_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waybill_lines" ADD CONSTRAINT "waybill_lines_waybill_id_fkey" FOREIGN KEY ("waybill_id") REFERENCES "waybills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waybill_lines" ADD CONSTRAINT "waybill_lines_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waybill_lines" ADD CONSTRAINT "waybill_lines_container_id_fkey" FOREIGN KEY ("container_id") REFERENCES "order_containers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waybill_outputs" ADD CONSTRAINT "waybill_outputs_waybill_id_fkey" FOREIGN KEY ("waybill_id") REFERENCES "waybills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waybill_outputs" ADD CONSTRAINT "waybill_outputs_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 4. Integrity rules not expressible in schema.prisma (keep in future migrations)
-- ---------------------------------------------------------------------------

-- 4.1 Order state machine (spec section 5.1; ADR 0008) ---------------------------
-- Waybills ship orders from Processing on (ADR 0008), so Processing may move to
-- Partially Shipped or Completed. A reversal moves an order back: Completed to
-- Partially Shipped, and either of them to its pre-shipment status (Processing,
-- or Goods in Freezone once a No9 Approved operation is posted). The planned
-- container counts and the bulk quantity and unit lock while a committed
-- waybill ships part of the order. Everything else is as in Phase 4.
CREATE OR REPLACE FUNCTION "orders_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'PENDING' THEN
            RAISE EXCEPTION 'A new order starts as Pending' USING ERRCODE = 'check_violation';
        END IF;
    ELSE
        IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
            (OLD."status", NEW."status") IN (
                ('PENDING'::"order_status", 'PROCESSING'::"order_status"),
                ('PROCESSING', 'GOODS_IN_FREEZONE'),
                ('PROCESSING', 'PARTIALLY_SHIPPED'),
                ('PROCESSING', 'COMPLETED'),
                ('GOODS_IN_FREEZONE', 'PARTIALLY_SHIPPED'),
                ('GOODS_IN_FREEZONE', 'COMPLETED'),
                ('PARTIALLY_SHIPPED', 'COMPLETED'),
                ('PARTIALLY_SHIPPED', 'PROCESSING'),
                ('PARTIALLY_SHIPPED', 'GOODS_IN_FREEZONE'),
                ('COMPLETED', 'PARTIALLY_SHIPPED'),
                ('COMPLETED', 'PROCESSING'),
                ('COMPLETED', 'GOODS_IN_FREEZONE')
            )
        ) THEN
            RAISE EXCEPTION 'Order status cannot change from % to %', OLD."status", NEW."status"
                USING ERRCODE = 'check_violation';
        END IF;
        IF OLD."status" <> 'PENDING' AND (
            NEW."order_number" IS DISTINCT FROM OLD."order_number"
            OR NEW."customer_id" IS DISTINCT FROM OLD."customer_id"
            OR NEW."shipment_type" IS DISTINCT FROM OLD."shipment_type"
        ) THEN
            RAISE EXCEPTION 'The order number, customer and shipment type change only while the order is Pending'
                USING ERRCODE = 'check_violation';
        END IF;
        IF OLD."status" = 'COMPLETED' AND NEW."status" = 'COMPLETED' AND (
            NEW."order_date", NEW."agent_id", NEW."goods_description", NEW."remarks",
            NEW."bulk_quantity", NEW."bulk_quantity_unit", NEW."bulk_weight_tons",
            NEW."planned_20ft", NEW."planned_40ft"
        ) IS DISTINCT FROM (
            OLD."order_date", OLD."agent_id", OLD."goods_description", OLD."remarks",
            OLD."bulk_quantity", OLD."bulk_quantity_unit", OLD."bulk_weight_tons",
            OLD."planned_20ft", OLD."planned_40ft"
        ) THEN
            RAISE EXCEPTION 'A Completed order is locked' USING ERRCODE = 'check_violation';
        END IF;
        IF (
            NEW."bulk_quantity", NEW."bulk_quantity_unit", NEW."planned_20ft", NEW."planned_40ft"
        ) IS DISTINCT FROM (
            OLD."bulk_quantity", OLD."bulk_quantity_unit", OLD."planned_20ft", OLD."planned_40ft"
        ) THEN
            PERFORM 1 FROM "waybill_lines" WHERE "order_id" = NEW."id" AND "released_at" IS NULL LIMIT 1;
            IF FOUND THEN
                RAISE EXCEPTION 'The shipment totals of an order lock once a committed waybill ships part of it'
                    USING ERRCODE = 'check_violation';
            END IF;
        END IF;
    END IF;

    IF TG_OP = 'INSERT' OR NEW."customer_id" IS DISTINCT FROM OLD."customer_id" THEN
        PERFORM 1 FROM "customers" WHERE "id" = NEW."customer_id" AND "archived_at" IS NULL FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'The customer of an order must be active' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    IF TG_OP = 'INSERT' OR NEW."agent_id" IS DISTINCT FROM OLD."agent_id" THEN
        PERFORM 1 FROM "agents" WHERE "id" = NEW."agent_id" AND "archived_at" IS NULL FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'The agent of an order must be active' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- 4.2 Containers on a committed waybill are locked (ADR 0006 consequence) --------
-- A container carried by an unreleased waybill line cannot be renumbered,
-- changed or removed: the waybill printed its details. Everything else is as
-- in Phase 4.
CREATE OR REPLACE FUNCTION "order_containers_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    parent record;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Containers are never deleted; mark them removed' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT "status", "shipment_type" INTO parent FROM "orders" WHERE "id" = NEW."order_id";

    IF TG_OP = 'INSERT' THEN
        IF parent."shipment_type" <> 'CONTAINER' THEN
            RAISE EXCEPTION 'Only a container order has containers' USING ERRCODE = 'check_violation';
        END IF;
        IF parent."status" = 'COMPLETED' OR NEW."removed_at" IS NOT NULL THEN
            RAISE EXCEPTION 'Containers cannot be added to a Completed order' USING ERRCODE = 'check_violation';
        END IF;
    ELSE
        IF NEW."order_id" <> OLD."order_id" THEN
            RAISE EXCEPTION 'A container cannot move to another order' USING ERRCODE = 'check_violation';
        END IF;
        IF (
            NEW."container_number", NEW."number_key", NEW."seal_number", NEW."size",
            NEW."weight_kg", NEW."removed_at"
        ) IS DISTINCT FROM (
            OLD."container_number", OLD."number_key", OLD."seal_number", OLD."size",
            OLD."weight_kg", OLD."removed_at"
        ) THEN
            IF OLD."removed_at" IS NOT NULL THEN
                RAISE EXCEPTION 'A removed container cannot change' USING ERRCODE = 'check_violation';
            END IF;
            IF parent."status" = 'COMPLETED' THEN
                RAISE EXCEPTION 'The containers of a Completed order are locked' USING ERRCODE = 'check_violation';
            END IF;
            PERFORM 1 FROM "waybill_lines" WHERE "container_id" = OLD."id" AND "released_at" IS NULL;
            IF FOUND THEN
                RAISE EXCEPTION 'A container on a committed waybill cannot change or be removed'
                    USING ERRCODE = 'check_violation';
            END IF;
        END IF;
    END IF;

    NEW."order_open" := parent."status" <> 'COMPLETED';
    RETURN NEW;
END;
$$;

-- 4.3 Waybill number counter (spec WB 01; ADR 0008) ------------------------------
-- One row, allocated with INSERT ... ON CONFLICT DO UPDATE inside the
-- transaction committing the waybill: the row lock serialises concurrent
-- waybills, and a rolled-back waybill releases its number, so numbers are
-- never skipped or reused.

ALTER TABLE "waybill_counters"
    ADD CONSTRAINT "waybill_counters_singleton_chk" CHECK ("singleton"),
    ADD CONSTRAINT "waybill_counters_sequence_chk" CHECK ("last_sequence" BETWEEN 1 AND 999999);

CREATE FUNCTION "waybill_counters_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'UPDATE' THEN
        RAISE EXCEPTION 'The waybill counter is never deleted; % is not permitted', TG_OP
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW."last_sequence" <> OLD."last_sequence" + 1 THEN
        RAISE EXCEPTION 'The waybill counter only moves forward by one' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "waybill_counters_check_write"
    BEFORE UPDATE OR DELETE ON "waybill_counters"
    FOR EACH ROW EXECUTE FUNCTION "waybill_counters_check_write"();

CREATE TRIGGER "waybill_counters_prevent_truncate"
    BEFORE TRUNCATE ON "waybill_counters"
    FOR EACH STATEMENT EXECUTE FUNCTION "waybill_counters_check_write"();

-- 4.4 Waybills (spec WB 01-07) -----------------------------------------------------

ALTER TABLE "waybills"
    -- Same shape as WAYBILL_NUMBER_PATTERN in @lcs/contracts.
    ADD CONSTRAINT "waybills_number_chk" CHECK ("waybill_number" = 'WB-' || lpad("sequence"::TEXT, 6, '0')),
    ADD CONSTRAINT "waybills_sequence_chk" CHECK ("sequence" BETWEEN 1 AND 999999),
    ADD CONSTRAINT "waybills_quantity_chk" CHECK (
        "quantity" > 0
        AND (
            ("shipment_type" = 'CONTAINER' AND "quantity_unit" IS NULL AND "quantity" = trunc("quantity"))
            OR ("shipment_type" = 'BULK' AND "quantity_unit" IS NOT NULL)
        )
    ),
    -- Same shapes as the request rules in @lcs/contracts.
    ADD CONSTRAINT "waybills_driver_name_chk" CHECK ("driver_name" = btrim("driver_name") AND char_length("driver_name") BETWEEN 1 AND 100),
    ADD CONSTRAINT "waybills_vehicle_plate_chk" CHECK ("vehicle_plate" ~ '^[A-Z0-9][A-Z0-9 -]{0,18}[A-Z0-9]$' AND "vehicle_plate" NOT LIKE '%  %'),
    ADD CONSTRAINT "waybills_waybill_date_chk" CHECK ("waybill_date" >= DATE '2000-01-01'),
    ADD CONSTRAINT "waybills_checkpoint_chk" CHECK ("checkpoint" = btrim("checkpoint") AND char_length("checkpoint") BETWEEN 1 AND 100),
    ADD CONSTRAINT "waybills_final_destination_chk" CHECK ("final_destination" = btrim("final_destination") AND char_length("final_destination") BETWEEN 1 AND 100),
    ADD CONSTRAINT "waybills_goods_description_chk" CHECK ("goods_description" = btrim("goods_description") AND char_length("goods_description") BETWEEN 1 AND 300),
    ADD CONSTRAINT "waybills_weight_chk" CHECK ("weight_kg" > 0),
    -- Tariffs in USD with at most 2 decimals (ADR 0008); the return tariff exactly for containers.
    ADD CONSTRAINT "waybills_tariffs_chk" CHECK (
        "tariff_destination_usd" > 0 AND "tariff_destination_usd" = round("tariff_destination_usd", 2)
        AND ("tariff_return_usd" IS NULL OR ("tariff_return_usd" > 0 AND "tariff_return_usd" = round("tariff_return_usd", 2)))
        AND ("tariff_return_usd" IS NOT NULL) = ("shipment_type" = 'CONTAINER')
    ),
    ADD CONSTRAINT "waybills_revision_chk" CHECK ("revision" >= 1),
    ADD CONSTRAINT "waybills_version_chk" CHECK ("version" >= "revision"),
    -- Committing ships part or all of an order that takes waybills (ADR 0008).
    ADD CONSTRAINT "waybills_status_effect_chk" CHECK (
        "order_status_before" IN ('PROCESSING', 'GOODS_IN_FREEZONE', 'PARTIALLY_SHIPPED')
        AND "order_status_after" IN ('PARTIALLY_SHIPPED', 'COMPLETED')
    ),
    -- The reversal columns are set together, exactly when the waybill is reversed.
    ADD CONSTRAINT "waybills_reversal_chk" CHECK (
        (
            "status" = 'COMMITTED'
            AND "reversed_at" IS NULL AND "reversed_by_user_id" IS NULL AND "reversal_reason" IS NULL
            AND "reversal_order_status_before" IS NULL AND "reversal_order_status_after" IS NULL
        )
        OR (
            "status" = 'REVERSED'
            AND "reversed_at" IS NOT NULL AND "reversed_by_user_id" IS NOT NULL
            AND "reversal_reason" = btrim("reversal_reason") AND char_length("reversal_reason") BETWEEN 1 AND 500
            AND "reversal_order_status_before" IN ('PARTIALLY_SHIPPED', 'COMPLETED')
            AND "reversal_order_status_after" IN ('PROCESSING', 'GOODS_IN_FREEZONE', 'PARTIALLY_SHIPPED')
        )
    );

-- Writes to a waybill:
--  * a new waybill is committed revision 1 of an order that takes waybills
--    (Processing, Goods in Freezone, Partially Shipped) and whose status
--    already is the stored "after" status (the service moves the order first,
--    in the same transaction); its shipment type and unit are the order's; its
--    number was allocated;
--  * afterwards a correction changes only the details, as the next revision;
--    a reversal changes only the status and reversal columns; the number,
--    order, allocation and status effect never change; a reversed waybill is
--    final;
--  * waybills are never deleted.
CREATE FUNCTION "waybills_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    parent record;
    allocated INTEGER;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Waybills are never deleted; reverse them' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'COMMITTED' OR NEW."revision" <> 1 OR NEW."version" <> 1
            OR NEW."updated_by_user_id" <> NEW."created_by_user_id" THEN
            RAISE EXCEPTION 'A new waybill is committed revision 1' USING ERRCODE = 'check_violation';
        END IF;
        SELECT "status", "shipment_type", "bulk_quantity_unit" INTO parent
        FROM "orders" WHERE "id" = NEW."order_id" FOR SHARE;
        IF NEW."order_status_before" NOT IN ('PROCESSING', 'GOODS_IN_FREEZONE', 'PARTIALLY_SHIPPED') THEN
            RAISE EXCEPTION 'Only orders from Processing on take waybills' USING ERRCODE = 'check_violation';
        END IF;
        IF parent."status" <> NEW."order_status_after" THEN
            RAISE EXCEPTION 'The order must be % after the waybill, not %', NEW."order_status_after", parent."status"
                USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."shipment_type" <> parent."shipment_type"
            OR NEW."quantity_unit" IS DISTINCT FROM parent."bulk_quantity_unit" THEN
            RAISE EXCEPTION 'A waybill has the shipment type and unit of its order' USING ERRCODE = 'check_violation';
        END IF;
        SELECT "last_sequence" INTO allocated FROM "waybill_counters" WHERE "singleton";
        IF allocated IS NULL OR NEW."sequence" > allocated THEN
            RAISE EXCEPTION 'The waybill number was not allocated' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD."status" = 'REVERSED' THEN
        RAISE EXCEPTION 'A reversed waybill cannot change' USING ERRCODE = 'check_violation';
    END IF;
    IF (
        NEW."id", NEW."waybill_number", NEW."sequence", NEW."order_id", NEW."shipment_type",
        NEW."quantity", NEW."quantity_unit", NEW."order_status_before", NEW."order_status_after",
        NEW."created_by_user_id", NEW."created_at"
    ) IS DISTINCT FROM (
        OLD."id", OLD."waybill_number", OLD."sequence", OLD."order_id", OLD."shipment_type",
        OLD."quantity", OLD."quantity_unit", OLD."order_status_before", OLD."order_status_after",
        OLD."created_by_user_id", OLD."created_at"
    ) THEN
        RAISE EXCEPTION 'The number, order, allocation and status effect of a waybill never change'
            USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" <> OLD."version" + 1 THEN
        RAISE EXCEPTION 'Every change of a waybill increases its version' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" = 'REVERSED' THEN
        IF NEW."revision" <> OLD."revision" OR (
            NEW."driver_name", NEW."vehicle_plate", NEW."waybill_date", NEW."checkpoint",
            NEW."final_destination", NEW."inspection_location", NEW."weight_kg",
            NEW."tariff_destination_usd", NEW."tariff_return_usd", NEW."goods_description"
        ) IS DISTINCT FROM (
            OLD."driver_name", OLD."vehicle_plate", OLD."waybill_date", OLD."checkpoint",
            OLD."final_destination", OLD."inspection_location", OLD."weight_kg",
            OLD."tariff_destination_usd", OLD."tariff_return_usd", OLD."goods_description"
        ) THEN
            RAISE EXCEPTION 'A reversal does not change the waybill details' USING ERRCODE = 'check_violation';
        END IF;
    ELSIF NEW."revision" <> OLD."revision" + 1 THEN
        RAISE EXCEPTION 'A correction creates the next revision' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "waybills_check_write"
    BEFORE INSERT OR UPDATE OR DELETE ON "waybills"
    FOR EACH ROW EXECUTE FUNCTION "waybills_check_write"();

CREATE FUNCTION "waybills_prevent_truncate"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% is append-only; % is not permitted', TG_TABLE_NAME, TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "waybills_prevent_truncate"
    BEFORE TRUNCATE ON "waybills"
    FOR EACH STATEMENT EXECUTE FUNCTION "waybills_prevent_truncate"();

-- 4.5 Revisions (spec WB 07) -------------------------------------------------------

ALTER TABLE "waybill_revisions"
    ADD CONSTRAINT "waybill_revisions_revision_chk" CHECK ("revision" >= 1),
    ADD CONSTRAINT "waybill_revisions_reason_chk" CHECK (
        ("revision" = 1 AND "reason" IS NULL)
        OR ("revision" > 1 AND "reason" IS NOT NULL AND "reason" = btrim("reason") AND char_length("reason") BETWEEN 1 AND 500)
    );

CREATE TRIGGER "waybill_revisions_prevent_update_delete"
    BEFORE UPDATE OR DELETE ON "waybill_revisions"
    FOR EACH ROW EXECUTE FUNCTION "waybills_prevent_truncate"();

CREATE TRIGGER "waybill_revisions_prevent_truncate"
    BEFORE TRUNCATE ON "waybill_revisions"
    FOR EACH STATEMENT EXECUTE FUNCTION "waybills_prevent_truncate"();

-- 4.6 Allocation lines (spec WB 03, section 5.2) -----------------------------------

ALTER TABLE "waybill_lines"
    ADD CONSTRAINT "waybill_lines_shape_chk" CHECK (
        (
            "container_id" IS NOT NULL AND "quantity" = 1
            AND "container_number" IS NOT NULL AND "seal_number" IS NOT NULL
            AND "size" IS NOT NULL AND "weight_kg" IS NOT NULL
        )
        OR (
            "container_id" IS NULL AND "quantity" > 0
            AND "container_number" IS NULL AND "seal_number" IS NULL
            AND "size" IS NULL AND "weight_kg" IS NULL
        )
    );

-- A container is on at most one committed (unreleased) waybill line.
CREATE UNIQUE INDEX "waybill_lines_container_active_key" ON "waybill_lines"("container_id") WHERE "container_id" IS NOT NULL AND "released_at" IS NULL;

-- Lines are written with their waybill and never deleted:
--  * a new line belongs to a committed waybill of the same order; a container
--    line carries an active container of that order with its details as they
--    are; a bulk line has no container;
--  * the only change allowed is releasing a line, once (the reversal).
CREATE FUNCTION "waybill_lines_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    parent record;
    box record;
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT "order_id", "status", "shipment_type" INTO parent FROM "waybills" WHERE "id" = NEW."waybill_id";
        IF parent."status" <> 'COMMITTED' OR NEW."released_at" IS NOT NULL THEN
            RAISE EXCEPTION 'Lines are added to a committed waybill' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."order_id" <> parent."order_id" THEN
            RAISE EXCEPTION 'A waybill line belongs to the order of its waybill' USING ERRCODE = 'check_violation';
        END IF;
        IF (NEW."container_id" IS NOT NULL) <> (parent."shipment_type" = 'CONTAINER') THEN
            RAISE EXCEPTION 'Container waybills carry containers and bulk waybills a quantity'
                USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."container_id" IS NOT NULL THEN
            SELECT "order_id", "container_number", "seal_number", "size", "weight_kg", "removed_at" INTO box
            FROM "order_containers" WHERE "id" = NEW."container_id" FOR SHARE;
            IF box."order_id" <> NEW."order_id" OR box."removed_at" IS NOT NULL THEN
                RAISE EXCEPTION 'A waybill carries active containers of its order' USING ERRCODE = 'check_violation';
            END IF;
            IF (NEW."container_number", NEW."seal_number", NEW."size", NEW."weight_kg")
                IS DISTINCT FROM (box."container_number", box."seal_number", box."size", box."weight_kg") THEN
                RAISE EXCEPTION 'A waybill line records the container as it is' USING ERRCODE = 'check_violation';
            END IF;
        END IF;
        RETURN NEW;
    END IF;
    IF TG_OP <> 'UPDATE' OR OLD."released_at" IS NOT NULL OR NEW."released_at" IS NULL OR (
        NEW."id", NEW."waybill_id", NEW."order_id", NEW."container_id", NEW."container_number",
        NEW."seal_number", NEW."size", NEW."weight_kg", NEW."quantity"
    ) IS DISTINCT FROM (
        OLD."id", OLD."waybill_id", OLD."order_id", OLD."container_id", OLD."container_number",
        OLD."seal_number", OLD."size", OLD."weight_kg", OLD."quantity"
    ) THEN
        RAISE EXCEPTION 'A waybill line can only be released, once' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "waybill_lines_check_write"
    BEFORE INSERT OR UPDATE OR DELETE ON "waybill_lines"
    FOR EACH ROW EXECUTE FUNCTION "waybill_lines_check_write"();

CREATE TRIGGER "waybill_lines_prevent_truncate"
    BEFORE TRUNCATE ON "waybill_lines"
    FOR EACH STATEMENT EXECUTE FUNCTION "waybills_prevent_truncate"();

-- 4.7 Recorded copies (spec WB 05, WB 07) ------------------------------------------
-- The first copy of a revision is its issue; later copies are reprints with a reason.

ALTER TABLE "waybill_outputs"
    ADD CONSTRAINT "waybill_outputs_revision_chk" CHECK ("revision" >= 1),
    ADD CONSTRAINT "waybill_outputs_reason_chk" CHECK (
        ("sequence" = 1 AND "reason" IS NULL)
        OR ("sequence" > 1 AND "reason" IS NOT NULL AND "reason" = btrim("reason") AND char_length("reason") BETWEEN 1 AND 500)
    );

CREATE FUNCTION "waybill_outputs_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    current_revision INTEGER;
    previous INTEGER;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'waybill_outputs is append-only; % is not permitted', TG_OP
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT "revision" INTO current_revision FROM "waybills" WHERE "id" = NEW."waybill_id";
    IF NEW."revision" > current_revision THEN
        RAISE EXCEPTION 'A copy is made of an existing revision' USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(max("sequence"), 0) INTO previous
    FROM "waybill_outputs" WHERE "waybill_id" = NEW."waybill_id" AND "revision" = NEW."revision";
    IF NEW."sequence" <> previous + 1 THEN
        RAISE EXCEPTION 'Copies of a revision are numbered in order' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "waybill_outputs_check_write"
    BEFORE INSERT OR UPDATE OR DELETE ON "waybill_outputs"
    FOR EACH ROW EXECUTE FUNCTION "waybill_outputs_check_write"();

CREATE TRIGGER "waybill_outputs_prevent_truncate"
    BEFORE TRUNCATE ON "waybill_outputs"
    FOR EACH STATEMENT EXECUTE FUNCTION "waybills_prevent_truncate"();

-- 4.8 Consistency checked at commit ------------------------------------------------
-- A waybill's current details are exactly its latest revision, with revisions
-- 1..n all present; its lines add up to its quantity (one line per container,
-- or one bulk line); and its lines are released exactly when it is reversed.

CREATE FUNCTION "waybills_check_consistency"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    target UUID;
    bill record;
    latest record;
    revision_count INTEGER;
    line_count INTEGER;
    line_total NUMERIC;
    released_count INTEGER;
BEGIN
    IF TG_TABLE_NAME = 'waybills' THEN
        target := NEW."id";
    ELSE
        target := NEW."waybill_id";
    END IF;

    SELECT * INTO bill FROM "waybills" WHERE "id" = target;

    SELECT count(*) INTO revision_count FROM "waybill_revisions" WHERE "waybill_id" = target;
    SELECT * INTO latest FROM "waybill_revisions" WHERE "waybill_id" = target AND "revision" = bill."revision";
    IF revision_count <> bill."revision" OR NOT FOUND OR (
        latest."driver_name", latest."vehicle_plate", latest."waybill_date", latest."checkpoint",
        latest."final_destination", latest."inspection_location", latest."weight_kg",
        latest."tariff_destination_usd", latest."tariff_return_usd", latest."goods_description"
    ) IS DISTINCT FROM (
        bill."driver_name", bill."vehicle_plate", bill."waybill_date", bill."checkpoint",
        bill."final_destination", bill."inspection_location", bill."weight_kg",
        bill."tariff_destination_usd", bill."tariff_return_usd", bill."goods_description"
    ) THEN
        RAISE EXCEPTION 'A waybill must match its latest revision' USING ERRCODE = 'check_violation';
    END IF;

    SELECT count(*), coalesce(sum("quantity"), 0), count(*) FILTER (WHERE "released_at" IS NOT NULL)
    INTO line_count, line_total, released_count
    FROM "waybill_lines" WHERE "waybill_id" = target;
    IF line_count = 0 OR line_total <> bill."quantity"
        OR (bill."shipment_type" = 'BULK' AND line_count <> 1) THEN
        RAISE EXCEPTION 'The lines of a waybill must add up to its quantity' USING ERRCODE = 'check_violation';
    END IF;
    IF (bill."status" = 'COMMITTED' AND released_count <> 0)
        OR (bill."status" = 'REVERSED' AND released_count <> line_count) THEN
        RAISE EXCEPTION 'The lines of a waybill are released exactly when it is reversed'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "waybills_check_consistency"
    AFTER INSERT OR UPDATE ON "waybills"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "waybills_check_consistency"();

CREATE CONSTRAINT TRIGGER "waybill_lines_check_consistency"
    AFTER INSERT OR UPDATE ON "waybill_lines"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "waybills_check_consistency"();

-- 4.9 Order status follows the committed waybills (spec 5.1, 5.2; ADR 0008) ------
-- At commit, for every order touched: the unreleased lines never exceed the
-- requirement (planned containers, or the bulk quantity), and the status is
-- what they call for: nothing shipped is a status before shipping, part of
-- the requirement Partially Shipped, all of it Completed.

CREATE FUNCTION "orders_check_shipment"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    target UUID;
    parent record;
    required NUMERIC;
    shipped NUMERIC;
BEGIN
    IF TG_TABLE_NAME = 'orders' THEN
        target := NEW."id";
    ELSE
        target := NEW."order_id";
    END IF;

    SELECT "status", "shipment_type", "bulk_quantity", "planned_20ft", "planned_40ft" INTO parent
    FROM "orders" WHERE "id" = target;
    IF parent."shipment_type" = 'CONTAINER' THEN
        required := parent."planned_20ft" + parent."planned_40ft";
    ELSE
        required := parent."bulk_quantity";
    END IF;
    SELECT coalesce(sum("quantity"), 0) INTO shipped
    FROM "waybill_lines" WHERE "order_id" = target AND "released_at" IS NULL;

    IF shipped > required THEN
        RAISE EXCEPTION 'Committed waybills cannot ship more than the order requires'
            USING ERRCODE = 'check_violation';
    END IF;
    IF (shipped = 0 AND parent."status" IN ('PARTIALLY_SHIPPED', 'COMPLETED'))
        OR (shipped > 0 AND shipped < required AND parent."status" <> 'PARTIALLY_SHIPPED')
        OR (shipped > 0 AND shipped = required AND parent."status" <> 'COMPLETED') THEN
        RAISE EXCEPTION 'The order status must follow its committed waybills (shipped % of %, status %)',
            shipped, required, parent."status"
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "orders_check_shipment"
    AFTER UPDATE OF "status", "bulk_quantity", "planned_20ft", "planned_40ft" ON "orders"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "orders_check_shipment"();

CREATE CONSTRAINT TRIGGER "waybill_lines_check_shipment"
    AFTER INSERT OR UPDATE ON "waybill_lines"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "orders_check_shipment"();

-- 4.10 Defence in depth ------------------------------------------------------------
-- As for orders and operations: no role but the owner may DELETE or TRUNCATE
-- waybill records or the counter, or UPDATE revisions and recorded copies.
DO $$
DECLARE
    grant_row record;
BEGIN
    FOR grant_row IN
        SELECT DISTINCT table_name, privilege_type, grantee
        FROM information_schema.role_table_grants
        WHERE table_schema = current_schema()
          AND grantee <> current_user
          AND (
              (table_name IN ('waybills', 'waybill_lines', 'waybill_counters') AND privilege_type IN ('DELETE', 'TRUNCATE'))
              OR (table_name IN ('waybill_revisions', 'waybill_outputs') AND privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE'))
          )
    LOOP
        IF grant_row.grantee = 'PUBLIC' THEN
            EXECUTE format('REVOKE %s ON TABLE %I FROM PUBLIC', grant_row.privilege_type, grant_row.table_name);
        ELSE
            EXECUTE format('REVOKE %s ON TABLE %I FROM %I', grant_row.privilege_type, grant_row.table_name, grant_row.grantee);
        END IF;
    END LOOP;
END;
$$;
