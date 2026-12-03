-- Re-applies the audit-trail privilege hardening from the foundation
-- migration: no role other than the table owner may UPDATE, DELETE or
-- TRUNCATE audit_events. (The append-only trigger blocks those statements for
-- every role regardless; this removes the privileges as a second layer.)
--
-- Run as the owner role after any operation that recreates tables outside
-- `prisma migrate deploy`, such as restoring a backup into a database whose
-- default privileges grant the runtime role full DML. restore.sh runs it
-- automatically. Safe to run repeatedly.

DO $$
DECLARE
    grant_row record;
BEGIN
    FOR grant_row IN
        SELECT DISTINCT grantee
        FROM information_schema.role_table_grants
        WHERE table_schema = current_schema()
          AND table_name = 'audit_events'
          AND privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
          AND grantee <> current_user
    LOOP
        IF grant_row.grantee = 'PUBLIC' THEN
            EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "audit_events" FROM PUBLIC';
        ELSE
            EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "audit_events" FROM %I', grant_row.grantee);
        END IF;
    END LOOP;
END;
$$;
