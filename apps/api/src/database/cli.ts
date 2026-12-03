import { parseArgs } from 'node:util';

import { z } from 'zod';

import { loadEnvFileIfPresent } from '../config/load-env-file.js';
import { systemClock } from '../lib/clock.js';
import { createPrismaClient } from '../lib/prisma.js';
import { AuditService } from '../modules/audit/index.js';
import { LoginThrottleService, PasswordHasher, SessionService } from '../modules/identity/index.js';
import { bootstrapAdmin } from './bootstrap-admin.js';
import { promptNewPassword } from './prompt.js';
import { syncReferenceData } from './reference-data.js';
import { resetUserPassword } from './reset-password.js';
import { generateTemporaryPassword } from './temporary-password.js';

const USAGE = `Usage:
  cli sync-reference-data
      Synchronise permissions and seeded departments (run after every migration).

  cli bootstrap-admin [--username admin] [--display-name "System Administrator"] [--prompt]
      Create the first administrator on an empty system.

  cli reset-password --username <name> --reason "<why>" [--prompt]
      Break-glass reset when nobody can sign in to reset the password in the application.

By default a strong one-time temporary password is generated and shown once.
With --prompt you type it instead (hidden, asked twice). Either way the user must
choose a new password at the next sign-in. Passwords are never read from files or
environment variables.`;

/**
 * Operational commands, run on the server. Only the variables these commands
 * need are read, so they can run in a migration job that does not hold the
 * API's session secrets.
 */
const CliEnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  ARGON2_MEMORY_KIB: z.coerce.number().int().min(19_456).default(19_456),
  ARGON2_TIME_COST: z.coerce.number().int().min(2).default(2),
  ARGON2_PARALLELISM: z.coerce.number().int().min(1).default(1),
});

/** Never used for authentication; the reset command only needs a value to build the service. */
const UNUSED_SESSION_SECRET = 'cli-does-not-create-or-validate-sessions';

async function run(argv: readonly string[]): Promise<number> {
  // pnpm may forward a bare "--" separator; it carries no meaning here.
  const [command, ...rest] = argv.filter((arg) => arg !== '--');
  const { values } = parseArgs({
    args: rest,
    options: {
      username: { type: 'string' },
      'display-name': { type: 'string' },
      reason: { type: 'string' },
      prompt: { type: 'boolean', default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  if (
    command !== 'sync-reference-data' &&
    command !== 'bootstrap-admin' &&
    command !== 'reset-password'
  ) {
    console.error(USAGE);
    return 2;
  }

  loadEnvFileIfPresent();
  const env = CliEnvSchema.parse(process.env);
  const prisma = createPrismaClient({ database: { url: env.DATABASE_URL } });
  const audit = new AuditService(prisma);
  const hasher = new PasswordHasher({
    memoryCostKib: env.ARGON2_MEMORY_KIB,
    timeCost: env.ARGON2_TIME_COST,
    parallelism: env.ARGON2_PARALLELISM,
  });

  const choosePassword = async (username: string) =>
    values.prompt ? promptNewPassword() : generateTemporaryPassword(username);

  try {
    switch (command) {
      case 'sync-reference-data': {
        const report = await syncReferenceData(prisma, audit);
        console.log('Reference data synchronised:', JSON.stringify(report));
        return 0;
      }

      case 'bootstrap-admin': {
        const username = values.username ?? 'admin';
        const password = await choosePassword(username);
        const result = await bootstrapAdmin(
          { prisma, hasher, audit },
          {
            username,
            password,
            displayName: values['display-name'] ?? 'System Administrator',
          },
        );
        if (result.status === 'skipped') {
          console.log(`Skipped: ${result.reason}`);
          return 0;
        }
        console.log(`Administrator "${username}" created (id ${result.userId}).`);
        if (!values.prompt) printTemporaryPassword(password);
        console.log('The password must be changed at the first sign-in.');
        return 0;
      }

      case 'reset-password': {
        if (!values.username || !values.reason) {
          console.error('reset-password needs --username and --reason.\n');
          console.error(USAGE);
          return 2;
        }
        const password = await choosePassword(values.username);
        const sessions = new SessionService(
          prisma,
          {
            secret: UNUSED_SESSION_SECRET,
            idleTimeoutMs: 1,
            absoluteTimeoutMs: 1,
            cookieName: 'unused',
            cookieSecure: true,
          },
          [],
          systemClock,
        );
        // Only the lockout reset is used here, so the policy values are irrelevant.
        const throttle = new LoginThrottleService(
          prisma,
          {
            accountFailureThreshold: 1,
            ipFailureThreshold: 1,
            lockoutBaseMs: 1,
            lockoutMaxMs: 1,
            failureWindowMs: 1,
          },
          systemClock,
        );
        const result = await resetUserPassword(
          { prisma, hasher, sessions, throttle, audit, clock: systemClock },
          { username: values.username, temporaryPassword: password, reason: values.reason },
        );
        if (result.status === 'refused') {
          console.error(`Not changed: ${result.reason}`);
          return 1;
        }
        console.log(
          `Password reset for "${values.username}". ${result.revokedSessions} active session(s) ended; failed-login lockout cleared.`,
        );
        if (!values.prompt) printTemporaryPassword(password);
        console.log(
          'The user must choose a new password at the next sign-in. This action was audited.',
        );
        return 0;
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

function printTemporaryPassword(password: string): void {
  console.log('');
  console.log('  Temporary password (shown only once, not stored anywhere):');
  console.log('');
  console.log(`      ${password}`);
  console.log('');
  console.log('  Give it to the user through a private channel. It stops working once changed.');
  console.log('');
}

run(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
