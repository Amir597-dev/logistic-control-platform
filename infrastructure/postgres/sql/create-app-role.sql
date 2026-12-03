-- Creates the least-privilege application role used by the API at runtime.
-- Run once per PostgreSQL cluster by an administrator.
--
-- Required psql variables:
--   app_user      name of the runtime role, e.g. lcs_app
--   app_password  its password
--
-- Example:
--   psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -v app_user=lcs_app \
--        -v app_password="$APP_DB_PASSWORD" -f create-app-role.sql
--
-- Then run grant-app-privileges.sql for every database the role uses.

CREATE ROLE :"app_user" LOGIN PASSWORD :'app_password'
    NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;

-- Bounded statement and idle-transaction time protects the pool from runaway work.
ALTER ROLE :"app_user" SET statement_timeout = '30s';
ALTER ROLE :"app_user" SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE :"app_user" SET timezone = 'UTC';
