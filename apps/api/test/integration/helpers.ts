import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { Express } from 'express';
import supertest from 'supertest';

import { createApp } from '../../src/app.js';
import { type Config, loadConfig } from '../../src/config/env.js';
import { type Container, createContainer } from '../../src/container.js';
import type { Clock } from '../../src/lib/clock.js';
import { createLogger } from '../../src/lib/logger.js';

export const WEB_ORIGIN = 'http://localhost:3000';
export const TEST_PASSWORD = 'Correct horse battery 9';

/** Controllable clock for session expiry and lockout scenarios. */
export class TestClock implements Clock {
  private current = new Date();

  now(): Date {
    return new Date(this.current);
  }

  advance(milliseconds: number): void {
    this.current = new Date(this.current.getTime() + milliseconds);
  }
}

export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    ...process.env,
    LOG_LEVEL: 'silent',
    WEB_ORIGINS: WEB_ORIGIN,
    COOKIE_SECURE: 'false',
    SESSION_SECRET: 'integration-session-secret-0123456789',
    CSRF_SECRET: 'integration-csrf-secret-0123456789abc',
    // Shared-IP limits are raised so tests can sign in many times from 127.0.0.1;
    // the per-account lockout keeps its production default.
    RATE_LIMIT_MAX_REQUESTS: '100000',
    LOGIN_RATE_LIMIT_MAX_REQUESTS: '100000',
    LOGIN_IP_FAILURE_THRESHOLD: '100000',
    STORAGE_PROVIDER: 'local',
    STORAGE_LOCAL_ROOT: mkdtempSync(path.join(tmpdir(), 'lcs-it-storage-')),
    ...overrides,
  });
}

export interface TestContext {
  readonly config: Config;
  readonly container: Container;
  readonly clock: TestClock;
  readonly app: Express;
}

export function createTestContext(overrides: Record<string, string> = {}): TestContext {
  const config = testConfig(overrides);
  const clock = new TestClock();
  const container = createContainer(config, createLogger(config), { clock });
  return { config, container, clock, app: createApp(container) };
}

export interface TestUser {
  readonly id: string;
  readonly username: string;
  readonly password: string;
}

export async function createUser(
  container: Container,
  options: {
    readonly departmentCode?: string;
    readonly mustChangePassword?: boolean;
    readonly status?: 'ACTIVE' | 'DISABLED';
    readonly password?: string;
  } = {},
): Promise<TestUser> {
  const username = `user-${randomUUID().slice(0, 8)}`;
  const password = options.password ?? TEST_PASSWORD;
  const department = await container.prisma.department.findFirstOrThrow({
    where: { code: options.departmentCode ?? 'ADMIN', archivedAt: null },
  });
  const user = await container.prisma.user.create({
    data: {
      username,
      usernameNormalized: username,
      displayName: 'Integration Test User',
      passwordHash: await container.hasher.hash(password),
      departmentId: department.id,
      mustChangePassword: options.mustChangePassword ?? false,
      status: options.status ?? 'ACTIVE',
    },
  });
  return { id: user.id, username, password };
}

/** Signs in with a cookie-keeping agent and returns it with the CSRF token. */
export async function signIn(
  app: Express,
  user: Pick<TestUser, 'username' | 'password'>,
): Promise<{
  agent: ReturnType<typeof supertest.agent>;
  csrfToken: string;
  /** The `name=value` pair of the session cookie, for replaying it later. */
  sessionCookie: string;
}> {
  const agent = supertest.agent(app);
  const response = await agent
    .post('/api/v1/auth/login')
    .set('Origin', WEB_ORIGIN)
    .send({ username: user.username, password: user.password })
    .expect(200);
  const body = response.body as { data: { csrfToken: string } };
  const setCookie = ([] as string[]).concat(response.headers['set-cookie'] ?? []);
  const sessionCookie = setCookie[0]?.split(';')[0] ?? '';
  return { agent, csrfToken: body.data.csrfToken, sessionCookie };
}
