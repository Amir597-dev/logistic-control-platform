-- Phase 5 - Operation and document management
-- Operations under an order with their File Number counters, versions
-- (version 1 as posted, then corrections), the document package and the
-- idempotency keys of duplicate-sensitive requests. Rules confirmed for this
-- phase are recorded in docs/decisions/0007-phase-5-operation-rules.md.
--
-- Sections 1-3 are the SQL Prisma generates for schema.prisma. Section 4
-- contains integrity rules Prisma cannot express; keep it when generating
-- later migrations (see docs/database.md).

-- ---------------------------------------------------------------------------
-- 1. Types and tables
-- ---------------------------------------------------------------------------

-- CreateEnum
CREATE TYPE "operation_type" AS ENUM ('DIRECT_SHIPMENT', 'FREE_ZONE_SHIPMENT');

-- CreateEnum
CREATE TYPE "document_category" AS ENUM ('INVOICE_ATTACHMENT', 'COMMERCIAL_INVOICE', 'PACKING_LIST', 'CERTIFICATE_OF_ORIGIN');

-- CreateTable
CREATE TABLE "operation_file_counters" (
    "customer_id" UUID NOT NULL,
    "last_sequence" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "operation_file_counters_pkey" PRIMARY KEY ("customer_id")
);

-- CreateTable
CREATE TABLE "operations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "file_number" TEXT NOT NULL,
    "file_sequence" INTEGER NOT NULL,
    "customer_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "operation_type" "operation_type" NOT NULL,
    "operation_date" DATE NOT NULL,
    "expense_type_id" UUID NOT NULL,
    "paid_by_employee_id" UUID NOT NULL,
    "free_time_days" INTEGER,
    "amount_djf" DECIMAL(19,4) NOT NULL,
    "exchange_rate_id" UUID NOT NULL,
    "units_per_usd" DECIMAL(19,8) NOT NULL,
    "amount_usd" DECIMAL(19,4) NOT NULL,
    "remarks" TEXT,
    "order_status_before" "order_status" NOT NULL,
    "order_status_after" "order_status" NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "updated_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operation_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "operation_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "amount_djf" DECIMAL(19,4) NOT NULL,
    "units_per_usd" DECIMAL(19,8) NOT NULL,
    "amount_usd" DECIMAL(19,4) NOT NULL,
    "free_time_days" INTEGER,
    "remarks" TEXT,
    "reason" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operation_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operation_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "operation_id" UUID NOT NULL,
    "category" "document_category" NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "operation_version" INTEGER NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    "uploaded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "replaced_at" TIMESTAMPTZ(3),
    "replaced_by_user_id" UUID,

    CONSTRAINT "operation_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "user_id" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "resource_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("user_id","scope","key")
);

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------

-- CreateIndex
CREATE UNIQUE INDEX "operations_file_number_key" ON "operations"("file_number");

-- CreateIndex
CREATE INDEX "operations_order_id_operation_date_idx" ON "operations"("order_id", "operation_date");

-- CreateIndex
CREATE INDEX "operations_operation_date_idx" ON "operations"("operation_date");

-- CreateIndex
CREATE INDEX "operations_expense_type_id_operation_date_idx" ON "operations"("expense_type_id", "operation_date");

-- CreateIndex
CREATE INDEX "operations_paid_by_employee_id_operation_date_idx" ON "operations"("paid_by_employee_id", "operation_date");

-- CreateIndex
CREATE UNIQUE INDEX "operations_customer_id_file_sequence_key" ON "operations"("customer_id", "file_sequence");

