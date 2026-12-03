#!/usr/bin/env bash
# Logistics Control System - database restore (spec section 15.1).
#
# Usage:
#   RESTORE_DATABASE_URL=postgresql://lcs_owner:...@host:5432/lcs_restore \
#     restore.sh <lcs-db-YYYYMMDDTHHMMSSZ.dump[.gpg]> [--replace]
#
# Restores into the target database inside a single transaction: either the
# whole backup is restored or nothing changes. By default the target must be
# empty, so a running database is never overwritten by accident. --replace
# drops existing objects first; use it only after the recovery decision has
# been approved (runbook: docs/operations/backup-and-restore.md).
#
# Restore into an isolated database first, verify it, then switch the
# application over. The roles lcs_owner and lcs_app must exist on the target
# server (infrastructure/postgres/sql/create-app-role.sql). The script needs
# harden-audit-privileges.sql from the repository (override with HARDEN_SQL).
set -euo pipefail
umask 077
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HARDEN_SQL="${HARDEN_SQL:-$SCRIPT_DIR/../postgres/sql/harden-audit-privileges.sql}"

: "${RESTORE_DATABASE_URL:?RESTORE_DATABASE_URL is required}"
BACKUP_FILE="${1:?usage: restore.sh <backup-file> [--replace]}"
MODE="${2:-}"

log() { printf '%s restore: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

[ -f "$BACKUP_FILE" ] || { log "backup file not found: $BACKUP_FILE"; exit 1; }

if [ -f "$BACKUP_FILE.sha256" ]; then
  (cd "$(dirname "$BACKUP_FILE")" && sha256sum --check --quiet "$(basename "$BACKUP_FILE").sha256")
  log "checksum verified"
else
  log "warning: no checksum file next to the backup; integrity not verified"
fi

WORK_DIR="$(mktemp -d)"
trap 'rm -rf -- "$WORK_DIR"' EXIT
DUMP="$BACKUP_FILE"
if [[ "$BACKUP_FILE" == *.gpg ]]; then
  DUMP="$WORK_DIR/restore.dump"
  gpg --batch --yes --decrypt --output "$DUMP" "$BACKUP_FILE"
  log "decrypted backup"
fi
pg_restore --list "$DUMP" > /dev/null

EXISTING_TABLES="$(psql "$RESTORE_DATABASE_URL" -tAc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")"
RESTORE_OPTIONS=(--dbname="$RESTORE_DATABASE_URL" --single-transaction --exit-on-error)
if [ "$EXISTING_TABLES" != "0" ]; then
  if [ "$MODE" != "--replace" ]; then
    log "target database is not empty ($EXISTING_TABLES tables); refusing without --replace"
    exit 1
  fi
  RESTORE_OPTIONS+=(--clean --if-exists)
  log "replacing existing objects"
fi

pg_restore "${RESTORE_OPTIONS[@]}" "$DUMP"

# Default privileges on the target may have re-granted DML on the audit trail
# while tables were recreated; remove it again.
psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$HARDEN_SQL"
log "audit-trail privileges hardened"

log "restored; row counts for verification:"
psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -c "
  SELECT 'users' AS table_name, count(*) FROM users
  UNION ALL SELECT 'departments', count(*) FROM departments
  UNION ALL SELECT 'audit_events', count(*) FROM audit_events
  UNION ALL SELECT '_prisma_migrations', count(*) FROM _prisma_migrations"
log "completed - verify balances and sample documents before switching traffic"
