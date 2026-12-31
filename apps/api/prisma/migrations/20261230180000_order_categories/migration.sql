-- Order categories (ADR 0016; client request 6).
--
-- An order is Local, Import, Multimodal, Export or Transport. Multimodal orders
-- take two optional references and Export orders an optional yes/no answer.
--
-- Existing orders are not touched: their category stays empty ("Not set").

-- ---------------------------------------------------------------------------
-- 1. Type and columns
-- ---------------------------------------------------------------------------

CREATE TYPE "order_category" AS ENUM ('LOCAL', 'IMPORT', 'MULTIMODAL', 'EXPORT', 'TRANSPORT');

ALTER TABLE "orders"
    ADD COLUMN "category" "order_category",
    ADD COLUMN "atd_rta_operation" TEXT,
    ADD COLUMN "esl_operation" TEXT,
    ADD COLUMN "partial_shipment" BOOLEAN;

-- ---------------------------------------------------------------------------
-- 2. Checks
-- ---------------------------------------------------------------------------

ALTER TABLE "orders"
    -- Each category takes only its own fields. IS NOT DISTINCT FROM, because a
    -- plain "=" is unknown, and so accepted, for an order without a category.
    ADD CONSTRAINT "orders_category_fields_chk" CHECK (
        (
            "category" IS NOT DISTINCT FROM 'MULTIMODAL'
            OR ("atd_rta_operation" IS NULL AND "esl_operation" IS NULL)
        )
        AND ("category" IS NOT DISTINCT FROM 'EXPORT' OR "partial_shipment" IS NULL)
    ),
    ADD CONSTRAINT "orders_atd_rta_operation_chk" CHECK (
        "atd_rta_operation" IS NULL
        OR ("atd_rta_operation" = btrim("atd_rta_operation") AND char_length("atd_rta_operation") BETWEEN 1 AND 100)
    ),
    ADD CONSTRAINT "orders_esl_operation_chk" CHECK (
        "esl_operation" IS NULL
        OR ("esl_operation" = btrim("esl_operation") AND char_length("esl_operation") BETWEEN 1 AND 100)
    );

-- ---------------------------------------------------------------------------
-- 3. Writes to an order
-- ---------------------------------------------------------------------------
-- As in 20261211120000_waybills, and:
--  * a new order needs a category; one that is set can change but not be cleared;
--  * the category and its fields are locked with a Completed order.

CREATE OR REPLACE FUNCTION "orders_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'PENDING' THEN
            RAISE EXCEPTION 'A new order starts as Pending' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."category" IS NULL THEN
            RAISE EXCEPTION 'A new order needs a category' USING ERRCODE = 'check_violation';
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
        IF OLD."category" IS NOT NULL AND NEW."category" IS NULL THEN
            RAISE EXCEPTION 'The category of an order can change but not be cleared'
                USING ERRCODE = 'check_violation';
        END IF;
        IF OLD."status" = 'COMPLETED' AND NEW."status" = 'COMPLETED' AND (
            NEW."order_date", NEW."agent_id", NEW."goods_description", NEW."remarks",
            NEW."bulk_quantity", NEW."bulk_quantity_unit", NEW."bulk_weight_tons",
            NEW."planned_20ft", NEW."planned_40ft",
            NEW."category", NEW."atd_rta_operation", NEW."esl_operation", NEW."partial_shipment"
        ) IS DISTINCT FROM (
            OLD."order_date", OLD."agent_id", OLD."goods_description", OLD."remarks",
            OLD."bulk_quantity", OLD."bulk_quantity_unit", OLD."bulk_weight_tons",
            OLD."planned_20ft", OLD."planned_40ft",
            OLD."category", OLD."atd_rta_operation", OLD."esl_operation", OLD."partial_shipment"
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
