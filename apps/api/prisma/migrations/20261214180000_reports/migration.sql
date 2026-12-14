-- Phase 8 - Reports and dashboards
-- Reports and dashboards read the committed records of earlier phases; the
-- only new table holds PDF export jobs (Generated reports). The PDF files are
-- kept in private storage under report-exports/ and never deleted.
-- Rules confirmed for this phase are recorded in
-- docs/decisions/0010-phase-8-reporting-rules.md.
--
-- Sections 1-3 are the SQL Prisma generates for schema.prisma (with the
-- number sequence created first). Section 4 contains integrity rules Prisma
-- cannot express; keep it when generating later migrations (see
-- docs/database.md).

-- ---------------------------------------------------------------------------
-- 1. Types, sequence and table
-- ---------------------------------------------------------------------------

-- RPT-000001: numbers come from a sequence and are never reused.
CREATE SEQUENCE "report_exports_number_seq" AS INTEGER;

-- CreateEnum
CREATE TYPE "report_type" AS ENUM ('ORDER_DASHBOARD', 'CUSTOMER_TRANSACTIONS', 'EMPLOYEE_TRANSACTIONS', 'OPERATION_EXPENSES', 'EXPENSES_BY_ORDER', 'CUSTOMER_OPERATION');

-- CreateEnum
CREATE TYPE "report_export_status" AS ENUM ('QUEUED', 'RUNNING', 'READY', 'FAILED');

-- CreateTable
CREATE TABLE "report_exports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" TEXT NOT NULL DEFAULT ('RPT-'::text || lpad((nextval('report_exports_number_seq'::regclass))::text, 6, '0'::text)),
    "report_type" "report_type" NOT NULL,
    "parameters" JSONB NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "filter_summary" TEXT NOT NULL,
    "status" "report_export_status" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "processed_rows" INTEGER,
    "total_rows" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_expires_at" TIMESTAMPTZ(3),
    "failure_message" TEXT,
    "requested_by_user_id" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "query_completed_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "failed_at" TIMESTAMPTZ(3),
    "data_snapshot_at" TIMESTAMPTZ(3),
    "storage_key" TEXT,
    "file_name" TEXT,
    "size_bytes" INTEGER,
    "sha256" TEXT,
    "template_version" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "report_exports_pkey" PRIMARY KEY ("id")
);

ALTER SEQUENCE "report_exports_number_seq" OWNED BY "report_exports"."number";

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------

-- CreateIndex
CREATE UNIQUE INDEX "report_exports_number_key" ON "report_exports"("number");

-- CreateIndex
CREATE UNIQUE INDEX "report_exports_storage_key_key" ON "report_exports"("storage_key");

-- CreateIndex
CREATE INDEX "report_exports_status_next_attempt_at_idx" ON "report_exports"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "report_exports_requested_at_idx" ON "report_exports"("requested_at");

-- CreateIndex
CREATE INDEX "report_exports_requested_by_user_id_requested_at_idx" ON "report_exports"("requested_by_user_id", "requested_at");

-- ---------------------------------------------------------------------------
-- 3. Foreign keys
-- ---------------------------------------------------------------------------

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 4. Integrity rules Prisma cannot express
-- ---------------------------------------------------------------------------

