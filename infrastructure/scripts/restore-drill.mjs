#!/usr/bin/env node
// Logistics Control System – timed backup and restore drill (spec 11 "Recovery
// time", section 15; ADR 0011).
//
//  1. pg_dump (custom format) of the source database, as backup.sh does;
//  2. restores it into a fresh database `<source>_restore_drill` on the same
//     server (dropped first if a previous drill left it, and at the end unless
//     --keep is given);
//  3. compares the row count of every table, the applied migrations and the
//     ledger balance of every account between source and restore;
//  4. prints the timings against the 8-hour recovery-time target and, with
//     --report <file>, writes them as Markdown evidence for the UAT pack.
//
// Usage (owner role, which may create databases):
//   node infrastructure/scripts/restore-drill.mjs                     # apps/api/.env.test
//   RESTORE_DRILL_SOURCE_URL=postgresql://lcs_owner@host:5432/lcs node … --report drill.md
// The password is taken from the URL or PGPASSWORD and passed to the
// PostgreSQL tools through the environment, never on the command line.
// pg_dump, pg_restore and psql must be on PATH (or set PG_BIN).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';

const RTO_HOURS = 8;
const args = process.argv.slice(2);
const keep = args.includes('--keep');
const reportIndex = args.indexOf('--report');
const reportFile = reportIndex >= 0 ? args[reportIndex + 1] : undefined;

function sourceUrl() {
  if (process.env.RESTORE_DRILL_SOURCE_URL) return process.env.RESTORE_DRILL_SOURCE_URL;
  const file = path.resolve(import.meta.dirname, '../../apps/api/.env.test');
  if (existsSync(file)) {
    const env = parseEnv(readFileSync(file, 'utf8'));
    if (env.DATABASE_MIGRATION_URL) return env.DATABASE_MIGRATION_URL;
  }
  throw new Error('Set RESTORE_DRILL_SOURCE_URL (owner role) or create apps/api/.env.test');
}

