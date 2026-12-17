# Staging load test and region fix – 2026-12-17

`pnpm perf` (k6, `tests/performance/load.js`) run from the developer's PC in Ethiopia against the
staging API on Render's free plan with the Neon free database. Short profile:
`LOAD_VUS=10`, `LOAD_DURATION=1m`, `LOAD_SEED_ORDERS=20`, 30 s ramp-up, no think time. During the run
only, the staging API had `RATE_LIMIT_MAX_REQUESTS=100000` and `LOGIN_RATE_LIMIT_MAX_REQUESTS=1000`,
because every request came from one IP address.

## Finding: API and database in different regions

The first staging deployment had the API in **Virginia (US East)** and the database in **Frankfurt
(AWS Europe Central 1)**. Every database round trip then crossed the Atlantic (about 90–100 ms), and
a request makes many of them one after another (session, permissions, query, total count, audit
record; writes also a transaction and ledger postings). The API and web services were recreated in
**Frankfurt**, next to the database.

| Same test (10 users)      | API Virginia, DB Frankfurt | API and DB Frankfurt | Target (spec 11) |
| ------------------------- | -------------------------- | -------------------- | ---------------- |
| Reads, 95th percentile    | 2.91 s                     | 996 ms               | < 500 ms         |
| Reads, median             | 2.01 s                     | 396 ms               | —                |
| Writes, 95th percentile   | 5.48 s                     | 1.57 s               | < 800 ms         |
| Writes, median            | 4.70 s                     | 877 ms               | —                |
| Reports, 95th percentile  | 3.17 s                     | 956 ms               | < 5 s            |
| One seed order (one user) | about 3.7 s                | about 0.4 s          | —                |
| Requests per second       | 2.4                        | 16.0                 | —                |
| Requests / errors         | 446 / 0                    | 1,767 / 0            | < 1 % errors     |
| Checks passed             | 100 %                      | 100 %                | > 99 %           |

## Health checks (seconds, from the developer's PC)

`/health/live` touches no database; `/health/ready` also checks the database and storage.

| Run | Virginia: live | Virginia: ready | Frankfurt: live | Frankfurt: ready |
| --- | -------------- | --------------- | --------------- | ---------------- |
| 1   | 18.10          | 1.29            | 0.73            | 0.35             |
| 2   | 0.39           | 1.01            | 0.23            | 0.26             |
| 3   | 1.09           | 1.41            | 0.25            | 0.30             |
| 4   | 0.32           | 0.61            | 0.28            | 0.26             |

- Run 1 in Virginia (18 s) is the free service waking up after about 15 minutes idle.
- In Virginia `ready` took 0.3–0.6 s longer than `live`: the database checks crossed the Atlantic.
  In Frankfurt `ready` takes about as long as `live`, so database round trips are now negligible.
- In Frankfurt, about 0.23–0.28 s of every request is the network path from the PC to Frankfurt and
  back, before any server work. The load test runs from the same PC, so every measured request
  includes it.

## Assessment

- **Correctness under concurrency:** passed. No errors and no failed checks in either run.
- **Reports:** within target (p95 956 ms against 5 s).
- **Reads and writes:** not within target on this setup. Taking away the network baseline of about
  0.25 s leaves a median server time of about 150 ms for reads and about 630 ms for writes. The slow
  tail is attributed to the free plans (a fraction of a CPU on Render, a small Neon compute that
  sleeps), since the same code met every target with 50 users on a development PC
  ([load-test-2026-12-14](load-test-2026-12-14.md)). This is an estimate; the API logs each
  request's server time (`responseTime`) for confirmation.
- **Not used for sign-off.** The spec 11 read and write targets are to be measured on the
  production plan, with web, API, database and storage in one region, an instance that does not
  sleep, and k6 run from the same region (or the network baseline reported separately). See known
  risk R-002.
- Users in Ethiopia and Djibouti will see their own network time to Frankfurt (about 150–300 ms,
  depending on the connection) on top of server time.
