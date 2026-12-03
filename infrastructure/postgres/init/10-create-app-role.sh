#!/bin/sh
# Executed once by the official postgres image when its data directory is
# first initialised (docker-entrypoint-initdb.d). Creates the runtime role,
# grants it access to the main database and, when POSTGRES_TEST_DB is set,
# creates and prepares the integration-test database too.
set -eu

: "${APP_DB_USER:?APP_DB_USER must be set}"
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD must be set}"
SQL_DIR=/docker-entrypoint-sql

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_user="$APP_DB_USER" -v app_password="$APP_DB_PASSWORD" \
  -f "$SQL_DIR/create-app-role.sql"

grant() {
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$1" \
    -v app_user="$APP_DB_USER" -v owner="$POSTGRES_USER" -v db="$1" \
    -f "$SQL_DIR/grant-app-privileges.sql"
}

grant "$POSTGRES_DB"

if [ -n "${POSTGRES_TEST_DB:-}" ]; then
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -c "CREATE DATABASE \"$POSTGRES_TEST_DB\" OWNER \"$POSTGRES_USER\""
  grant "$POSTGRES_TEST_DB"
fi