const source = new URL(sourceUrl());
const sourceDb = source.pathname.replace(/^\//, '');
const drillDb = `${sourceDb}_restore_drill`;
if (!/^[a-z0-9_]+$/i.test(sourceDb)) throw new Error(`Unexpected database name ${sourceDb}`);

const pgEnv = {
  ...process.env,
  PGHOST: source.hostname,
  PGPORT: source.port || '5432',
  PGUSER: decodeURIComponent(source.username),
  PGPASSWORD: decodeURIComponent(source.password) || process.env.PGPASSWORD || '',
};
const bin = (name) => (process.env.PG_BIN ? path.join(process.env.PG_BIN, name) : name);

function run(name, toolArgs) {
  const result = spawnSync(bin(name), toolArgs, { env: pgEnv, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`${name} failed (${String(result.status)}): ${result.stderr || result.error}`);
  }
  return result.stdout;
}

/** Runs SQL and returns rows as arrays of strings (tab separated, unaligned). */
function query(database, sql) {
  return run('psql', [
    '-X',
    '-A',
    '-t',
    '-F',
    '\t',
    '-v',
    'ON_ERROR_STOP=1',
    '-d',
    database,
    '-c',
    sql,
  ])
    .split(/\r?\n/)
    .filter((line) => line !== '')
    .map((line) => line.split('\t'));
}

function timed(label, action) {
  const started = performance.now();
  const value = action();
  const seconds = (performance.now() - started) / 1000;
  console.log(`${label.padEnd(28)} ${seconds.toFixed(1)} s`);
  return { value, seconds };
}

function tableCounts(database) {
  const tables = query(
    database,
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1",
  ).map(([table]) => table);
  return Object.fromEntries(
    tables.map((table) => [
      table,
      Number(query(database, `SELECT count(*) FROM "${table}"`)[0][0]),
    ]),
  );
}

function fingerprint(database) {
  const migrations = query(
    database,
    'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY 1',
  ).map(([name]) => name);
  const balances = query(
    database,
    `SELECT coalesce(customer_id::text, employee_id::text) AS account,
            sum(CASE WHEN direction = 'CREDIT' THEN amount_usd ELSE -amount_usd END)::text
       FROM ledger_transactions GROUP BY 1 ORDER BY 1`,
  );
  return { migrations, balances: balances.map((row) => row.join('=')) };
}

const workdir = mkdtempSync(path.join(tmpdir(), 'lcs-restore-drill-'));
const dumpFile = path.join(workdir, `${sourceDb}.dump`);
const startedAt = new Date();
console.log(`Restore drill of ${sourceDb} on ${pgEnv.PGHOST}:${pgEnv.PGPORT} → ${drillDb}\n`);

try {
  const dump = timed('Backup (pg_dump -Fc)', () =>
    run('pg_dump', ['-Fc', '--no-password', '-d', sourceDb, '-f', dumpFile]),
  );
  const sizeMb = statSync(dumpFile).size / 1024 / 1024;
  query('postgres', `DROP DATABASE IF EXISTS "${drillDb}" WITH (FORCE)`);
  query('postgres', `CREATE DATABASE "${drillDb}"`);
  const restore = timed('Restore (pg_restore)', () =>
    run('pg_restore', ['--no-password', '--exit-on-error', '-d', drillDb, dumpFile]),
  );
  const verify = timed('Verification', () => {
    const before = tableCounts(sourceDb);
    const after = tableCounts(drillDb);
    const differences = Object.keys({ ...before, ...after }).filter(
      (table) => before[table] !== after[table],
    );
    const a = fingerprint(sourceDb);
    const b = fingerprint(drillDb);
    return {
      tables: Object.keys(before).length,
      rows: Object.values(before).reduce((sum, count) => sum + count, 0),
      differences,
      migrationsMatch: JSON.stringify(a.migrations) === JSON.stringify(b.migrations),
      migrations: a.migrations.length,
      balancesMatch: JSON.stringify(a.balances) === JSON.stringify(b.balances),
      accounts: a.balances.length,
    };
  });

  const total = dump.seconds + restore.seconds + verify.seconds;
  const v = verify.value;
  const passed = v.differences.length === 0 && v.migrationsMatch && v.balancesMatch;
  const lines = [
    `# Restore drill – ${startedAt.toISOString()}`,
    '',
    `| Item | Result |`,
    `| --- | --- |`,
    `| Source | \`${sourceDb}\` on ${pgEnv.PGHOST}:${pgEnv.PGPORT} |`,
    `| Dump size | ${sizeMb.toFixed(2)} MB |`,
    `| Backup time | ${dump.seconds.toFixed(1)} s |`,
    `| Restore time | ${restore.seconds.toFixed(1)} s |`,
    `| Verification time | ${verify.seconds.toFixed(1)} s |`,
    `| Total | ${total.toFixed(1)} s (target: restore within ${String(RTO_HOURS)} h) |`,
    `| Tables compared | ${String(v.tables)} (${String(v.rows)} rows) |`,
    `| Row-count differences | ${v.differences.length ? v.differences.join(', ') : 'none'} |`,
    `| Applied migrations identical | ${v.migrationsMatch ? 'yes' : 'NO'} (${String(v.migrations)}) |`,
    `| Ledger balances identical | ${v.balancesMatch ? 'yes' : 'NO'} (${String(v.accounts)} accounts) |`,
    `| Result | **${passed ? 'PASSED' : 'FAILED'}** |`,
    '',
    'Document storage is restored separately from the files archive (backup.sh); see',
    'docs/operations/backup-and-restore.md.',
  ];
  console.log(`\n${lines.join('\n')}`);
  if (reportFile) writeFileSync(reportFile, `${lines.join('\n')}\n`);
  process.exitCode = passed ? 0 : 1;
} finally {
  if (!keep) {
    try {
      query('postgres', `DROP DATABASE IF EXISTS "${drillDb}" WITH (FORCE)`);
    } catch (error) {
      console.error(`Could not drop ${drillDb}: ${String(error)}`);
    }
  }
  rmSync(workdir, { recursive: true, force: true });
}
