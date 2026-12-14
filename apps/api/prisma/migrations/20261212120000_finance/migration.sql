-- Phase 7 - Financial workflows
-- The ledger (deposits, expenses, automatic order-charge and operation
-- postings, invoice payments and reversals) with its documents and number
-- counters, and internal invoices with their lines and payments. Balances are
-- never stored: they are summed from the ledger. Existing order charges and
-- operations are back-posted in section 5.
-- Rules confirmed for this phase are recorded in
-- docs/decisions/0009-phase-7-financial-rules.md.
--
-- Sections 1-3 are the SQL Prisma generates for schema.prisma. Section 4
-- contains integrity rules Prisma cannot express; keep it when generating
-- later migrations (see docs/database.md). Section 5 migrates data.

-- ---------------------------------------------------------------------------
-- 1. Types and tables
-- ---------------------------------------------------------------------------

-- CreateEnum
CREATE TYPE "ledger_account_type" AS ENUM ('CUSTOMER', 'EMPLOYEE');

-- CreateEnum
CREATE TYPE "ledger_entry_kind" AS ENUM ('DEPOSIT', 'EXPENSE', 'ORDER_CHARGE', 'OPERATION_EXPENSE', 'OPERATION_ADJUSTMENT', 'INVOICE_PAYMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "ledger_direction" AS ENUM ('CREDIT', 'DEBIT');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('CASH', 'BANK');

-- CreateEnum
CREATE TYPE "expense_scope" AS ENUM ('ORDER', 'OTHER');

-- CreateEnum
CREATE TYPE "reversal_reason" AS ENUM ('WRONG_ACCOUNT', 'WRONG_AMOUNT', 'WRONG_CURRENCY_OR_RATE', 'WRONG_DATE', 'DUPLICATE', 'OTHER', 'SOURCE_CORRECTED');

-- CreateEnum
CREATE TYPE "invoice_status" AS ENUM ('ISSUED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED');

-- CreateTable
CREATE TABLE "finance_counters" (
    "series" TEXT NOT NULL,
    "last_sequence" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "finance_counters_pkey" PRIMARY KEY ("series")
);

-- CreateTable
CREATE TABLE "ledger_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "account_type" "ledger_account_type" NOT NULL,
    "customer_id" UUID,
    "employee_id" UUID,
    "kind" "ledger_entry_kind" NOT NULL,
    "direction" "ledger_direction" NOT NULL,
    "transaction_date" DATE NOT NULL,
    "currency" "currency" NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "units_per_usd" DECIMAL(19,8) NOT NULL,
    "exchange_rate_id" UUID,
    "amount_usd" DECIMAL(19,4) NOT NULL,
    "payment_method" "payment_method",
    "bank_reference" TEXT,
    "remarks" TEXT,
    "expense_scope" "expense_scope",
    "expense_type_id" UUID,
    "order_id" UUID,
    "operation_id" UUID,
    "operation_version" INTEGER,
    "order_charge_id" UUID,
    "reverses_id" UUID,
    "reversal_reason" "reversal_reason",
    "reversal_explanation" TEXT,
    "posted_by_user_id" UUID NOT NULL,
    "posted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ledger_transaction_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    "uploaded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "customer_id" UUID NOT NULL,
    "order_id" UUID,
    "issue_date" DATE NOT NULL,
    "notes" TEXT,
    "total_usd" DECIMAL(19,4) NOT NULL,
    "paid_usd" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "status" "invoice_status" NOT NULL DEFAULT 'ISSUED',
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_user_id" UUID,
    "cancellation_reason" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "invoice_id" UUID NOT NULL,
    "line_number" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(19,4) NOT NULL,
    "unit_price_usd" DECIMAL(19,4) NOT NULL,
    "amount_usd" DECIMAL(19,4) NOT NULL,
    "order_charge_id" UUID,
    "operation_id" UUID,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "invoice_id" UUID NOT NULL,
    "ledger_transaction_id" UUID NOT NULL,
    "recorded_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_payments_pkey" PRIMARY KEY ("id")
);

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transactions_number_key" ON "ledger_transactions"("number");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transactions_sequence_key" ON "ledger_transactions"("sequence");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transactions_reverses_id_key" ON "ledger_transactions"("reverses_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_customer_id_sequence_idx" ON "ledger_transactions"("customer_id", "sequence");

-- CreateIndex
CREATE INDEX "ledger_transactions_employee_id_sequence_idx" ON "ledger_transactions"("employee_id", "sequence");

-- CreateIndex
CREATE INDEX "ledger_transactions_customer_id_transaction_date_idx" ON "ledger_transactions"("customer_id", "transaction_date");

-- CreateIndex
CREATE INDEX "ledger_transactions_employee_id_transaction_date_idx" ON "ledger_transactions"("employee_id", "transaction_date");

-- CreateIndex
CREATE INDEX "ledger_transactions_transaction_date_idx" ON "ledger_transactions"("transaction_date");

-- CreateIndex
CREATE INDEX "ledger_transactions_kind_transaction_date_idx" ON "ledger_transactions"("kind", "transaction_date");

