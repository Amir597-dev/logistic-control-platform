-- Phase 4 - Order management
-- Orders identified by the manually entered Bill of Lading number, bulk or
-- container shipment details, the actual containers, the automatic File Cost
-- and Service Charge lines, and the status history. Rules confirmed for this
-- phase are recorded in docs/decisions/0006-phase-4-order-rules.md.
--
-- Sections 1-3 are the SQL Prisma generates for schema.prisma. Section 4
-- contains integrity rules Prisma cannot express; keep it when generating
-- later migrations (see docs/database.md).

-- ---------------------------------------------------------------------------
-- 1. Types and tables
-- ---------------------------------------------------------------------------

-- CreateEnum
CREATE TYPE "order_status" AS ENUM ('PENDING', 'PROCESSING', 'GOODS_IN_FREEZONE', 'PARTIALLY_SHIPPED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "shipment_type" AS ENUM ('BULK', 'CONTAINER');

-- CreateEnum
CREATE TYPE "container_size" AS ENUM ('FT20', 'FT40');

-- CreateEnum
CREATE TYPE "bulk_quantity_unit" AS ENUM ('MT', 'BAG', 'PIECE', 'UNIT');

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "order_date" DATE NOT NULL,
    "goods_description" TEXT NOT NULL,
    "remarks" TEXT,
    "shipment_type" "shipment_type" NOT NULL,
    "status" "order_status" NOT NULL DEFAULT 'PENDING',
    "bulk_quantity" DECIMAL(19,4),
    "bulk_quantity_unit" "bulk_quantity_unit",
    "bulk_weight_tons" DECIMAL(19,4),
    "planned_20ft" INTEGER,
    "planned_40ft" INTEGER,
    "created_by_user_id" UUID NOT NULL,
    "updated_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_containers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_id" UUID NOT NULL,
    "container_number" TEXT NOT NULL,
    "number_key" TEXT NOT NULL,
    "seal_number" TEXT NOT NULL,
    "size" "container_size" NOT NULL,
    "weight_kg" DECIMAL(19,4) NOT NULL,
    "order_open" BOOLEAN NOT NULL DEFAULT true,
    "removed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "order_containers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_charges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_id" UUID NOT NULL,
    "kind" "order_charge_kind" NOT NULL,
    "quantity" DECIMAL(19,4) NOT NULL,
    "rate_usd" DECIMAL(19,4) NOT NULL,
    "amount_usd" DECIMAL(19,4) NOT NULL,
    "order_charge_rate_id" UUID NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "superseded_at" TIMESTAMPTZ(3),
    "superseded_by_user_id" UUID,

    CONSTRAINT "order_charges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_status_changes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_id" UUID NOT NULL,
    "from_status" "order_status",
    "to_status" "order_status" NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changed_by_user_id" UUID,
    "reason" TEXT,

    CONSTRAINT "order_status_changes_pkey" PRIMARY KEY ("id")
);

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------

-- CreateIndex
CREATE UNIQUE INDEX "orders_order_number_key" ON "orders"("order_number");

-- CreateIndex
CREATE INDEX "orders_status_order_date_idx" ON "orders"("status", "order_date");

-- CreateIndex
CREATE INDEX "orders_order_date_idx" ON "orders"("order_date");

-- CreateIndex
CREATE INDEX "orders_customer_id_status_idx" ON "orders"("customer_id", "status");

-- CreateIndex
CREATE INDEX "orders_agent_id_status_idx" ON "orders"("agent_id", "status");

-- CreateIndex
CREATE INDEX "order_containers_order_id_idx" ON "order_containers"("order_id");

-- CreateIndex
CREATE INDEX "order_charges_order_id_superseded_at_idx" ON "order_charges"("order_id", "superseded_at");

-- CreateIndex
CREATE INDEX "order_status_changes_order_id_changed_at_idx" ON "order_status_changes"("order_id", "changed_at");

-- ---------------------------------------------------------------------------
-- 3. Foreign keys
-- ---------------------------------------------------------------------------

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_containers" ADD CONSTRAINT "order_containers_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_charges" ADD CONSTRAINT "order_charges_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_charges" ADD CONSTRAINT "order_charges_order_charge_rate_id_fkey" FOREIGN KEY ("order_charge_rate_id") REFERENCES "order_charge_rates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_charges" ADD CONSTRAINT "order_charges_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_charges" ADD CONSTRAINT "order_charges_superseded_by_user_id_fkey" FOREIGN KEY ("superseded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_status_changes" ADD CONSTRAINT "order_status_changes_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_status_changes" ADD CONSTRAINT "order_status_changes_changed_by_user_id_fkey" FOREIGN KEY ("changed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 4. Integrity rules not expressible in schema.prisma (keep in future migrations)
-- ---------------------------------------------------------------------------

