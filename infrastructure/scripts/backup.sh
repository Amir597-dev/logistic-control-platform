#!/usr/bin/env bash
# Logistics Control System - database and document backup (spec section 15).
#
# Creates, in BACKUP_DIR:
#   lcs-db-<UTC timestamp>.dump        PostgreSQL custom-format dump (compressed)
#   lcs-files-<UTC timestamp>.tar.gz   private document storage (when STORAGE_DIR is set)
#   *.sha256                           checksum of every file
# Optionally encrypts every file for BACKUP_GPG_RECIPIENT and deletes the
# unencrypted copy. Deletes backups older than BACKUP_RETENTION_DAYS.
# Exits non-zero on any failure so the scheduler or monitor can alert.
#
# Required:
#   BACKUP_DATABASE_URL    postgresql://lcs_owner:...@host:5432/lcs (owner role)
#   BACKUP_DIR             destination directory (ideally a separate disk or mounted remote storage)
# Optional:
#   STORAGE_DIR            local document storage directory to archive
#   BACKUP_RETENTION_DAYS  default 30
#   BACKUP_GPG_RECIPIENT   GPG key id or e-mail; enables encryption at rest
#
# Example (daily at 01:30 UTC from cron on the Docker host):
#   30 1 * * * BACKUP_DATABASE_URL=... BACKUP_DIR=/var/backups/lcs /opt/lcs/backup.sh >> /var/log/lcs-backup.log 2>&1
set -euo pipefail
umask 077

: "${BACKUP_DATABASE_URL:?BACKUP_DATABASE_URL is required}"
: "${BACKUP_DIR:?BACKUP_DIR is required}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

log() { printf '%s backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

checksum() {
  (cd "$(dirname "$1")" && sha256sum "$(basename "$1")" > "$(basename "$1").sha256")
}

finalise() {
  local file="$1"
  if [ -n "${BACKUP_GPG_RECIPIENT:-}" ]; then
    gpg --batch --yes --trust-model always --encrypt --recipient "$BACKUP_GPG_RECIPIENT" \
      --output "$file.gpg" "$file"
    rm -f -- "$file"
    checksum "$file.gpg"
    log "encrypted $(basename "$file").gpg"
  else
    checksum "$file"
  fi
}

mkdir -p "$BACKUP_DIR"

DB_FILE="$BACKUP_DIR/lcs-db-$TIMESTAMP.dump"
log "dumping database to $(basename "$DB_FILE")"
pg_dump --dbname="$BACKUP_DATABASE_URL" --format=custom --compress=6 --file="$DB_FILE"
# A dump that cannot be listed is unusable; fail loudly instead of keeping it.
pg_restore --list "$DB_FILE" > /dev/null
finalise "$DB_FILE"

if [ -n "${STORAGE_DIR:-}" ]; then
  FILES_ARCHIVE="$BACKUP_DIR/lcs-files-$TIMESTAMP.tar.gz"
  log "archiving document storage to $(basename "$FILES_ARCHIVE")"
  tar -C "$STORAGE_DIR" -czf "$FILES_ARCHIVE" .
  tar -tzf "$FILES_ARCHIVE" > /dev/null
  finalise "$FILES_ARCHIVE"
fi

log "removing backups older than $RETENTION_DAYS days"
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'lcs-*' -mtime "+$RETENTION_DAYS" -print -delete

log "completed"
