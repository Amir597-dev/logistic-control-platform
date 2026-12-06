-- Phase 3 - Administration and master data
-- Company profile and bank accounts, customers, employees, agents, expense
-- types, exchange-rate history, and the user -> employee link.
--
-- Section 0 creates objects the table defaults depend on. Sections 1-3 are
-- the SQL Prisma generates for schema.prisma. Section 4 contains integrity
-- rules Prisma cannot express; keep it when generating later migrations
-- (see docs/database.md).

-- ---------------------------------------------------------------------------
-- 0. Record codes (client decision 2026-12-03)
-- ---------------------------------------------------------------------------

-- Human-readable record codes such as CUS-00001: at least five digits, more
-- once the sequence passes 99999 (lpad alone would truncate). Sequences are
-- never reset, so a code is never reused; a rolled-back insert leaves a gap.
CREATE FUNCTION "format_record_code"(prefix TEXT, n BIGINT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    SELECT prefix || '-' || CASE WHEN n < 100000 THEN lpad(n::TEXT, 5, '0') ELSE n::TEXT END
$$;

CREATE SEQUENCE "customers_code_seq" AS BIGINT;
CREATE SEQUENCE "employees_code_seq" AS BIGINT;
CREATE SEQUENCE "agents_code_seq" AS BIGINT;
CREATE SEQUENCE "expense_types_code_seq" AS BIGINT;

-- ---------------------------------------------------------------------------
-- 1. Types and tables
-- ---------------------------------------------------------------------------

-- CreateEnum
CREATE TYPE "currency" AS ENUM ('ETB', 'DJF', 'USD');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "employee_id" UUID;

-- CreateTable
CREATE TABLE "company_profile" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "singleton" BOOLEAN NOT NULL DEFAULT true,
    "name" TEXT NOT NULL,
    "telephone" TEXT,
    "email" TEXT,
    "tin" TEXT,
    "address" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "company_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_bank_accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "bank_name" TEXT NOT NULL,
    "account_name" TEXT NOT NULL,
    "account_number" TEXT NOT NULL,
    "currency" "currency" NOT NULL,
    "swift_code" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "company_bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL DEFAULT format_record_code('CUS'::text, nextval('customers_code_seq'::regclass)),
    "customer_name" TEXT NOT NULL,
    "company_name" TEXT NOT NULL,
    "initials" TEXT NOT NULL,
    "telephone" TEXT,
    "tin" TEXT,
    "address" TEXT,
    "registration_date" DATE NOT NULL,
    "remarks" TEXT,
    "initials_locked_at" TIMESTAMPTZ(3),
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employees" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL DEFAULT format_record_code('EMP'::text, nextval('employees_code_seq'::regclass)),
    "full_name" TEXT NOT NULL,
    "telephone" TEXT,
    "hired_date" DATE NOT NULL,
    "department_id" UUID NOT NULL,
    "salary_amount" DECIMAL(19,4),
    "salary_currency" "currency",
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL DEFAULT format_record_code('AGT'::text, nextval('agents_code_seq'::regclass)),
    "name" TEXT NOT NULL,
    "address" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_types" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL DEFAULT format_record_code('EXP'::text, nextval('expense_types_code_seq'::regclass)),
    "name" TEXT NOT NULL,
    "default_value_usd" DECIMAL(19,4),
    "system_key" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "expense_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_rates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "currency" "currency" NOT NULL,
    "units_per_usd" DECIMAL(19,8) NOT NULL,
    "effective_date" DATE NOT NULL,
    "note" TEXT,
    "recorded_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("id")
);

-- The sequences belong to their code columns (dropped with them).
ALTER SEQUENCE "customers_code_seq" OWNED BY "customers"."code";
ALTER SEQUENCE "employees_code_seq" OWNED BY "employees"."code";
ALTER SEQUENCE "agents_code_seq" OWNED BY "agents"."code";
ALTER SEQUENCE "expense_types_code_seq" OWNED BY "expense_types"."code";

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------

-- CreateIndex
CREATE UNIQUE INDEX "company_profile_singleton_key" ON "company_profile"("singleton");

-- CreateIndex
CREATE UNIQUE INDEX "customers_code_key" ON "customers"("code");