-- 4.1 Orders (spec ORD 01-05) ------------------------------------------------

ALTER TABLE "orders"
    -- Same shape as ORDER_NUMBER_PATTERN in @lcs/contracts: capitals, single spaces.
    ADD CONSTRAINT "orders_order_number_chk" CHECK ("order_number" ~ '^[A-Z0-9][A-Z0-9 ./_-]{1,48}[A-Z0-9]$' AND "order_number" NOT LIKE '%  %'),
    ADD CONSTRAINT "orders_goods_description_chk" CHECK ("goods_description" = btrim("goods_description") AND char_length("goods_description") BETWEEN 1 AND 300),
    ADD CONSTRAINT "orders_remarks_chk" CHECK ("remarks" IS NULL OR char_length("remarks") BETWEEN 1 AND 1000),
    -- Charge rates are seeded from 2000-01-01, so every order date has a rate in force.
    ADD CONSTRAINT "orders_order_date_chk" CHECK ("order_date" >= DATE '2000-01-01'),
    ADD CONSTRAINT "orders_version_chk" CHECK ("version" >= 1),
    -- Exactly one detail set, matching the shipment type (spec ORD 03, ORD 04, ORD 05).
    ADD CONSTRAINT "orders_shipment_details_chk" CHECK (
        (
            "shipment_type" = 'BULK'
            AND "bulk_quantity" IS NOT NULL AND "bulk_quantity" > 0
            AND "bulk_quantity_unit" IS NOT NULL
            AND "bulk_weight_tons" IS NOT NULL AND "bulk_weight_tons" > 0
            AND "bulk_weight_tons" = round("bulk_weight_tons", 3)
            AND "planned_20ft" IS NULL AND "planned_40ft" IS NULL
        )
        OR
        (
            "shipment_type" = 'CONTAINER'
            AND "planned_20ft" IS NOT NULL AND "planned_20ft" BETWEEN 0 AND 500
            AND "planned_40ft" IS NOT NULL AND "planned_40ft" BETWEEN 0 AND 500
            AND "planned_20ft" + "planned_40ft" > 0
            AND "bulk_quantity" IS NULL AND "bulk_quantity_unit" IS NULL AND "bulk_weight_tons" IS NULL
        )
    );

-- Writes to an order:
--  * a new order starts as Pending; customer and agent must be active (spec
--    ORD 02). The rows are locked FOR SHARE, so an archive of the customer or
--    agent running at the same time waits and then sees this order;
--  * status changes follow the state machine of spec section 5.1 (ORD 08);
--  * the order number, customer and shipment type change only while Pending
--    (ADR 0006);
--  * a Completed order is locked (ORD 10): only its status may change, by
--    the reopen process of Phase 6.
CREATE FUNCTION "orders_check_write"() RETURNS trigger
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
                ('GOODS_IN_FREEZONE', 'PARTIALLY_SHIPPED'),
                ('GOODS_IN_FREEZONE', 'COMPLETED'),
                ('PARTIALLY_SHIPPED', 'COMPLETED'),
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

CREATE TRIGGER "orders_check_write"
    BEFORE INSERT OR UPDATE ON "orders"
    FOR EACH ROW EXECUTE FUNCTION "orders_check_write"();

-- 4.2 Containers (spec ORD 05; ADR 0006) ----------------------------------------

ALTER TABLE "order_containers"
    -- Same shape as CONTAINER_NUMBER_PATTERN in @lcs/contracts.
    ADD CONSTRAINT "order_containers_number_chk" CHECK ("container_number" ~ '^[A-Z0-9][A-Z0-9 -]{2,18}[A-Z0-9]$' AND "container_number" NOT LIKE '%  %'),
    -- The key is the letters and digits of the number (containerNumberKey in @lcs/contracts).
    ADD CONSTRAINT "order_containers_number_key_chk" CHECK ("number_key" = regexp_replace("container_number", '[^A-Z0-9]', '', 'g') AND char_length("number_key") BETWEEN 4 AND 20),
    ADD CONSTRAINT "order_containers_seal_number_chk" CHECK ("seal_number" = btrim("seal_number") AND char_length("seal_number") BETWEEN 1 AND 40),
    ADD CONSTRAINT "order_containers_weight_chk" CHECK ("weight_kg" > 0);

-- A container is on at most one open order at a time, and never twice on one
-- order. Reuse is allowed once the earlier order is Completed (ADR 0006).
CREATE UNIQUE INDEX "order_containers_number_open_key" ON "order_containers"("number_key") WHERE "removed_at" IS NULL AND "order_open";
CREATE UNIQUE INDEX "order_containers_order_number_key" ON "order_containers"("order_id", "number_key") WHERE "removed_at" IS NULL;

