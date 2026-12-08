-- Phase 3 - Order charge rates (client decisions 2026-12-08)
--
-- File Cost and Service Charge are the company's own fees, charged
-- automatically on every order (Phase 4), not expenses somebody pays out.
-- They leave the system expense types and get a rate table instead: USD per
-- order (File Cost), per planned 20-foot or 40-foot container, or per ton of
-- bulk weight (Service Charge). Rates are append-only with effective dates.
--
-- Sections 1-3 are the SQL Prisma generates for schema.prisma. Section 4
-- contains rules Prisma cannot express; keep it in later migrations.

-- ---------------------------------------------------------------------------
-- 1. Types and tables
-- ---------------------------------------------------------------------------

-- CreateEnum
CREATE TYPE "order_charge_kind" AS ENUM ('FILE_COST', 'SERVICE_CHARGE_20FT', 'SERVICE_CHARGE_40FT', 'SERVICE_CHARGE_BULK_TON');

-- CreateTable
CREATE TABLE "order_charge_rates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" "order_charge_kind" NOT NULL,
    "amount_usd" DECIMAL(19,4) NOT NULL,
    "effective_date" DATE NOT NULL,
    "note" TEXT,
    "recorded_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_charge_rates_pkey" PRIMARY KEY ("id")
);

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------

-- CreateIndex
CREATE INDEX "order_charge_rates_kind_effective_date_created_at_idx" ON "order_charge_rates"("kind", "effective_date", "created_at");

-- ---------------------------------------------------------------------------
-- 3. Foreign keys
-- ---------------------------------------------------------------------------

-- AddForeignKey
ALTER TABLE "order_charge_rates" ADD CONSTRAINT "order_charge_rates_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 4. Integrity rules not expressible in schema.prisma (keep in future migrations)
-- ---------------------------------------------------------------------------

-- 4.1 Order charge rates ---------------------------------------------------------

ALTER TABLE "order_charge_rates"
    ADD CONSTRAINT "order_charge_rates_amount_chk" CHECK ("amount_usd" > 0),
    ADD CONSTRAINT "order_charge_rates_effective_date_chk" CHECK ("effective_date" >= DATE '2000-01-01'),
    ADD CONSTRAINT "order_charge_rates_note_chk" CHECK ("note" IS NULL OR ("note" = btrim("note") AND char_length("note") BETWEEN 1 AND 300));

-- Rate history is immutable: a change or correction is a new row, so the rate
-- an order was charged with can always be traced.
CREATE FUNCTION "order_charge_rates_prevent_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'order_charge_rates is append-only; % is not permitted', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "order_charge_rates_prevent_update_delete"
    BEFORE UPDATE OR DELETE ON "order_charge_rates"
    FOR EACH ROW EXECUTE FUNCTION "order_charge_rates_prevent_mutation"();

CREATE TRIGGER "order_charge_rates_prevent_truncate"
    BEFORE TRUNCATE ON "order_charge_rates"
    FOR EACH STATEMENT EXECUTE FUNCTION "order_charge_rates_prevent_mutation"();

-- Defence in depth, as for exchange_rates: no role but the owner may UPDATE,
-- DELETE or TRUNCATE rate history.
DO $$
DECLARE
    grant_row record;
BEGIN
    FOR grant_row IN
        SELECT DISTINCT grantee
        FROM information_schema.role_table_grants
        WHERE table_schema = current_schema()
          AND table_name = 'order_charge_rates'
          AND privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
          AND grantee <> current_user
    LOOP
        IF grant_row.grantee = 'PUBLIC' THEN
            EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "order_charge_rates" FROM PUBLIC';
        ELSE
            EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "order_charge_rates" FROM %I', grant_row.grantee);
        END IF;
    END LOOP;
END;
$$;

-- 4.2 File Cost and Service Charge stop being system expense types ---------------
-- Their rows become ordinary archived expense types, so their history and
-- any default value entered remain visible. The system-key trigger forbids
-- this change, so it is switched off for this one statement only, and each
-- row's change is written to the audit trail.

ALTER TABLE "expense_types" DISABLE TRIGGER "expense_types_protect_system";

WITH previous AS (
    SELECT "id", "system_key", "archived_at"
    FROM "expense_types"
    WHERE "system_key" IN ('FILE_COST', 'SERVICE_CHARGE')
),
retired AS (
    UPDATE "expense_types" AS e
    SET "system_key" = NULL,
        "archived_at" = COALESCE(e."archived_at", CURRENT_TIMESTAMP),
        "updated_at" = CURRENT_TIMESTAMP,
        "version" = e."version" + 1
    FROM previous AS p
    WHERE e."id" = p."id"
    RETURNING e."id", e."code", e."archived_at", p."system_key" AS "previous_key",
              p."archived_at" AS "previous_archived_at"
)
INSERT INTO "audit_events" ("action", "entity_type", "entity_id", "changes", "metadata")
SELECT
    'expense-type.archived',
    'expense-type',
    "id"::text,
    jsonb_build_object(
        'systemKey', jsonb_build_object('from', "previous_key", 'to', NULL),
        -- Same ISO form as the application's audit entries.
        'archivedAt', jsonb_build_object(
            'from', to_char("previous_archived_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'to', to_char("archived_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        )
    ),
    jsonb_build_object(
        'code', "code",
        'reason', 'File Cost and Service Charge became automatic order charges (client decision 2026-12-08)'
    )
FROM retired;

ALTER TABLE "expense_types" ENABLE TRIGGER "expense_types_protect_system";

ALTER TABLE "expense_types" DROP CONSTRAINT "expense_types_system_key_chk";
ALTER TABLE "expense_types"
    ADD CONSTRAINT "expense_types_system_key_chk" CHECK ("system_key" IS NULL OR "system_key" IN ('DELIVERY_ORDER', 'NO9_APPROVED'));
