#!/usr/bin/env node
// Runs the k6 load test with the administrator seeded for the browser tests
// (apps/e2e/.auth/seed.json, written by `pnpm e2e`), or with K6_USERNAME /
// K6_PASSWORD from the environment for staging. Writes the k6 summary to
// tests/performance/results/summary-<timestamp>.json.
//
//   node tests/performance/run.mjs            # API on http://127.0.0.1:4100
//   K6_API_URL=https://staging.example/api/v1 K6_ORIGIN=https://staging.example \
//     K6_USERNAME=... K6_PASSWORD=... node tests/performance/run.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
const seedFile = path.resolve(here, '../../apps/e2e/.auth/seed.json');
const env = { ...process.env };
if (!env.K6_USERNAME && existsSync(seedFile)) {
  const { accounts } = JSON.parse(readFileSync(seedFile, 'utf8'));
  env.K6_USERNAME = accounts.admin.username;
  env.K6_PASSWORD = accounts.admin.password;
}
if (!env.K6_USERNAME || !env.K6_PASSWORD) {
  console.error('Set K6_USERNAME and K6_PASSWORD, or run `pnpm e2e` first to seed accounts.');
  process.exit(2);
}

const results = path.join(here, 'results');
mkdirSync(results, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const summary = path.join(results, `summary-${stamp}.json`);
const k6 = process.env.K6_BIN ?? 'k6';
const run = spawnSync(k6, ['run', '--summary-export', summary, path.join(here, 'load.js')], {
  stdio: 'inherit',
  env,
});
if (run.error) {
  console.error(`Could not start k6 (${k6}): ${run.error.message}. Install k6 or set K6_BIN.`);
  process.exit(2);
}
console.log(`\nSummary written to ${summary}`);
process.exit(run.status ?? 1);