-- 4.1 Formats and consistent states -------------------------------------------------
ALTER TABLE "report_exports"
    ADD CONSTRAINT "report_exports_number_chk" CHECK ("number" ~ '^RPT-[0-9]{6,}$'),
    ADD CONSTRAINT "report_exports_parameters_chk" CHECK (jsonb_typeof("parameters") = 'object'),
    ADD CONSTRAINT "report_exports_fingerprint_chk" CHECK ("fingerprint" ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT "report_exports_sha256_chk" CHECK ("sha256" IS NULL OR "sha256" ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT "report_exports_text_chk" CHECK (
        length(btrim("title")) BETWEEN 1 AND 300
        AND length("filter_summary") <= 1000
        AND length(btrim("template_version")) BETWEEN 1 AND 20
        AND ("failure_message" IS NULL OR length("failure_message") BETWEEN 1 AND 500)
        AND ("file_name" IS NULL OR length("file_name") BETWEEN 5 AND 200)
    ),
    ADD CONSTRAINT "report_exports_counts_chk" CHECK (
        "progress" BETWEEN 0 AND 100
        AND "attempts" >= 0
        AND ("processed_rows" IS NULL OR "processed_rows" >= 0)
        AND ("total_rows" IS NULL OR "total_rows" >= 0)
        AND ("size_bytes" IS NULL OR "size_bytes" > 0)
    ),
    -- A running job holds a lease; a ready job has its file and its data snapshot;
    -- a failed job says why. Only a ready job has a file.
    ADD CONSTRAINT "report_exports_status_chk" CHECK (
        CASE "status"
            WHEN 'QUEUED' THEN "lease_expires_at" IS NULL AND "storage_key" IS NULL
                AND "completed_at" IS NULL
            WHEN 'RUNNING' THEN "started_at" IS NOT NULL AND "lease_expires_at" IS NOT NULL
                AND "storage_key" IS NULL AND "completed_at" IS NULL
            WHEN 'READY' THEN "storage_key" IS NOT NULL AND "file_name" IS NOT NULL
                AND "size_bytes" IS NOT NULL AND "sha256" IS NOT NULL
                AND "completed_at" IS NOT NULL AND "data_snapshot_at" IS NOT NULL
                AND "progress" = 100 AND "lease_expires_at" IS NULL AND "failure_message" IS NULL
            WHEN 'FAILED' THEN "failed_at" IS NOT NULL AND "failure_message" IS NOT NULL
                AND "storage_key" IS NULL AND "lease_expires_at" IS NULL
        END
    );

-- 4.2 One identical request per user in progress -------------------------------------
-- Repeating an export that is queued or running reuses the job (spec REP 05:
-- no duplicate work); the service reads this index's row before inserting and
-- the index settles concurrent requests.
CREATE UNIQUE INDEX "report_exports_in_progress_key"
    ON "report_exports" ("requested_by_user_id", "fingerprint")
    WHERE "status" IN ('QUEUED', 'RUNNING');

-- 4.3 Lifecycle ----------------------------------------------------------------------
-- New jobs start queued. What was requested never changes; a ready job is
-- final; allowed moves: Queued -> Running, Running -> Running (progress and
-- lease), Running -> Queued (a failed attempt waiting for its retry),
-- Running -> Ready / Failed, Failed -> Queued (a retry). Jobs are never deleted.
CREATE FUNCTION "report_exports_check_write"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Report exports are never deleted' USING ERRCODE = 'check_violation';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'QUEUED' OR NEW."progress" <> 0 OR NEW."attempts" <> 0
            OR NEW."started_at" IS NOT NULL OR NEW."failed_at" IS NOT NULL THEN
            RAISE EXCEPTION 'A report export starts queued' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW."id" <> OLD."id" OR NEW."number" <> OLD."number"
        OR NEW."report_type" <> OLD."report_type" OR NEW."parameters" <> OLD."parameters"
        OR NEW."fingerprint" <> OLD."fingerprint" OR NEW."title" <> OLD."title"
        OR NEW."filter_summary" <> OLD."filter_summary"
        OR NEW."requested_by_user_id" <> OLD."requested_by_user_id"
        OR NEW."requested_at" <> OLD."requested_at"
        OR NEW."template_version" <> OLD."template_version" THEN
        RAISE EXCEPTION 'What a report export was requested for cannot change'
            USING ERRCODE = 'check_violation';
    END IF;

    IF OLD."status" = 'READY' THEN
        RAISE EXCEPTION 'A ready report export is final' USING ERRCODE = 'check_violation';
    END IF;

    IF NOT (
        (OLD."status" = 'QUEUED' AND NEW."status" = 'RUNNING')
        OR (OLD."status" = 'RUNNING' AND NEW."status" IN ('RUNNING', 'QUEUED', 'READY', 'FAILED'))
        OR (OLD."status" = 'FAILED' AND NEW."status" = 'QUEUED')
    ) THEN
        RAISE EXCEPTION 'A report export cannot move from % to %', OLD."status", NEW."status"
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW."attempts" < OLD."attempts" THEN
        RAISE EXCEPTION 'Report export attempts only increase' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "report_exports_check_write"
    BEFORE INSERT OR UPDATE OR DELETE ON "report_exports"
    FOR EACH ROW EXECUTE FUNCTION "report_exports_check_write"();

CREATE FUNCTION "report_exports_prevent_truncate"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Report exports are never deleted' USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "report_exports_prevent_truncate"
    BEFORE TRUNCATE ON "report_exports"
    FOR EACH STATEMENT EXECUTE FUNCTION "report_exports_prevent_truncate"();

-- 4.4 Defence in depth ---------------------------------------------------------------
-- As for the business records of earlier phases: no role but the owner may
-- DELETE or TRUNCATE export jobs.
DO $$
DECLARE
    grant_row record;
BEGIN
    FOR grant_row IN
        SELECT DISTINCT table_name, privilege_type, grantee
        FROM information_schema.role_table_grants
        WHERE table_schema = current_schema()
          AND grantee <> current_user
          AND table_name = 'report_exports'
          AND privilege_type IN ('DELETE', 'TRUNCATE')
    LOOP
        IF grant_row.grantee = 'PUBLIC' THEN
            EXECUTE format('REVOKE %s ON TABLE %I FROM PUBLIC', grant_row.privilege_type, grant_row.table_name);
        ELSE
            EXECUTE format('REVOKE %s ON TABLE %I FROM %I', grant_row.privilege_type, grant_row.table_name, grant_row.grantee);
        END IF;
    END LOOP;
END;
$$;