-- CreateIndex
CREATE UNIQUE INDEX "operation_versions_operation_id_version_key" ON "operation_versions"("operation_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "operation_documents_storage_key_key" ON "operation_documents"("storage_key");

-- CreateIndex
CREATE INDEX "operation_documents_operation_id_replaced_at_idx" ON "operation_documents"("operation_id", "replaced_at");

-- CreateIndex
CREATE INDEX "idempotency_keys_created_at_idx" ON "idempotency_keys"("created_at");

-- ---------------------------------------------------------------------------
-- 3. Foreign keys
-- ---------------------------------------------------------------------------

-- AddForeignKey
ALTER TABLE "operation_file_counters" ADD CONSTRAINT "operation_file_counters_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operations" ADD CONSTRAINT "operations_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operations" ADD CONSTRAINT "operations_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operations" ADD CONSTRAINT "operations_expense_type_id_fkey" FOREIGN KEY ("expense_type_id") REFERENCES "expense_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operations" ADD CONSTRAINT "operations_paid_by_employee_id_fkey" FOREIGN KEY ("paid_by_employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operations" ADD CONSTRAINT "operations_exchange_rate_id_fkey" FOREIGN KEY ("exchange_rate_id") REFERENCES "exchange_rates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operations" ADD CONSTRAINT "operations_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operations" ADD CONSTRAINT "operations_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operation_versions" ADD CONSTRAINT "operation_versions_operation_id_fkey" FOREIGN KEY ("operation_id") REFERENCES "operations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operation_versions" ADD CONSTRAINT "operation_versions_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operation_documents" ADD CONSTRAINT "operation_documents_operation_id_fkey" FOREIGN KEY ("operation_id") REFERENCES "operations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operation_documents" ADD CONSTRAINT "operation_documents_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operation_documents" ADD CONSTRAINT "operation_documents_replaced_by_user_id_fkey" FOREIGN KEY ("replaced_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 4. Integrity rules not expressible in schema.prisma (keep in future migrations)
-- ---------------------------------------------------------------------------

-- 4.1 File Number counters (spec OPS 03; ADR 0005, ADR 0007) ----------------------
-- One row per customer, allocated with INSERT ... ON CONFLICT DO UPDATE inside
-- the transaction that creates the operation: the row lock serialises
-- concurrent operations of a customer, and a rolled-back operation releases
-- its number, so numbers are never skipped or reused.

ALTER TABLE "operation_file_counters"
    ADD CONSTRAINT "operation_file_counters_sequence_chk" CHECK ("last_sequence" BETWEEN 1 AND 999999);

CREATE FUNCTION "operation_file_counters_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'UPDATE' THEN
        RAISE EXCEPTION 'File Number counters are never deleted; % is not permitted', TG_OP
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW."customer_id" <> OLD."customer_id" OR NEW."last_sequence" <> OLD."last_sequence" + 1 THEN
        RAISE EXCEPTION 'A File Number counter only moves forward by one'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "operation_file_counters_check_write"
    BEFORE UPDATE OR DELETE ON "operation_file_counters"
    FOR EACH ROW EXECUTE FUNCTION "operation_file_counters_check_write"();

CREATE TRIGGER "operation_file_counters_prevent_truncate"
    BEFORE TRUNCATE ON "operation_file_counters"
    FOR EACH STATEMENT EXECUTE FUNCTION "operation_file_counters_check_write"();

-- 4.2 Operations (spec OPS 01-08) ------------------------------------------------

ALTER TABLE "operations"
    -- Same shape as FILE_NUMBER_PATTERN in @lcs/contracts.
    ADD CONSTRAINT "operations_file_number_chk" CHECK (
        "file_number" ~ '^[A-Z]{2,5}-[0-9]{6}$'
        AND right("file_number", 6) = lpad("file_sequence"::TEXT, 6, '0')
    ),
    ADD CONSTRAINT "operations_file_sequence_chk" CHECK ("file_sequence" BETWEEN 1 AND 999999),
    ADD CONSTRAINT "operations_operation_date_chk" CHECK ("operation_date" >= DATE '2000-01-01'),
    ADD CONSTRAINT "operations_free_time_chk" CHECK ("free_time_days" IS NULL OR "free_time_days" BETWEEN 1 AND 365),
    ADD CONSTRAINT "operations_amount_djf_chk" CHECK ("amount_djf" > 0 AND "amount_djf" = round("amount_djf", 2)),
    ADD CONSTRAINT "operations_units_per_usd_chk" CHECK ("units_per_usd" > 0),
    -- amount_usd is amount_djf / units_per_usd rounded half up to 4 decimals,
    -- checked with exact multiplication (no intermediate rounding).
    ADD CONSTRAINT "operations_amount_usd_chk" CHECK (
        ("amount_usd" - 0.00005) * "units_per_usd" <= "amount_djf"
        AND "amount_djf" < ("amount_usd" + 0.00005) * "units_per_usd"
    ),
    ADD CONSTRAINT "operations_remarks_chk" CHECK ("remarks" IS NULL OR char_length("remarks") BETWEEN 1 AND 1000),
    ADD CONSTRAINT "operations_version_chk" CHECK ("version" >= 1),
    -- Posting moves an order forward only (spec section 5.1) and never into or out of Completed.
    ADD CONSTRAINT "operations_status_effect_chk" CHECK (
        ("order_status_before", "order_status_after") IN (
            ('PENDING'::"order_status", 'PROCESSING'::"order_status"),
            ('PENDING', 'GOODS_IN_FREEZONE'),
            ('PROCESSING', 'PROCESSING'),
            ('PROCESSING', 'GOODS_IN_FREEZONE'),
            ('GOODS_IN_FREEZONE', 'GOODS_IN_FREEZONE'),
            ('PARTIALLY_SHIPPED', 'PARTIALLY_SHIPPED')
        )
    );

-- Writes to an operation:
--  * a new operation belongs to an order that is not Completed and whose
--    status already is the stored "after" status (the service moves the order
--    first, in the same transaction); the status effect follows ADR 0007:
--    Pending -> Processing, and No9 Approved -> Goods in Freezone;
--  * the File Number is the customer's locked initials and an allocated
--    sequence of that customer;
--  * the Expense Type and Paid by employee are active; Free Time is set
--    exactly for Delivery Order; the rate is the DJF rate in force on the
--    operation date;
--  * afterwards only the amount, Free Time, remarks and the "updated" columns
--    change, as a new version (a correction); everything else is immutable;
--  * operations are never deleted.
CREATE FUNCTION "operations_check_write"() RETURNS trigger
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
            RAISE EXCEPTION 'Only the amount, Free Time and remarks of an operation can be corrected'
                USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."version" <> OLD."version" + 1 THEN
            RAISE EXCEPTION 'A correction creates the next version' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "operations_check_write"
    BEFORE INSERT OR UPDATE OR DELETE ON "operations"
    FOR EACH ROW EXECUTE FUNCTION "operations_check_write"();

CREATE FUNCTION "operations_prevent_truncate"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% is append-only; TRUNCATE is not permitted', TG_TABLE_NAME
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "operations_prevent_truncate"
    BEFORE TRUNCATE ON "operations"
    FOR EACH STATEMENT EXECUTE FUNCTION "operations_prevent_truncate"();

-- 4.3 Versions (spec OPS 08) -------------------------------------------------------

ALTER TABLE "operation_versions"
    ADD CONSTRAINT "operation_versions_version_chk" CHECK ("version" >= 1),
    ADD CONSTRAINT "operation_versions_reason_chk" CHECK (
        ("version" = 1 AND "reason" IS NULL)
        OR ("version" > 1 AND "reason" IS NOT NULL AND "reason" = btrim("reason") AND char_length("reason") BETWEEN 1 AND 500)
    ),
    ADD CONSTRAINT "operation_versions_free_time_chk" CHECK ("free_time_days" IS NULL OR "free_time_days" BETWEEN 1 AND 365),
    ADD CONSTRAINT "operation_versions_amount_djf_chk" CHECK ("amount_djf" > 0 AND "amount_djf" = round("amount_djf", 2)),
    ADD CONSTRAINT "operation_versions_units_per_usd_chk" CHECK ("units_per_usd" > 0),
    ADD CONSTRAINT "operation_versions_amount_usd_chk" CHECK (
        ("amount_usd" - 0.00005) * "units_per_usd" <= "amount_djf"
        AND "amount_djf" < ("amount_usd" + 0.00005) * "units_per_usd"
    ),
    ADD CONSTRAINT "operation_versions_remarks_chk" CHECK ("remarks" IS NULL OR char_length("remarks") BETWEEN 1 AND 1000);

CREATE FUNCTION "operation_versions_prevent_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'operation_versions is append-only; % is not permitted', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "operation_versions_prevent_update_delete"
    BEFORE UPDATE OR DELETE ON "operation_versions"
    FOR EACH ROW EXECUTE FUNCTION "operation_versions_prevent_mutation"();

CREATE TRIGGER "operation_versions_prevent_truncate"
    BEFORE TRUNCATE ON "operation_versions"
    FOR EACH STATEMENT EXECUTE FUNCTION "operation_versions_prevent_mutation"();

-- 4.4 Documents (spec OPS 04, section 7.6) ----------------------------------------

ALTER TABLE "operation_documents"
    ADD CONSTRAINT "operation_documents_file_name_chk" CHECK ("file_name" = btrim("file_name") AND char_length("file_name") BETWEEN 1 AND 255),
    ADD CONSTRAINT "operation_documents_content_type_chk" CHECK ("content_type" = 'application/pdf'),
    ADD CONSTRAINT "operation_documents_size_chk" CHECK ("size_bytes" BETWEEN 1 AND 104857600),
    ADD CONSTRAINT "operation_documents_sha256_chk" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT "operation_documents_storage_key_chk" CHECK ("storage_key" ~ '^operation-documents/[a-z0-9/_-]+$'),
    ADD CONSTRAINT "operation_documents_version_chk" CHECK ("operation_version" >= 1),
    ADD CONSTRAINT "operation_documents_replaced_chk" CHECK (("replaced_at" IS NULL) = ("replaced_by_user_id" IS NULL));

-- One document in force per category of an operation.
CREATE UNIQUE INDEX "operation_documents_operation_category_current_key" ON "operation_documents"("operation_id", "category") WHERE "replaced_at" IS NULL;

-- Documents are append-only: a new document is added at the operation's
-- current version, and the only change allowed is marking a document in
-- force as replaced, once. Files are never deleted.
CREATE FUNCTION "operation_documents_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    current_version INTEGER;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."replaced_at" IS NOT NULL THEN
            RAISE EXCEPTION 'A new document is in force' USING ERRCODE = 'check_violation';
        END IF;
        SELECT "version" INTO current_version FROM "operations" WHERE "id" = NEW."operation_id";
        IF NEW."operation_version" <> current_version THEN
            RAISE EXCEPTION 'A document is added at the current operation version'
                USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;
    IF TG_OP <> 'UPDATE' OR OLD."replaced_at" IS NOT NULL OR NEW."replaced_at" IS NULL OR (
        NEW."id", NEW."operation_id", NEW."category", NEW."file_name", NEW."content_type",
        NEW."size_bytes", NEW."sha256", NEW."storage_key", NEW."operation_version",
        NEW."uploaded_by_user_id", NEW."uploaded_at"
    ) IS DISTINCT FROM (
        OLD."id", OLD."operation_id", OLD."category", OLD."file_name", OLD."content_type",
        OLD."size_bytes", OLD."sha256", OLD."storage_key", OLD."operation_version",
        OLD."uploaded_by_user_id", OLD."uploaded_at"
    ) THEN
        RAISE EXCEPTION 'A document can only be marked replaced, once' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "operation_documents_check_write"
    BEFORE INSERT OR UPDATE OR DELETE ON "operation_documents"
    FOR EACH ROW EXECUTE FUNCTION "operation_documents_check_write"();

CREATE TRIGGER "operation_documents_prevent_truncate"
    BEFORE TRUNCATE ON "operation_documents"
    FOR EACH STATEMENT EXECUTE FUNCTION "operations_prevent_truncate"();

-- 4.5 Consistency checked at commit ------------------------------------------------
-- Every operation has a PDF Invoice Attachment in force (spec OPS 04: required
-- before posting; ADR 0007: posting is creation), and its current amount fields
-- are exactly its latest version, with versions 1..n all present.

CREATE FUNCTION "operations_check_consistency"() RETURNS trigger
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

    SELECT "version", "amount_djf", "units_per_usd", "amount_usd", "free_time_days", "remarks"
    INTO op FROM "operations" WHERE "id" = target;

    PERFORM 1 FROM "operation_documents"
    WHERE "operation_id" = target AND "category" = 'INVOICE_ATTACHMENT' AND "replaced_at" IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'An operation needs a PDF Invoice Attachment' USING ERRCODE = 'check_violation';
    END IF;

    SELECT count(*) INTO version_count FROM "operation_versions" WHERE "operation_id" = target;
    SELECT "amount_djf", "units_per_usd", "amount_usd", "free_time_days", "remarks" INTO latest
    FROM "operation_versions" WHERE "operation_id" = target AND "version" = op."version";
    IF version_count <> op."version" OR NOT FOUND OR (
        latest."amount_djf", latest."units_per_usd", latest."amount_usd", latest."free_time_days", latest."remarks"
    ) IS DISTINCT FROM (
        op."amount_djf", op."units_per_usd", op."amount_usd", op."free_time_days", op."remarks"
    ) THEN
        RAISE EXCEPTION 'An operation must match its latest version' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "operations_check_consistency"
    AFTER INSERT OR UPDATE ON "operations"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "operations_check_consistency"();

CREATE CONSTRAINT TRIGGER "operation_documents_check_consistency"
    AFTER UPDATE ON "operation_documents"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "operations_check_consistency"();

-- 4.6 Idempotency keys (spec section 7.5) --------------------------------------------

ALTER TABLE "idempotency_keys"
    ADD CONSTRAINT "idempotency_keys_scope_chk" CHECK ("scope" ~ '^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$'),
    ADD CONSTRAINT "idempotency_keys_key_chk" CHECK (char_length("key") BETWEEN 8 AND 200),
    ADD CONSTRAINT "idempotency_keys_request_hash_chk" CHECK ("request_hash" ~ '^[0-9a-f]{64}$');

-- 4.7 Defence in depth --------------------------------------------------------------
-- As for orders: no role but the owner may DELETE or TRUNCATE operation records
-- or counters, or UPDATE the version history.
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
              (table_name IN ('operations', 'operation_documents', 'operation_file_counters') AND privilege_type IN ('DELETE', 'TRUNCATE'))
              OR (table_name = 'operation_versions' AND privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE'))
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
