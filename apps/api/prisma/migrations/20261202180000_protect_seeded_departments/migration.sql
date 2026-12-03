-- Seeded departments (Admin, Operation, Finance) are system departments:
-- confirmed with the client on 2026-12-02 that they cannot be archived.
--
--  * a seeded department can never be archived (check constraint);
--  * a seeded department can never be deleted, its code cannot change, and
--    no department can become or stop being "seeded" after creation (trigger).
-- Renaming a seeded department's display name remains possible.
-- Prisma cannot express these rules; keep them when generating migrations
-- (docs/database.md).

ALTER TABLE "departments"
    ADD CONSTRAINT "departments_seeded_not_archived_chk"
    CHECK (NOT ("is_seeded" AND "archived_at" IS NOT NULL));

CREATE FUNCTION "departments_protect_seeded"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD."is_seeded" THEN
            RAISE EXCEPTION 'Seeded department % cannot be deleted', OLD."code"
                USING ERRCODE = 'check_violation';
        END IF;
        RETURN OLD;
    END IF;

    IF NEW."is_seeded" IS DISTINCT FROM OLD."is_seeded" THEN
        RAISE EXCEPTION 'The seeded flag of department % cannot be changed', OLD."code"
            USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."is_seeded" AND NEW."code" IS DISTINCT FROM OLD."code" THEN
        RAISE EXCEPTION 'The code of seeded department % cannot be changed', OLD."code"
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "departments_protect_seeded"
    BEFORE UPDATE OR DELETE ON "departments"
    FOR EACH ROW EXECUTE FUNCTION "departments_protect_seeded"();
