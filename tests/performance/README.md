# Load test (k6)

Baseline load test with the spec section 11 targets (ADR 0011):

| Target                          | Threshold in `load.js`                                                      |
| ------------------------------- | --------------------------------------------------------------------------- |
| 95 % of ordinary reads < 500 ms | `http_req_duration{type:read}: p(95)<500`                                   |
| 95 % of writes < 800 ms         | `http_req_duration{type:write}: p(95)<800`                                  |
| Common filtered reports < 5 s   | `http_req_duration{type:report}: p(95)<5000`                                |
| Unexpected server errors < 1 %  | `http_req_failed: rate<0.01`, `server_errors: count<1`, `checks: rate>0.99` |
| 50 concurrent users             | `LOAD_VUS=50`, 30 s ramp-up, `LOAD_DURATION` (default 3 m) at full load     |

Mix per iteration: 70 % reads (order list / search / detail, operations, waybills, customers, ledger,
balance), 20 % writes (an order and a deposit), 10 % reports (order dashboard, customer
transactions, expenses by order, operations dashboard). File transfer is excluded, as the
specification says. `setup()` first creates `LOAD_SEED_ORDERS` (200) orders so lists are representative, printing its progress; it may take up to `LOAD_SETUP_TIMEOUT` (15 m), since a remote staging server is much slower at this than a local one.

## Run

Install k6 (`winget install GrafanaLabs.k6`, `brew install k6` or the Grafana packages), then:

```bash
# Local: start the E2E stack (pnpm e2e seeds the accounts), then
node tests/performance/run.mjs

# Staging
K6_API_URL=https://staging.example/api/v1 K6_ORIGIN=https://staging.example \
K6_USERNAME=... K6_PASSWORD=... node tests/performance/run.mjs
```

The API's per-IP rate limits must allow the test's traffic (one IP sends everything): raise
`RATE_LIMIT_MAX_REQUESTS` and `LOGIN_RATE_LIMIT_MAX_REQUESTS` for the run, then restore them.
Summaries are written to `tests/performance/results/` (git-ignored); copy the one you report into
`docs/uat/evidence`.
