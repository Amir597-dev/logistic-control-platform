# Backup and restore runbook

Targets (spec section 11): recovery point ≤ 24 hours with daily backups; restore within 8 hours
once infrastructure is available.

## What is backed up

| Asset         | How                                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| PostgreSQL    | `infrastructure/scripts/backup.sh`: `pg_dump` custom format, verified with `pg_restore --list`       |
| Documents     | Same script with `STORAGE_DIR` (local storage); for S3 use bucket versioning                         |
| Configuration | Non-secret configuration in Git; secrets in the client's secret store (inventory kept by the client) |
| Images        | Tagged release images kept through the rollback window                                               |

Each file gets a `.sha256` checksum. With `BACKUP_GPG_RECIPIENT` set, files are encrypted for
that GPG key and the plain copies are deleted. Backups older than `BACKUP_RETENTION_DAYS`
(default 30) are removed.

## Daily schedule (Docker host)

```cron
30 1 * * * BACKUP_DATABASE_URL='postgresql://lcs_owner:…@127.0.0.1:5432/lcs' \
  BACKUP_DIR=/var/backups/lcs STORAGE_DIR=/var/lib/docker/volumes/lcs_document-storage/_data \
  BACKUP_GPG_RECIPIENT=backups@client.example /opt/lcs/infrastructure/scripts/backup.sh \
  >> /var/log/lcs-backup.log 2>&1
```

Copy `BACKUP_DIR` off the server (separate disk, object storage or another site). A backup that
only lives on the production server is not a backup. Alert when the job exits non-zero or when
no new file appeared in 26 hours.

## Restore procedure (spec section 15.1)

1. Declare the incident; stop writes if continued use could worsen data loss
   (`docker compose stop api web`).
2. Identify the last verified release, database backup and document archive.
3. Restore into an **isolated, empty** database:
   ```bash
   createdb -O lcs_owner lcs_restore
   psql -d lcs_restore -v app_user=lcs_app -v owner=lcs_owner -v db=lcs_restore \
        -f infrastructure/postgres/sql/grant-app-privileges.sql
   RESTORE_DATABASE_URL=postgresql://lcs_owner:…@host/lcs_restore \
     infrastructure/scripts/restore.sh /var/backups/lcs/lcs-db-<timestamp>.dump.gpg
   ```
   The script verifies the checksum, decrypts, restores in a single transaction, re-applies the
   audit-trail privilege hardening and prints row counts. It refuses a non-empty target unless
   `--replace` is given.
4. Restore documents: `tar -xzf lcs-files-<timestamp>.tar.gz -C <storage directory>`.
5. Verify: row counts, constraints, a sample of operation documents, critical balances
   (from Phase 7) and that the readiness endpoint reports `ready` against the restored database.
6. Switch the application to the restored database only after the business owner and the
   technical owner approve the verification.
7. Record the actual recovery point, recovery time, missing data and follow-up actions.

## Monthly rehearsal

Restore the latest backup into a scratch database on staging, run step 5, and record the time
taken. An untested backup is assumed not to work.
