import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { PermissionCode } from '@lcs/contracts';
import type { Express } from 'express';
import supertest from 'supertest';

import { createApp } from '../../src/app.js';
import { type Config, loadConfig } from '../../src/config/env.js';
import { type Container, createContainer } from '../../src/container.js';
import type { Clock } from '../../src/lib/clock.js';
import { createLogger } from '../../src/lib/logger.js';

export const WEB_ORIGIN = 'http://localhost:3000';
export const TEST_PASSWORD = 'Correct horse battery 9';

/** Phase 3 routes live in the master-data module, which tests switch on explicitly. */
export const WITH_MASTER_DATA = { ENABLED_MODULES: 'identity,master-data' } as const;

/** Phase 4 orders need master data (customers, agents, charge rates) as well. */
export const WITH_ORDERS = { ENABLED_MODULES: 'identity,master-data,orders' } as const;

/** Phase 5 operations post to orders and read master data (rates, expense types, employees). */
export const WITH_OPERATIONS = {
  ENABLED_MODULES: 'identity,master-data,orders,operations',
} as const;

/** Phase 6 waybills ship orders that operations have moved to Processing. */
export const WITH_WAYBILLS = {
  ENABLED_MODULES: 'identity,master-data,orders,operations,waybills',
} as const;

/** Phase 7 finance posts orders' charges and operations and reads master data. */
export const WITH_FINANCE = {
  ENABLED_MODULES: 'identity,master-data,orders,operations,waybills,finance',
} as const;

/** Phase 8 reports and dashboards read every earlier module. */
export const WITH_REPORTS = {
  ENABLED_MODULES: 'identity,master-data,orders,operations,waybills,finance,reports',
} as const;

/** One file of a multipart test request. */
export interface TestFile {
  readonly field: string;
  readonly content: Buffer;
  readonly fileName?: string;
  readonly contentType?: string;
}

export interface MultipartParts {
  readonly fields?: Readonly<Record<string, string>>;
  readonly files?: readonly TestFile[];
  readonly headers?: Readonly<Record<string, string>>;
}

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
    LOG_LEVEL: process.env.IT_LOG_LEVEL ?? 'silent',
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

/**
 * Creates an active department holding exactly `permissions` and returns its
 * code, for permission tests (a user receives their department's grants).
 */
export async function createDepartmentWith(
  container: Container,
  permissions: readonly PermissionCode[],
): Promise<string> {
  const code = `T_${randomUUID().slice(0, 8).toUpperCase()}`;
  await container.prisma.department.create({
    data: {
      code,
      name: `Test ${code}`,
      permissions: { create: permissions.map((permissionCode) => ({ permissionCode })) },
    },
  });
  return code;
}

export type ApiClient = Awaited<ReturnType<typeof apiAs>>;

/**
 * Signs in and returns request builders that always send the web Origin and,
 * for state-changing methods, the CSRF token.
 */
export async function apiAs(app: Express, user: Pick<TestUser, 'username' | 'password'>) {
  const { agent, csrfToken } = await signIn(app, user);
  return {
    get: (url: string) => agent.get(url).set('Origin', WEB_ORIGIN),
    post: (url: string, body: object = {}) =>
      agent.post(url).set('Origin', WEB_ORIGIN).set('X-CSRF-Token', csrfToken).send(body),
    put: (url: string, body: object) =>
      agent.put(url).set('Origin', WEB_ORIGIN).set('X-CSRF-Token', csrfToken).send(body),
    patch: (url: string, body: object) =>
      agent.patch(url).set('Origin', WEB_ORIGIN).set('X-CSRF-Token', csrfToken).send(body),
    /** POST as multipart/form-data: text fields first, then the files. */
    multipart: (url: string, parts: MultipartParts) => {
      let request = agent.post(url).set('Origin', WEB_ORIGIN).set('X-CSRF-Token', csrfToken);
      for (const [name, value] of Object.entries(parts.headers ?? {})) {
        request = request.set(name, value);
      }
      for (const [name, value] of Object.entries(parts.fields ?? {})) {
        request = request.field(name, value);
      }
      for (const file of parts.files ?? []) {
        request = request.attach(file.field, file.content, {
          filename: file.fileName ?? 'document.pdf',
          contentType: file.contentType ?? 'application/pdf',
        });
      }
      return request;
    },
    /** GET returning the raw response body as a Buffer (downloads). */
    download: (url: string) =>
      agent
        .get(url)
        .set('Origin', WEB_ORIGIN)
        .buffer(true)
        .parse((response, callback) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => {
            callback(null, Buffer.concat(chunks));
          });
        }),
  };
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

/**
 * Completes an order as Phases 5 and 6 do, for tests of other modules: a
 * Pending order moves to Processing (what its first posted operation does),
 * then one committed waybill ships every recorded container or the whole bulk
 * quantity. A container order must have all its planned containers recorded.
 */
export async function shipWholeOrder(
  container: Container,
  orderId: string,
  actor: Pick<TestUser, 'id' | 'username'>,
): Promise<void> {
  const order = await container.prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { containers: { where: { removedAt: null } } },
  });
  if (order.status === 'PENDING') {
    await container.prisma.order.update({
      where: { id: orderId },
      data: { status: 'PROCESSING', version: { increment: 1 } },
    });
  }
  const context = {
    actor: { id: actor.id, username: actor.username },
    request: { requestId: randomUUID(), ipAddress: undefined, userAgent: undefined },
    permissions: new Set<PermissionCode>(),
  };
  const details = {
    driverName: 'Test Driver',
    vehiclePlate: 'DJ-1000',
    waybillDate: '2026-01-02',
    checkpoint: 'PK12 Gate',
    finalDestination: 'Addis Ababa',
    inspectionLocation: 'GALAFI' as const,
    weightKg: '1000',
    tariffDestinationUsd: '100',
    goodsDescription: order.goodsDescription,
  };
  await container.waybills.create(
    order.shipmentType === 'CONTAINER'
      ? {
          orderId,
          shipmentType: 'CONTAINER',
          containerIds: order.containers.map((row) => row.id),
          ...details,
          tariffReturnUsd: '50',
        }
      : {
          orderId,
          shipmentType: 'BULK',
          quantity: order.bulkQuantity?.toFixed() ?? '0',
          ...details,
        },
    context,
  );
}