-- Writes to a container:
--  * only a container order takes containers, and a Completed order's
--    containers are locked;
--  * a container never moves to another order; a removed container stays
--    removed and unchanged (its history is kept);
--  * order_open always mirrors the order's status, so the partial unique
--    index above sees exactly the containers of open orders.
CREATE FUNCTION "order_containers_check_write"() RETURNS trigger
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
        END IF;
    END IF;

    NEW."order_open" := parent."status" <> 'COMPLETED';
    RETURN NEW;
END;
$$;

CREATE TRIGGER "order_containers_check_write"
    BEFORE INSERT OR UPDATE OR DELETE ON "order_containers"
    FOR EACH ROW EXECUTE FUNCTION "order_containers_check_write"();

-- When an order is completed or reopened, its containers follow. Reopening
-- fails with a unique violation if another open order took one of them.
CREATE FUNCTION "orders_sync_container_open"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE "order_containers"
    SET "order_open" = NEW."status" <> 'COMPLETED'
    WHERE "order_id" = NEW."id";
    RETURN NULL;
END;
$$;

CREATE TRIGGER "orders_sync_container_open"
    AFTER UPDATE OF "status" ON "orders"
    FOR EACH ROW
    WHEN ((OLD."status" = 'COMPLETED') IS DISTINCT FROM (NEW."status" = 'COMPLETED'))
    EXECUTE FUNCTION "orders_sync_container_open"();

-- Actual containers never exceed the plan of their size, and a bulk order has
-- none (spec ORD 05). Checked at commit, so one transaction may change the
-- plan and the containers in any order.
CREATE FUNCTION "orders_check_container_plan"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    target UUID;
    parent record;
    count_20 INTEGER;
    count_40 INTEGER;
BEGIN
    IF TG_TABLE_NAME = 'orders' THEN
        target := NEW."id";
    ELSE
        target := NEW."order_id";
    END IF;

    SELECT "shipment_type", "planned_20ft", "planned_40ft" INTO parent FROM "orders" WHERE "id" = target;
    SELECT count(*) FILTER (WHERE "size" = 'FT20'), count(*) FILTER (WHERE "size" = 'FT40')
    INTO count_20, count_40
    FROM "order_containers"
    WHERE "order_id" = target AND "removed_at" IS NULL;

    IF parent."shipment_type" = 'BULK' AND count_20 + count_40 > 0 THEN
        RAISE EXCEPTION 'A bulk order cannot have containers' USING ERRCODE = 'check_violation';
    END IF;
    IF parent."shipment_type" = 'CONTAINER'
        AND (count_20 > parent."planned_20ft" OR count_40 > parent."planned_40ft") THEN
        RAISE EXCEPTION 'An order cannot have more containers of a size than planned'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "order_containers_check_plan"
    AFTER INSERT OR UPDATE ON "order_containers"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "orders_check_container_plan"();

CREATE CONSTRAINT TRIGGER "orders_check_container_plan"
    AFTER UPDATE OF "shipment_type", "planned_20ft", "planned_40ft" ON "orders"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "orders_check_container_plan"();

-- 4.3 Automatic charges (spec OPS 06; ADR 0005) ---------------------------------

ALTER TABLE "order_charges"
    ADD CONSTRAINT "order_charges_quantity_chk" CHECK (
        "quantity" > 0
        AND ("kind" <> 'FILE_COST' OR "quantity" = 1)
        AND ("kind" NOT IN ('SERVICE_CHARGE_20FT', 'SERVICE_CHARGE_40FT') OR "quantity" = trunc("quantity"))
        AND ("kind" <> 'SERVICE_CHARGE_BULK_TON' OR "quantity" = round("quantity", 3))
    ),
    ADD CONSTRAINT "order_charges_rate_chk" CHECK ("rate_usd" > 0),
    -- Amounts are the quantity times the rate, rounded half away from zero to 4 decimals.
    ADD CONSTRAINT "order_charges_amount_chk" CHECK ("amount_usd" = round("quantity" * "rate_usd", 4)),
    ADD CONSTRAINT "order_charges_superseded_chk" CHECK (("superseded_at" IS NULL) = ("superseded_by_user_id" IS NULL));

-- One line in force per order and charge.
CREATE UNIQUE INDEX "order_charges_order_kind_current_key" ON "order_charges"("order_id", "kind") WHERE "superseded_at" IS NULL;

