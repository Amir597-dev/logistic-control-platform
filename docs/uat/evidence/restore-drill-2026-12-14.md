# Restore drill – 2026-12-14T19:25:17.799Z

| Item                         | Result                              |
| ---------------------------- | ----------------------------------- |
| Source                       | `lcs_test` on localhost:5432        |
| Dump size                    | 1.16 MB                             |
| Backup time                  | 40.7 s                              |
| Restore time                 | 8.7 s                               |
| Verification time            | 11.9 s                              |
| Total                        | 61.3 s (target: restore within 8 h) |
| Tables compared              | 37 (9621 rows)                      |
| Row-count differences        | none                                |
| Applied migrations identical | yes (10)                            |
| Ledger balances identical    | yes (2 accounts)                    |
| Result                       | **PASSED**                          |

Document storage is restored separately from the files archive (backup.sh); see
docs/operations/backup-and-restore.md.