-- CreateIndex
CREATE UNIQUE INDEX "customers_initials_key" ON "customers"("initials");

-- CreateIndex
CREATE UNIQUE INDEX "employees_code_key" ON "employees"("code");

-- CreateIndex
CREATE INDEX "customers_archived_at_code_idx" ON "customers"("archived_at", "code");

-- CreateIndex
CREATE INDEX "employees_department_id_idx" ON "employees"("department_id");

-- CreateIndex
CREATE INDEX "employees_archived_at_code_idx" ON "employees"("archived_at", "code");

-- CreateIndex
CREATE UNIQUE INDEX "agents_code_key" ON "agents"("code");

-- CreateIndex
CREATE UNIQUE INDEX "expense_types_code_key" ON "expense_types"("code");

-- CreateIndex
CREATE UNIQUE INDEX "expense_types_system_key_key" ON "expense_types"("system_key");

-- CreateIndex
CREATE INDEX "exchange_rates_currency_effective_date_created_at_idx" ON "exchange_rates"("currency", "effective_date", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "users_employee_id_key" ON "users"("employee_id");

-- ---------------------------------------------------------------------------
-- 3. Foreign keys
-- ---------------------------------------------------------------------------

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 4. Integrity rules not expressible in schema.prisma (keep in future migrations)
-- ---------------------------------------------------------------------------

-- 4.1 Company profile: the system owner's company, exactly one row -------------

ALTER TABLE "company_profile"
    ADD CONSTRAINT "company_profile_singleton_chk" CHECK ("singleton"),
    ADD CONSTRAINT "company_profile_name_chk" CHECK ("name" = btrim("name") AND char_length("name") BETWEEN 1 AND 150),
    ADD CONSTRAINT "company_profile_email_chk" CHECK ("email" IS NULL OR ("email" = btrim("email") AND char_length("email") BETWEEN 3 AND 254 AND "email" LIKE '%_@_%')),
    ADD CONSTRAINT "company_profile_version_chk" CHECK ("version" >= 1);

-- 4.2 Company bank accounts ----------------------------------------------------

ALTER TABLE "company_bank_accounts"
    ADD CONSTRAINT "company_bank_accounts_bank_name_chk" CHECK ("bank_name" = btrim("bank_name") AND char_length("bank_name") BETWEEN 1 AND 120),
    ADD CONSTRAINT "company_bank_accounts_account_name_chk" CHECK ("account_name" = btrim("account_name") AND char_length("account_name") BETWEEN 1 AND 150),
    ADD CONSTRAINT "company_bank_accounts_number_chk" CHECK ("account_number" ~ '^[0-9A-Z][0-9A-Z -]{2,32}[0-9A-Z]$'),
    ADD CONSTRAINT "company_bank_accounts_swift_chk" CHECK ("swift_code" IS NULL OR "swift_code" ~ '^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$'),
    ADD CONSTRAINT "company_bank_accounts_primary_active_chk" CHECK (NOT ("is_primary" AND "archived_at" IS NOT NULL)),
    ADD CONSTRAINT "company_bank_accounts_version_chk" CHECK ("version" >= 1);

-- At most one primary account, and an account number is listed once among active accounts.
CREATE UNIQUE INDEX "company_bank_accounts_primary_key" ON "company_bank_accounts"("is_primary") WHERE "is_primary" AND "archived_at" IS NULL;
CREATE UNIQUE INDEX "company_bank_accounts_number_active_key" ON "company_bank_accounts"("account_number") WHERE "archived_at" IS NULL;

-- 4.3 Customers (spec MDM 02) --------------------------------------------------

ALTER TABLE "customers"
    ADD CONSTRAINT "customers_code_chk" CHECK ("code" ~ '^CUS-[0-9]{5,}$'),
    ADD CONSTRAINT "customers_customer_name_chk" CHECK ("customer_name" = btrim("customer_name") AND char_length("customer_name") BETWEEN 1 AND 150),
    ADD CONSTRAINT "customers_company_name_chk" CHECK ("company_name" = btrim("company_name") AND char_length("company_name") BETWEEN 1 AND 200),
    ADD CONSTRAINT "customers_initials_chk" CHECK ("initials" ~ '^[A-Z]{2,5}$'),
    ADD CONSTRAINT "customers_registration_date_chk" CHECK ("registration_date" >= DATE '1900-01-01'),
    ADD CONSTRAINT "customers_version_chk" CHECK ("version" >= 1);

-- Case and spacing cannot create a duplicate active company name.
CREATE UNIQUE INDEX "customers_company_name_active_key" ON "customers"(lower(regexp_replace("company_name", '\s+', ' ', 'g'))) WHERE "archived_at" IS NULL;

-- Operation File Numbers are the customer's initials plus a per-customer
-- six-digit sequence, e.g. ST-000001 (client decision 2026-12-04). Initials
-- are unique across all customers, archived ones included (customers_initials_key),
-- so a File Number always identifies one customer. Once the first File Number
-- is issued (Phase 5 sets initials_locked_at) the initials can no longer
-- change and the lock cannot be removed.
CREATE FUNCTION "customers_protect_initials"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."initials_locked_at" IS NOT NULL THEN
        IF NEW."initials" IS DISTINCT FROM OLD."initials" THEN
            RAISE EXCEPTION 'Customer initials are locked because File Numbers have been issued'
                USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."initials_locked_at" IS DISTINCT FROM OLD."initials_locked_at" THEN
            RAISE EXCEPTION 'The customer initials lock cannot be changed'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "customers_protect_initials"
    BEFORE UPDATE ON "customers"
    FOR EACH ROW EXECUTE FUNCTION "customers_protect_initials"();

-- 4.4 Employees ----------------------------------------------------------------

ALTER TABLE "employees"
    ADD CONSTRAINT "employees_code_chk" CHECK ("code" ~ '^EMP-[0-9]{5,}$'),
    ADD CONSTRAINT "employees_full_name_chk" CHECK ("full_name" = btrim("full_name") AND char_length("full_name") BETWEEN 1 AND 150),
    ADD CONSTRAINT "employees_hired_date_chk" CHECK ("hired_date" >= DATE '1900-01-01'),
    ADD CONSTRAINT "employees_salary_chk" CHECK (("salary_amount" IS NULL) = ("salary_currency" IS NULL) AND ("salary_amount" IS NULL OR "salary_amount" >= 0)),
    ADD CONSTRAINT "employees_version_chk" CHECK ("version" >= 1);

-- 4.5 Agents -------------------------------------------------------------------

ALTER TABLE "agents"
    ADD CONSTRAINT "agents_code_chk" CHECK ("code" ~ '^AGT-[0-9]{5,}$'),
    ADD CONSTRAINT "agents_name_chk" CHECK ("name" = btrim("name") AND char_length("name") BETWEEN 1 AND 150),
    ADD CONSTRAINT "agents_version_chk" CHECK ("version" >= 1);

CREATE UNIQUE INDEX "agents_name_active_key" ON "agents"(lower(regexp_replace("name", '\s+', ' ', 'g'))) WHERE "archived_at" IS NULL;

-- 4.6 Expense types ------------------------------------------------------------

ALTER TABLE "expense_types"
    ADD CONSTRAINT "expense_types_code_chk" CHECK ("code" ~ '^EXP-[0-9]{5,}$'),
    ADD CONSTRAINT "expense_types_name_chk" CHECK ("name" = btrim("name") AND char_length("name") BETWEEN 1 AND 100),
    ADD CONSTRAINT "expense_types_default_value_chk" CHECK ("default_value_usd" IS NULL OR "default_value_usd" >= 0),
    ADD CONSTRAINT "expense_types_system_key_chk" CHECK ("system_key" IS NULL OR "system_key" IN ('FILE_COST', 'SERVICE_CHARGE', 'DELIVERY_ORDER', 'NO9_APPROVED')),
    ADD CONSTRAINT "expense_types_system_not_archived_chk" CHECK (NOT ("system_key" IS NOT NULL AND "archived_at" IS NOT NULL)),
    ADD CONSTRAINT "expense_types_version_chk" CHECK ("version" >= 1);

CREATE UNIQUE INDEX "expense_types_name_active_key" ON "expense_types"(lower(regexp_replace("name", '\s+', ' ', 'g'))) WHERE "archived_at" IS NULL;

-- System expense types drive Phase 4-5 rules by their key, so the key can
-- never be added, changed or removed after creation, and the row can never
-- be deleted (client decision 2026-12-03). Names and default values stay editable.
CREATE FUNCTION "expense_types_protect_system"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD."system_key" IS NOT NULL THEN
            RAISE EXCEPTION 'System expense type % cannot be deleted', OLD."system_key"
                USING ERRCODE = 'check_violation';
        END IF;
        RETURN OLD;
    END IF;
    IF NEW."system_key" IS DISTINCT FROM OLD."system_key" THEN
        RAISE EXCEPTION 'The system key of an expense type cannot be changed'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "expense_types_protect_system"
    BEFORE UPDATE OR DELETE ON "expense_types"
    FOR EACH ROW EXECUTE FUNCTION "expense_types_protect_system"();

-- 4.7 Exchange rates (spec MDM 06, MDM 07) -------------------------------------

ALTER TABLE "exchange_rates"
    ADD CONSTRAINT "exchange_rates_currency_chk" CHECK ("currency" <> 'USD'),
    ADD CONSTRAINT "exchange_rates_rate_chk" CHECK ("units_per_usd" > 0),
    ADD CONSTRAINT "exchange_rates_effective_date_chk" CHECK ("effective_date" >= DATE '2000-01-01'),
    ADD CONSTRAINT "exchange_rates_note_chk" CHECK ("note" IS NULL OR ("note" = btrim("note") AND char_length("note") BETWEEN 1 AND 300));

-- Rate history is immutable: a change or correction is a new row.
CREATE FUNCTION "exchange_rates_prevent_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'exchange_rates is append-only; % is not permitted', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "exchange_rates_prevent_update_delete"
    BEFORE UPDATE OR DELETE ON "exchange_rates"
    FOR EACH ROW EXECUTE FUNCTION "exchange_rates_prevent_mutation"();

CREATE TRIGGER "exchange_rates_prevent_truncate"
    BEFORE TRUNCATE ON "exchange_rates"
    FOR EACH STATEMENT EXECUTE FUNCTION "exchange_rates_prevent_mutation"();

-- Defence in depth, as for audit_events: no role but the owner may UPDATE,
-- DELETE or TRUNCATE rate history.
DO $$
DECLARE
    grant_row record;
BEGIN
    FOR grant_row IN
        SELECT DISTINCT grantee
        FROM information_schema.role_table_grants
        WHERE table_schema = current_schema()
          AND table_name = 'exchange_rates'
          AND privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
          AND grantee <> current_user
    LOOP
        IF grant_row.grantee = 'PUBLIC' THEN
            EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "exchange_rates" FROM PUBLIC';
        ELSE
            EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "exchange_rates" FROM %I', grant_row.grantee);
        END IF;
    END LOOP;
END;
$$;

-- 4.8 A user's department is always their employee's department ---------------
-- (client decision 2026-12-03). Deferred to commit so a transaction can move
-- an employee and the linked user in either order.

CREATE FUNCTION "users_check_employee_department"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    current_user_row record;
BEGIN
    SELECT "employee_id", "department_id" INTO current_user_row FROM "users" WHERE "id" = NEW."id";
    IF current_user_row."employee_id" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "employees" e
        WHERE e."id" = current_user_row."employee_id"
          AND e."department_id" = current_user_row."department_id"
    ) THEN
        RAISE EXCEPTION 'A user''s department must be the department of the linked employee'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "users_employee_department_consistent"
    AFTER INSERT OR UPDATE OF "employee_id", "department_id" ON "users"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "users_check_employee_department"();

CREATE FUNCTION "employees_check_user_department"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "users" u
        JOIN "employees" e ON e."id" = u."employee_id"
        WHERE u."employee_id" = NEW."id" AND u."department_id" <> e."department_id"
    ) THEN
        RAISE EXCEPTION 'A user''s department must be the department of the linked employee'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "employees_user_department_consistent"
    AFTER UPDATE OF "department_id" ON "employees"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "employees_check_user_department"();
