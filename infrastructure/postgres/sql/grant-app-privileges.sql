-- Grants the runtime role access to one database. Run while connected to that
-- database, BEFORE its first migration, as the migration owner role or as an
-- administrator.
--
-- Required psql variables:
--   app_user  the runtime role, e.g. lcs_app
--   owner     the migration owner role that runs `prisma migrate deploy`
--             and therefore owns every table, e.g. lcs_owner
--   db        the database name
--
-- The runtime role can read and write rows but cannot change the schema. The
-- foundation migration additionally revokes UPDATE, DELETE and TRUNCATE on
-- audit_events from this role.

GRANT CONNECT ON DATABASE :"db" TO :"app_user";
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"app_user";

-- Objects created later by the owner (that is, by migrations) are usable by the app role.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_user";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO :"app_user";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
    GRANT EXECUTE ON FUNCTIONS TO :"app_user";