-- Charge lines are append-only: the only change allowed is superseding a line
-- in force, once. Every amount ever charged stays traceable.
CREATE FUNCTION "order_charges_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'UPDATE' THEN
        RAISE EXCEPTION 'order_charges is append-only; % is not permitted', TG_OP
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD."superseded_at" IS NOT NULL OR NEW."superseded_at" IS NULL OR (
        NEW."id", NEW."order_id", NEW."kind", NEW."quantity", NEW."rate_usd", NEW."amount_usd",
        NEW."order_charge_rate_id", NEW."created_by_user_id", NEW."created_at"
    ) IS DISTINCT FROM (
        OLD."id", OLD."order_id", OLD."kind", OLD."quantity", OLD."rate_usd", OLD."amount_usd",
        OLD."order_charge_rate_id", OLD."created_by_user_id", OLD."created_at"
    ) THEN
        RAISE EXCEPTION 'A charge line can only be superseded, once' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "order_charges_check_write"
    BEFORE UPDATE OR DELETE ON "order_charges"
    FOR EACH ROW EXECUTE FUNCTION "order_charges_check_write"();

CREATE TRIGGER "order_charges_prevent_truncate"
    BEFORE TRUNCATE ON "order_charges"
    FOR EACH STATEMENT EXECUTE FUNCTION "order_charges_check_write"();

-- 4.4 Status history ----------------------------------------------------------

ALTER TABLE "order_status_changes"
    ADD CONSTRAINT "order_status_changes_transition_chk" CHECK ("from_status" IS DISTINCT FROM "to_status"),
    ADD CONSTRAINT "order_status_changes_first_chk" CHECK ("from_status" IS NOT NULL OR "to_status" = 'PENDING'),
    ADD CONSTRAINT "order_status_changes_reason_chk" CHECK ("reason" IS NULL OR ("reason" = btrim("reason") AND char_length("reason") BETWEEN 1 AND 500));

CREATE FUNCTION "order_status_changes_prevent_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'order_status_changes is append-only; % is not permitted', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "order_status_changes_prevent_update_delete"
    BEFORE UPDATE OR DELETE ON "order_status_changes"
    FOR EACH ROW EXECUTE FUNCTION "order_status_changes_prevent_mutation"();

CREATE TRIGGER "order_status_changes_prevent_truncate"
    BEFORE TRUNCATE ON "order_status_changes"
    FOR EACH STATEMENT EXECUTE FUNCTION "order_status_changes_prevent_mutation"();

-- 4.5 Orders are never deleted (spec section 6.5) ------------------------------

CREATE FUNCTION "orders_prevent_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Orders are never deleted; % is not permitted', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "orders_prevent_delete"
    BEFORE DELETE ON "orders"
    FOR EACH ROW EXECUTE FUNCTION "orders_prevent_delete"();

CREATE TRIGGER "orders_prevent_truncate"
    BEFORE TRUNCATE ON "orders"
    FOR EACH STATEMENT EXECUTE FUNCTION "orders_prevent_delete"();

CREATE TRIGGER "order_containers_prevent_truncate"
    BEFORE TRUNCATE ON "order_containers"
    FOR EACH STATEMENT EXECUTE FUNCTION "orders_prevent_delete"();

-- Defence in depth, as for audit_events and the rate histories: no role but
-- the owner may DELETE or TRUNCATE order records, or UPDATE the status history.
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
              (table_name IN ('orders', 'order_containers', 'order_charges') AND privilege_type IN ('DELETE', 'TRUNCATE'))
              OR (table_name = 'order_status_changes' AND privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE'))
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

-- 4.6 Customers and agents with open orders cannot be archived (ADR 0006) -------
-- The archive takes the row lock before this check runs, and a new order
-- locks its customer and agent FOR SHARE (4.1), so the two cannot interleave.

CREATE FUNCTION "parties_prevent_archive_with_open_orders"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."archived_at" IS NULL AND NEW."archived_at" IS NOT NULL THEN
        IF TG_TABLE_NAME = 'customers' THEN
            PERFORM 1 FROM "orders" WHERE "customer_id" = NEW."id" AND "status" <> 'COMPLETED' LIMIT 1;
        ELSE
            PERFORM 1 FROM "orders" WHERE "agent_id" = NEW."id" AND "status" <> 'COMPLETED' LIMIT 1;
        END IF;
        IF FOUND THEN
            RAISE EXCEPTION 'A % with open orders cannot be archived', rtrim(TG_TABLE_NAME, 's')
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "customers_prevent_archive_with_open_orders"
    BEFORE UPDATE OF "archived_at" ON "customers"
    FOR EACH ROW EXECUTE FUNCTION "parties_prevent_archive_with_open_orders"();

CREATE TRIGGER "agents_prevent_archive_with_open_orders"
    BEFORE UPDATE OF "archived_at" ON "agents"
    FOR EACH ROW EXECUTE FUNCTION "parties_prevent_archive_with_open_orders"();