-- CreateIndex
CREATE INDEX "ledger_transactions_order_id_idx" ON "ledger_transactions"("order_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_operation_id_idx" ON "ledger_transactions"("operation_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_order_charge_id_idx" ON "ledger_transactions"("order_charge_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_documents_ledger_transaction_id_key" ON "ledger_documents"("ledger_transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_documents_storage_key_key" ON "ledger_documents"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_sequence_key" ON "invoices"("sequence");

-- CreateIndex
CREATE INDEX "invoices_customer_id_issue_date_idx" ON "invoices"("customer_id", "issue_date");

-- CreateIndex
CREATE INDEX "invoices_order_id_idx" ON "invoices"("order_id");

-- CreateIndex
CREATE INDEX "invoices_status_issue_date_idx" ON "invoices"("status", "issue_date");

-- CreateIndex
CREATE INDEX "invoices_issue_date_idx" ON "invoices"("issue_date");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_lines_invoice_id_line_number_key" ON "invoice_lines"("invoice_id", "line_number");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_payments_number_key" ON "invoice_payments"("number");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_payments_sequence_key" ON "invoice_payments"("sequence");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_payments_ledger_transaction_id_key" ON "invoice_payments"("ledger_transaction_id");

-- CreateIndex
CREATE INDEX "invoice_payments_invoice_id_idx" ON "invoice_payments"("invoice_id");

-- ---------------------------------------------------------------------------
-- 3. Foreign keys
-- ---------------------------------------------------------------------------

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_exchange_rate_id_fkey" FOREIGN KEY ("exchange_rate_id") REFERENCES "exchange_rates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_expense_type_id_fkey" FOREIGN KEY ("expense_type_id") REFERENCES "expense_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_operation_id_fkey" FOREIGN KEY ("operation_id") REFERENCES "operations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_order_charge_id_fkey" FOREIGN KEY ("order_charge_id") REFERENCES "order_charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_reverses_id_fkey" FOREIGN KEY ("reverses_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_posted_by_user_id_fkey" FOREIGN KEY ("posted_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_documents" ADD CONSTRAINT "ledger_documents_ledger_transaction_id_fkey" FOREIGN KEY ("ledger_transaction_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_documents" ADD CONSTRAINT "ledger_documents_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_order_charge_id_fkey" FOREIGN KEY ("order_charge_id") REFERENCES "order_charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_operation_id_fkey" FOREIGN KEY ("operation_id") REFERENCES "operations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_payments" ADD CONSTRAINT "invoice_payments_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_payments" ADD CONSTRAINT "invoice_payments_ledger_transaction_id_fkey" FOREIGN KEY ("ledger_transaction_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_payments" ADD CONSTRAINT "invoice_payments_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 4. Integrity rules not expressible in schema.prisma (keep in future migrations)
-- ---------------------------------------------------------------------------

-- 4.1 Number counters (ADR 0009) ---------------------------------------------------
-- One row per series, allocated with INSERT ... ON CONFLICT DO UPDATE inside
-- the posting transaction: the row lock serialises concurrent postings of a
-- series, and a rolled-back posting releases its number, so numbers are never
-- skipped or reused. Because the ledger counter is taken by every posting,
-- ledger sequence order is also commit order (the basis of balance before /
-- after).

ALTER TABLE "finance_counters"
    ADD CONSTRAINT "finance_counters_series_chk" CHECK ("series" IN ('LEDGER', 'INVOICE', 'PAYMENT')),
    ADD CONSTRAINT "finance_counters_sequence_chk" CHECK ("last_sequence" BETWEEN 1 AND 999999);

CREATE FUNCTION "finance_counters_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'UPDATE' THEN
        RAISE EXCEPTION 'Finance counters are never deleted; % is not permitted', TG_OP
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW."series" <> OLD."series" OR NEW."last_sequence" <> OLD."last_sequence" + 1 THEN
        RAISE EXCEPTION 'A finance counter only moves forward by one' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "finance_counters_check_write"
    BEFORE UPDATE OR DELETE ON "finance_counters"
    FOR EACH ROW EXECUTE FUNCTION "finance_counters_check_write"();

CREATE TRIGGER "finance_counters_prevent_truncate"
    BEFORE TRUNCATE ON "finance_counters"
    FOR EACH STATEMENT EXECUTE FUNCTION "finance_counters_check_write"();

-- Shared by the append-only finance tables.
CREATE FUNCTION "finance_prevent_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% is append-only; % is not permitted', TG_TABLE_NAME, TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

-- 4.2 Ledger transactions (spec FIN 01-11, section 5.4) -----------------------------

ALTER TABLE "ledger_transactions"
    ADD CONSTRAINT "ledger_transactions_number_chk" CHECK ("number" = 'FTX-' || lpad("sequence"::TEXT, 6, '0')),
    ADD CONSTRAINT "ledger_transactions_sequence_chk" CHECK ("sequence" BETWEEN 1 AND 999999),
    -- Exactly one account owner (FIN 02).
    ADD CONSTRAINT "ledger_transactions_account_chk" CHECK (
        ("account_type" = 'CUSTOMER' AND "customer_id" IS NOT NULL AND "employee_id" IS NULL)
        OR ("account_type" = 'EMPLOYEE' AND "employee_id" IS NOT NULL AND "customer_id" IS NULL)
    ),
    ADD CONSTRAINT "ledger_transactions_amounts_chk" CHECK ("amount" > 0 AND "amount_usd" > 0 AND "units_per_usd" > 0),
    -- USD carries rate 1 and no rate record; ETB and DJF carry the rate record applied (FIN 03).
    ADD CONSTRAINT "ledger_transactions_rate_chk" CHECK (
        ("currency" = 'USD' AND "units_per_usd" = 1 AND "exchange_rate_id" IS NULL)
        OR ("currency" <> 'USD' AND "exchange_rate_id" IS NOT NULL)
    ),
    -- amount_usd = amount / units_per_usd rounded half up to 4 decimals, checked with exact
    -- multiplication. An operation adjustment is the difference of two such roundings.
    ADD CONSTRAINT "ledger_transactions_amount_usd_chk" CHECK (
        "kind" = 'OPERATION_ADJUSTMENT'
        OR (
            ("amount_usd" - 0.00005) * "units_per_usd" <= "amount"
            AND "amount" < ("amount_usd" + 0.00005) * "units_per_usd"
        )
    ),
    ADD CONSTRAINT "ledger_transactions_date_chk" CHECK ("transaction_date" >= DATE '2000-01-01'),
    -- Same shapes as the request rules in @lcs/contracts.
    ADD CONSTRAINT "ledger_transactions_bank_reference_chk" CHECK (
        "bank_reference" IS NULL
        OR ("bank_reference" = btrim("bank_reference") AND char_length("bank_reference") BETWEEN 1 AND 100)
    ),
    ADD CONSTRAINT "ledger_transactions_remarks_chk" CHECK (
        "remarks" IS NULL OR ("remarks" = btrim("remarks") AND char_length("remarks") BETWEEN 1 AND 500)
    ),
    ADD CONSTRAINT "ledger_transactions_reversal_explanation_chk" CHECK (
        "reversal_explanation" IS NULL
        OR ("reversal_explanation" = btrim("reversal_explanation") AND char_length("reversal_explanation") BETWEEN 1 AND 500)
    ),
    -- A bank payment carries its bank reference (ADR 0009).
    ADD CONSTRAINT "ledger_transactions_bank_chk" CHECK ("payment_method" IS DISTINCT FROM 'BANK' OR "bank_reference" IS NOT NULL),
    ADD CONSTRAINT "ledger_transactions_operation_version_chk" CHECK ("operation_version" IS NULL OR "operation_version" >= 1),
    -- What each kind of entry carries.
    ADD CONSTRAINT "ledger_transactions_shape_chk" CHECK (
        (
            "kind" = 'DEPOSIT' AND "direction" = 'CREDIT'
            AND "payment_method" IS NOT NULL AND "remarks" IS NOT NULL
            AND "expense_scope" IS NULL AND "expense_type_id" IS NULL AND "order_id" IS NULL
            AND "operation_id" IS NULL AND "operation_version" IS NULL AND "order_charge_id" IS NULL
            AND "reverses_id" IS NULL AND "reversal_reason" IS NULL AND "reversal_explanation" IS NULL
        )
        OR (
            "kind" = 'EXPENSE' AND "direction" = 'DEBIT'
            AND "payment_method" IS NOT NULL AND "remarks" IS NOT NULL
            AND "expense_scope" IS NOT NULL AND "expense_type_id" IS NOT NULL
            AND ("expense_scope" = 'ORDER') = ("order_id" IS NOT NULL)
            AND ("operation_id" IS NULL OR "order_id" IS NOT NULL)
            AND "operation_version" IS NULL AND "order_charge_id" IS NULL
            AND "reverses_id" IS NULL AND "reversal_reason" IS NULL AND "reversal_explanation" IS NULL
        )
        OR (
            "kind" = 'ORDER_CHARGE' AND "direction" = 'DEBIT' AND "account_type" = 'CUSTOMER'
            AND "currency" = 'USD' AND "order_id" IS NOT NULL AND "order_charge_id" IS NOT NULL
            AND "payment_method" IS NULL AND "bank_reference" IS NULL
            AND "expense_scope" IS NULL AND "expense_type_id" IS NULL
            AND "operation_id" IS NULL AND "operation_version" IS NULL
            AND "reverses_id" IS NULL AND "reversal_reason" IS NULL AND "reversal_explanation" IS NULL
        )
        OR (
            "kind" IN ('OPERATION_EXPENSE', 'OPERATION_ADJUSTMENT')
            AND ("kind" = 'OPERATION_ADJUSTMENT' OR "direction" = 'DEBIT')
            AND "currency" = 'DJF' AND "order_id" IS NOT NULL AND "operation_id" IS NOT NULL
            AND "operation_version" IS NOT NULL AND "expense_type_id" IS NOT NULL
            AND "payment_method" IS NULL AND "bank_reference" IS NULL AND "expense_scope" IS NULL
            AND "order_charge_id" IS NULL
            AND "reverses_id" IS NULL AND "reversal_reason" IS NULL AND "reversal_explanation" IS NULL
        )
        OR (
            "kind" = 'INVOICE_PAYMENT' AND "direction" = 'CREDIT' AND "account_type" = 'CUSTOMER'
            AND "payment_method" IS NOT NULL
            AND "expense_scope" IS NULL AND "expense_type_id" IS NULL AND "order_id" IS NULL
            AND "operation_id" IS NULL AND "operation_version" IS NULL AND "order_charge_id" IS NULL
            AND "reverses_id" IS NULL AND "reversal_reason" IS NULL AND "reversal_explanation" IS NULL
        )
        OR (
            "kind" = 'REVERSAL'
            AND "reverses_id" IS NOT NULL AND "reversal_reason" IS NOT NULL AND "reversal_explanation" IS NOT NULL
            AND "payment_method" IS NULL AND "bank_reference" IS NULL
        )
    );

-- Ledger entries are written once and never change (FIN 01):
--  * the number was allocated from the LEDGER counter;
--  * automatic entries match their source: an order charge line in force of
--    the order, posted to the order's customer at the line's amount; an
--    operation entry carries the operation's order, expense type and rate
--    snapshot and belongs to its customer or Paid-by employee; an operation
--    expense posts the amounts of the version it names;
--  * a customer's order-related expense names an order of that customer, and
--    a linked operation belongs to that order;
--  * a reversal cancels one entry that is not itself a reversal: same account,
--    amounts, currency, rate and references, opposite direction, not dated
--    before it. Operation entries are corrected at source and never reversed;
--    order charges are reversed only automatically (SOURCE_CORRECTED), when
--    their line is superseded or the order moved to another customer; manual
--    entries and payments only by hand (ADR 0009).
CREATE FUNCTION "ledger_transactions_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    allocated INTEGER;
    source record;
    original record;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Ledger transactions are immutable; reverse them instead (% is not permitted)', TG_OP
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT "last_sequence" INTO allocated FROM "finance_counters" WHERE "series" = 'LEDGER';
    IF allocated IS NULL OR NEW."sequence" > allocated THEN
        RAISE EXCEPTION 'The ledger number was not allocated' USING ERRCODE = 'check_violation';
    END IF;

    IF NEW."kind" = 'ORDER_CHARGE' THEN
        SELECT c."order_id", c."amount_usd", c."superseded_at", o."customer_id" INTO source
        FROM "order_charges" c JOIN "orders" o ON o."id" = c."order_id"
        WHERE c."id" = NEW."order_charge_id";
        IF source."order_id" IS DISTINCT FROM NEW."order_id" OR source."superseded_at" IS NOT NULL
            OR source."customer_id" IS DISTINCT FROM NEW."customer_id"
            OR source."amount_usd" IS DISTINCT FROM NEW."amount_usd" THEN
            RAISE EXCEPTION 'An order charge posts its line in force to the order''s customer'
                USING ERRCODE = 'check_violation';
        END IF;
    ELSIF NEW."kind" IN ('OPERATION_EXPENSE', 'OPERATION_ADJUSTMENT') THEN
        SELECT "order_id", "customer_id", "paid_by_employee_id", "expense_type_id",
               "exchange_rate_id", "units_per_usd", "version"
        INTO source FROM "operations" WHERE "id" = NEW."operation_id";
        IF source."order_id" IS DISTINCT FROM NEW."order_id"
            OR source."expense_type_id" IS DISTINCT FROM NEW."expense_type_id"
            OR source."exchange_rate_id" IS DISTINCT FROM NEW."exchange_rate_id"
            OR source."units_per_usd" IS DISTINCT FROM NEW."units_per_usd"
            OR NEW."operation_version" > source."version"
            OR NOT (
                (NEW."account_type" = 'CUSTOMER' AND NEW."customer_id" = source."customer_id")
                OR (NEW."account_type" = 'EMPLOYEE' AND NEW."employee_id" = source."paid_by_employee_id")
            ) THEN
            RAISE EXCEPTION 'An operation entry carries its operation''s order, expense type, rate and account'
                USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."kind" = 'OPERATION_EXPENSE' THEN
            PERFORM 1 FROM "operation_versions"
            WHERE "operation_id" = NEW."operation_id" AND "version" = NEW."operation_version"
              AND "amount_djf" = NEW."amount" AND "amount_usd" = NEW."amount_usd";
            IF NOT FOUND THEN
                RAISE EXCEPTION 'An operation expense posts the amounts of its version'
                    USING ERRCODE = 'check_violation';
            END IF;
        END IF;
    ELSIF NEW."kind" = 'EXPENSE' AND NEW."order_id" IS NOT NULL THEN
        IF NEW."account_type" = 'CUSTOMER' THEN
            PERFORM 1 FROM "orders" WHERE "id" = NEW."order_id" AND "customer_id" = NEW."customer_id";
            IF NOT FOUND THEN
                RAISE EXCEPTION 'A customer expense names an order of that customer' USING ERRCODE = 'check_violation';
            END IF;
        END IF;
        IF NEW."operation_id" IS NOT NULL THEN
            PERFORM 1 FROM "operations" WHERE "id" = NEW."operation_id" AND "order_id" = NEW."order_id";
            IF NOT FOUND THEN
                RAISE EXCEPTION 'A linked operation belongs to the expense''s order' USING ERRCODE = 'check_violation';
            END IF;
        END IF;
    ELSIF NEW."kind" = 'REVERSAL' THEN
        -- No row lock: entries never change, and ledger_transactions_reverses_id_key
        -- lets only one reversal of an entry commit.
        SELECT * INTO original FROM "ledger_transactions" WHERE "id" = NEW."reverses_id";
        IF original."kind" IS NULL OR original."kind" = 'REVERSAL' THEN
            RAISE EXCEPTION 'A reversal cancels an entry that is not itself a reversal'
                USING ERRCODE = 'check_violation';
        END IF;
        IF original."kind" IN ('OPERATION_EXPENSE', 'OPERATION_ADJUSTMENT') THEN
            RAISE EXCEPTION 'Operation entries are corrected through an operation correction, not reversed'
                USING ERRCODE = 'check_violation';
        END IF;
        IF (original."kind" = 'ORDER_CHARGE') <> (NEW."reversal_reason" = 'SOURCE_CORRECTED') THEN
            RAISE EXCEPTION 'Order charges are reversed automatically, other entries by hand'
                USING ERRCODE = 'check_violation';
        END IF;
        IF original."kind" = 'ORDER_CHARGE' THEN
            PERFORM 1 FROM "order_charges" c JOIN "orders" o ON o."id" = c."order_id"
            WHERE c."id" = original."order_charge_id"
              AND (c."superseded_at" IS NOT NULL OR o."customer_id" IS DISTINCT FROM original."customer_id");
            IF NOT FOUND THEN
                RAISE EXCEPTION 'An order charge is reversed only when its line is superseded or the order changed customer'
                    USING ERRCODE = 'check_violation';
            END IF;
        END IF;
        IF (
            NEW."account_type", NEW."customer_id", NEW."employee_id", NEW."currency", NEW."amount",
            NEW."units_per_usd", NEW."exchange_rate_id", NEW."amount_usd", NEW."expense_scope",
            NEW."expense_type_id", NEW."order_id", NEW."operation_id", NEW."operation_version",
            NEW."order_charge_id"
        ) IS DISTINCT FROM (
            original."account_type", original."customer_id", original."employee_id", original."currency",
            original."amount", original."units_per_usd", original."exchange_rate_id", original."amount_usd",
            original."expense_scope", original."expense_type_id", original."order_id",
            original."operation_id", original."operation_version", original."order_charge_id"
        ) OR NEW."direction" = original."direction" THEN
            RAISE EXCEPTION 'A reversal copies the account, amounts and references of its entry in the opposite direction'
                USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."transaction_date" < original."transaction_date" THEN
            RAISE EXCEPTION 'A reversal is not dated before the entry it reverses' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "ledger_transactions_check_write"
    BEFORE INSERT OR UPDATE OR DELETE ON "ledger_transactions"
    FOR EACH ROW EXECUTE FUNCTION "ledger_transactions_check_write"();

CREATE TRIGGER "ledger_transactions_prevent_truncate"
    BEFORE TRUNCATE ON "ledger_transactions"
    FOR EACH STATEMENT EXECUTE FUNCTION "finance_prevent_mutation"();

-- An expense is posted with its PDF invoice in the same transaction (client:
-- "Invoice Attachment: Mandatory upload of invoice in PDF format").
CREATE FUNCTION "ledger_transactions_require_invoice"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."kind" = 'EXPENSE' THEN
        PERFORM 1 FROM "ledger_documents"
        WHERE "ledger_transaction_id" = NEW."id" AND "content_type" = 'application/pdf';
        IF NOT FOUND THEN
            RAISE EXCEPTION 'An expense is posted with its PDF invoice' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "ledger_transactions_require_invoice"
    AFTER INSERT ON "ledger_transactions"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "ledger_transactions_require_invoice"();

-- 4.3 Ledger documents ---------------------------------------------------------------

ALTER TABLE "ledger_documents"
    ADD CONSTRAINT "ledger_documents_content_type_chk" CHECK ("content_type" IN ('application/pdf', 'image/jpeg', 'image/png')),
    ADD CONSTRAINT "ledger_documents_size_chk" CHECK ("size_bytes" > 0),
    ADD CONSTRAINT "ledger_documents_sha256_chk" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT "ledger_documents_file_name_chk" CHECK (char_length("file_name") BETWEEN 1 AND 255);

CREATE TRIGGER "ledger_documents_prevent_update_delete"
    BEFORE UPDATE OR DELETE ON "ledger_documents"
    FOR EACH ROW EXECUTE FUNCTION "finance_prevent_mutation"();

CREATE TRIGGER "ledger_documents_prevent_truncate"
    BEFORE TRUNCATE ON "ledger_documents"
    FOR EACH STATEMENT EXECUTE FUNCTION "finance_prevent_mutation"();

-- 4.4 Invoices (spec FIN 06, FIN 07; ADR 0009) ----------------------------------------

ALTER TABLE "invoices"
    ADD CONSTRAINT "invoices_number_chk" CHECK ("number" = 'INV-' || lpad("sequence"::TEXT, 6, '0')),
    ADD CONSTRAINT "invoices_sequence_chk" CHECK ("sequence" BETWEEN 1 AND 999999),
    ADD CONSTRAINT "invoices_issue_date_chk" CHECK ("issue_date" >= DATE '2000-01-01'),
    ADD CONSTRAINT "invoices_notes_chk" CHECK ("notes" IS NULL OR ("notes" = btrim("notes") AND char_length("notes") BETWEEN 1 AND 1000)),
    ADD CONSTRAINT "invoices_amounts_chk" CHECK ("total_usd" > 0 AND "paid_usd" >= 0),
    ADD CONSTRAINT "invoices_version_chk" CHECK ("version" >= 1),
    -- The status follows the posted payments; overpayment leaves the invoice Paid (ADR 0009).
    ADD CONSTRAINT "invoices_status_chk" CHECK (
        ("status" = 'ISSUED' AND "paid_usd" = 0)
        OR ("status" = 'PARTIALLY_PAID' AND "paid_usd" > 0 AND "paid_usd" < "total_usd")
        OR ("status" = 'PAID' AND "paid_usd" >= "total_usd")
        OR ("status" = 'CANCELLED' AND "paid_usd" = 0)
    ),
    -- The cancellation columns are set together, exactly when the invoice is cancelled.
    ADD CONSTRAINT "invoices_cancellation_chk" CHECK (
        (
            "status" <> 'CANCELLED'
            AND "cancelled_at" IS NULL AND "cancelled_by_user_id" IS NULL AND "cancellation_reason" IS NULL
        )
        OR (
            "status" = 'CANCELLED'
            AND "cancelled_at" IS NOT NULL AND "cancelled_by_user_id" IS NOT NULL
            AND "cancellation_reason" = btrim("cancellation_reason")
            AND char_length("cancellation_reason") BETWEEN 1 AND 500
        )
    );

-- Writes to an invoice:
--  * a new invoice is Issued version 1 with nothing paid, its number was
--    allocated, and a linked order belongs to its customer;
--  * afterwards only the paid amount, status and cancellation columns change,
--    each change increasing the version; a cancelled invoice is final;
--  * invoices are never deleted.
CREATE FUNCTION "invoices_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    allocated INTEGER;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Invoices are never deleted; cancel them' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'ISSUED' OR NEW."paid_usd" <> 0 OR NEW."version" <> 1 THEN
            RAISE EXCEPTION 'A new invoice is Issued with nothing paid' USING ERRCODE = 'check_violation';
        END IF;
        SELECT "last_sequence" INTO allocated FROM "finance_counters" WHERE "series" = 'INVOICE';
        IF allocated IS NULL OR NEW."sequence" > allocated THEN
            RAISE EXCEPTION 'The invoice number was not allocated' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."order_id" IS NOT NULL THEN
            PERFORM 1 FROM "orders" WHERE "id" = NEW."order_id" AND "customer_id" = NEW."customer_id";
            IF NOT FOUND THEN
                RAISE EXCEPTION 'An invoice''s order belongs to its customer' USING ERRCODE = 'check_violation';
            END IF;
        END IF;
        RETURN NEW;
    END IF;
    IF OLD."status" = 'CANCELLED' THEN
        RAISE EXCEPTION 'A cancelled invoice cannot change' USING ERRCODE = 'check_violation';
    END IF;
    IF (
        NEW."id", NEW."number", NEW."sequence", NEW."customer_id", NEW."order_id", NEW."issue_date",
        NEW."notes", NEW."total_usd", NEW."created_by_user_id", NEW."created_at"
    ) IS DISTINCT FROM (
        OLD."id", OLD."number", OLD."sequence", OLD."customer_id", OLD."order_id", OLD."issue_date",
        OLD."notes", OLD."total_usd", OLD."created_by_user_id", OLD."created_at"
    ) THEN
        RAISE EXCEPTION 'An issued invoice cannot be edited; cancel it and issue a new one'
            USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" <> OLD."version" + 1 THEN
        RAISE EXCEPTION 'Every change of an invoice increases its version' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "invoices_check_write"
    BEFORE INSERT OR UPDATE OR DELETE ON "invoices"
    FOR EACH ROW EXECUTE FUNCTION "invoices_check_write"();

CREATE TRIGGER "invoices_prevent_truncate"
    BEFORE TRUNCATE ON "invoices"
    FOR EACH STATEMENT EXECUTE FUNCTION "finance_prevent_mutation"();

-- At commit, an invoice's total is the sum of its (at least one) lines and its
-- paid amount the USD sum of its payments whose ledger entry is not reversed.
-- Checked for the invoice of any changed invoice, line, payment or reversal
-- of a payment entry.
CREATE FUNCTION "invoices_check_amounts"(target UUID) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    invoice record;
    line_total DECIMAL(19,4);
    line_count INTEGER;
    paid DECIMAL(19,4);
BEGIN
    SELECT "number", "total_usd", "paid_usd" INTO invoice FROM "invoices" WHERE "id" = target;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    SELECT count(*), coalesce(sum("amount_usd"), 0) INTO line_count, line_total
    FROM "invoice_lines" WHERE "invoice_id" = target;
    IF line_count = 0 OR line_total <> invoice."total_usd" THEN
        RAISE EXCEPTION 'Invoice % totals % but its lines total %', invoice."number", invoice."total_usd", line_total
            USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(sum(t."amount_usd"), 0) INTO paid
    FROM "invoice_payments" p
    JOIN "ledger_transactions" t ON t."id" = p."ledger_transaction_id"
    WHERE p."invoice_id" = target
      AND NOT EXISTS (SELECT 1 FROM "ledger_transactions" r WHERE r."reverses_id" = t."id");
    IF paid <> invoice."paid_usd" THEN
        RAISE EXCEPTION 'Invoice % records % paid but its payments total %', invoice."number", invoice."paid_usd", paid
            USING ERRCODE = 'check_violation';
    END IF;
END;
$$;

CREATE FUNCTION "invoices_check_totals"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    target UUID;
BEGIN
    IF TG_TABLE_NAME = 'invoices' THEN
        target := NEW."id";
    ELSIF TG_TABLE_NAME = 'ledger_transactions' THEN
        IF NEW."kind" <> 'REVERSAL' THEN
            RETURN NULL;
        END IF;
        SELECT "invoice_id" INTO target FROM "invoice_payments" WHERE "ledger_transaction_id" = NEW."reverses_id";
        IF target IS NULL THEN
            RETURN NULL;
        END IF;
    ELSE
        target := NEW."invoice_id";
    END IF;
    PERFORM "invoices_check_amounts"(target);
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "invoices_check_totals"
    AFTER INSERT OR UPDATE ON "invoices"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "invoices_check_totals"();

CREATE CONSTRAINT TRIGGER "invoice_lines_check_totals"
    AFTER INSERT ON "invoice_lines"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "invoices_check_totals"();

CREATE CONSTRAINT TRIGGER "invoice_payments_check_totals"
    AFTER INSERT ON "invoice_payments"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "invoices_check_totals"();

CREATE CONSTRAINT TRIGGER "ledger_transactions_check_invoice"
    AFTER INSERT ON "ledger_transactions"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "invoices_check_totals"();

-- 4.5 Invoice lines --------------------------------------------------------------------

ALTER TABLE "invoice_lines"
    ADD CONSTRAINT "invoice_lines_line_number_chk" CHECK ("line_number" BETWEEN 1 AND 50),
    ADD CONSTRAINT "invoice_lines_description_chk" CHECK ("description" = btrim("description") AND char_length("description") BETWEEN 1 AND 200),
    ADD CONSTRAINT "invoice_lines_quantity_chk" CHECK ("quantity" > 0 AND "unit_price_usd" > 0),
    -- Quantity x unit price, rounded half up to 4 decimals (FIN 04).
    ADD CONSTRAINT "invoice_lines_amount_chk" CHECK ("amount_usd" = round("quantity" * "unit_price_usd", 4)),
    ADD CONSTRAINT "invoice_lines_source_chk" CHECK ("order_charge_id" IS NULL OR "operation_id" IS NULL);

-- Lines are written with their invoice (Issued version 1, nothing paid) and
-- never change; a line taken from an order charge or operation belongs to the
-- invoice's order.
CREATE FUNCTION "invoice_lines_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    parent record;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Invoice lines are fixed once issued; % is not permitted', TG_OP
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT "status", "version", "order_id" INTO parent FROM "invoices" WHERE "id" = NEW."invoice_id";
    IF parent."status" IS DISTINCT FROM 'ISSUED' OR parent."version" <> 1 THEN
        RAISE EXCEPTION 'Lines are written with their invoice' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."order_charge_id" IS NOT NULL THEN
        PERFORM 1 FROM "order_charges" WHERE "id" = NEW."order_charge_id" AND "order_id" = parent."order_id";
        IF NOT FOUND THEN
            RAISE EXCEPTION 'A charge line belongs to the invoice''s order' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    IF NEW."operation_id" IS NOT NULL THEN
        PERFORM 1 FROM "operations" WHERE "id" = NEW."operation_id" AND "order_id" = parent."order_id";
        IF NOT FOUND THEN
            RAISE EXCEPTION 'An operation line belongs to the invoice''s order' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "invoice_lines_check_write"
    BEFORE INSERT OR UPDATE OR DELETE ON "invoice_lines"
    FOR EACH ROW EXECUTE FUNCTION "invoice_lines_check_write"();

CREATE TRIGGER "invoice_lines_prevent_truncate"
    BEFORE TRUNCATE ON "invoice_lines"
    FOR EACH STATEMENT EXECUTE FUNCTION "finance_prevent_mutation"();

-- 4.6 Invoice payments ----------------------------------------------------------------

ALTER TABLE "invoice_payments"
    ADD CONSTRAINT "invoice_payments_number_chk" CHECK ("number" = 'PMT-' || lpad("sequence"::TEXT, 6, '0')),
    ADD CONSTRAINT "invoice_payments_sequence_chk" CHECK ("sequence" BETWEEN 1 AND 999999);

-- A payment is posted as an INVOICE_PAYMENT credit to the invoice's customer,
-- not dated before the invoice, against an invoice that is not cancelled. It
-- never changes; a wrong payment is reversed through its ledger entry.
CREATE FUNCTION "invoice_payments_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    allocated INTEGER;
    invoice record;
    entry record;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Invoice payments are append-only; reverse the payment instead (% is not permitted)', TG_OP
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT "last_sequence" INTO allocated FROM "finance_counters" WHERE "series" = 'PAYMENT';
    IF allocated IS NULL OR NEW."sequence" > allocated THEN
        RAISE EXCEPTION 'The payment number was not allocated' USING ERRCODE = 'check_violation';
    END IF;
    SELECT "customer_id", "status", "issue_date" INTO invoice FROM "invoices" WHERE "id" = NEW."invoice_id";
    SELECT "kind", "customer_id", "transaction_date" INTO entry
    FROM "ledger_transactions" WHERE "id" = NEW."ledger_transaction_id";
    IF invoice."status" = 'CANCELLED' THEN
        RAISE EXCEPTION 'A cancelled invoice takes no payments' USING ERRCODE = 'check_violation';
    END IF;
    IF entry."kind" IS DISTINCT FROM 'INVOICE_PAYMENT' OR entry."customer_id" IS DISTINCT FROM invoice."customer_id" THEN
        RAISE EXCEPTION 'A payment is an invoice-payment credit to the invoice''s customer'
            USING ERRCODE = 'check_violation';
    END IF;
    IF entry."transaction_date" < invoice."issue_date" THEN
        RAISE EXCEPTION 'A payment is not dated before its invoice' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "invoice_payments_check_write"
    BEFORE INSERT OR UPDATE OR DELETE ON "invoice_payments"
    FOR EACH ROW EXECUTE FUNCTION "invoice_payments_check_write"();

CREATE TRIGGER "invoice_payments_prevent_truncate"
    BEFORE TRUNCATE ON "invoice_payments"
    FOR EACH STATEMENT EXECUTE FUNCTION "finance_prevent_mutation"();

-- 4.7 Defence in depth --------------------------------------------------------------
-- As for orders, operations and waybills: no role but the owner may DELETE or
-- TRUNCATE finance records or counters, or UPDATE the append-only tables.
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
              (table_name IN ('invoices', 'finance_counters') AND privilege_type IN ('DELETE', 'TRUNCATE'))
              OR (table_name IN ('ledger_transactions', 'ledger_documents', 'invoice_lines', 'invoice_payments')
                  AND privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE'))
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

-- ---------------------------------------------------------------------------
-- 5. Back-posting of existing records (ADR 0009)
-- ---------------------------------------------------------------------------
-- Order charges in force and operations recorded before the ledger existed
-- are posted as if the ledger had been there: each charge line debits the
-- order's customer on the order date; each operation debits its customer and
-- its Paid-by employee on the operation date with the amounts of its current
-- version. Entries are numbered in the order their sources were created and
-- carry the source's creator and creation time.

CREATE TEMPORARY TABLE "phase7_backfill" ON COMMIT DROP AS
SELECT
    row_number() OVER (ORDER BY src."created_at", src."source_id", src."position")::INTEGER AS "sequence",
    src.*
FROM (
    SELECT
        c."id" AS "source_id", 0 AS "position", c."created_at",
        'CUSTOMER'::"ledger_account_type" AS "account_type", o."customer_id", NULL::UUID AS "employee_id",
        'ORDER_CHARGE'::"ledger_entry_kind" AS "kind", o."order_date" AS "transaction_date",
        'USD'::"currency" AS "currency", c."amount_usd" AS "amount", 1::DECIMAL(19,8) AS "units_per_usd",
        NULL::UUID AS "exchange_rate_id", c."amount_usd",
        NULL::UUID AS "expense_type_id", c."order_id", NULL::UUID AS "operation_id",
        NULL::INTEGER AS "operation_version", c."id" AS "order_charge_id",
        c."created_by_user_id" AS "posted_by_user_id"
    FROM "order_charges" c
    JOIN "orders" o ON o."id" = c."order_id"
    WHERE c."superseded_at" IS NULL
    UNION ALL
    SELECT
        op."id", party.position, op."created_at",
        party.account_type,
        CASE WHEN party.position = 1 THEN op."customer_id" END,
        CASE WHEN party.position = 2 THEN op."paid_by_employee_id" END,
        'OPERATION_EXPENSE'::"ledger_entry_kind", op."operation_date",
        'DJF'::"currency", op."amount_djf", op."units_per_usd", op."exchange_rate_id", op."amount_usd",
        op."expense_type_id", op."order_id", op."id", op."version", NULL::UUID,
        op."created_by_user_id"
    FROM "operations" op
    CROSS JOIN (
        VALUES (1, 'CUSTOMER'::"ledger_account_type"), (2, 'EMPLOYEE'::"ledger_account_type")
    ) AS party(position, account_type)
) AS src;

INSERT INTO "finance_counters" ("series", "last_sequence", "updated_at")
SELECT 'LEDGER', count(*), now() FROM "phase7_backfill" HAVING count(*) > 0;

INSERT INTO "ledger_transactions" (
    "number", "sequence", "account_type", "customer_id", "employee_id", "kind", "direction",
    "transaction_date", "currency", "amount", "units_per_usd", "exchange_rate_id", "amount_usd",
    "expense_type_id", "order_id", "operation_id", "operation_version", "order_charge_id",
    "posted_by_user_id", "posted_at"
)
SELECT
    'FTX-' || lpad("sequence"::TEXT, 6, '0'), "sequence", "account_type", "customer_id", "employee_id",
    "kind", 'DEBIT', "transaction_date", "currency", "amount", "units_per_usd", "exchange_rate_id",
    "amount_usd", "expense_type_id", "order_id", "operation_id", "operation_version", "order_charge_id",
    "posted_by_user_id", "created_at"
FROM "phase7_backfill"
ORDER BY "sequence";
