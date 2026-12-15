import { randomUUID } from 'node:crypto';

import { MODULES } from '@lcs/contracts';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildOpenApiDocument } from '../../src/openapi/document.js';
import {
  type ApiClient,
  apiAs,
  createDepartmentWith,
  createTestContext,
  createUser,
  signIn,
  type TestUser,
  WEB_ORIGIN,
  WITH_REPORTS,
} from './helpers.js';

/**
 * Phase 9 security sweep (spec 10 and 12.1, ADR 0011). Every operation of the
 * OpenAPI document, with every module switched on, is called:
 *  - without a session: 401;
 *  - by a signed-in user whose department holds no permission: 403;
 *  - for state changes, without the CSRF token or from a foreign Origin: 403.
 * A new route that forgets its guard fails here without a test of its own.
 * Answers never carry stack traces or internal details.
 */
const { app, container, config } = createTestContext(WITH_REPORTS);

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
interface Operation {
  readonly method: Method;
  readonly path: string;
  readonly url: string;
  readonly needsSession: boolean;
  readonly needsCsrf: boolean;
}
interface ErrorBody {
  error?: { code: string; message: string; requestId?: string };
}

/** Routes every signed-in user may call, whatever their department. */
const SELF_SERVICE = new Set(['GET /auth/me', 'POST /auth/logout', 'POST /auth/change-password']);

const document = buildOpenApiDocument({
  release: 'test',
  session: config.session,
  modules: { enabled: [...MODULES] },
}) as { paths: Record<string, Record<string, { security?: Record<string, unknown>[] }>> };

const operations: Operation[] = Object.entries(document.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => {
    const security = operation.security ?? [];
    return {
      method: method as Method,
      path,
      // Path parameters get well-formed values that match no record.
      url: `/api/v1${path
        .replace('{accountType}', 'CUSTOMER')
        .replace(/\{[^}]+\}/g, () => randomUUID())}`,
      needsSession: security.some((scheme) => 'sessionCookie' in scheme),
      needsCsrf: security.some((scheme) => 'csrfToken' in scheme),
    };
  }),
);
const label = (operation: Operation) => `${operation.method.toUpperCase()} ${operation.path}`;

/** Calls an operation through a signed-in client, with an empty body for state changes. */
function call(client: ApiClient, operation: Operation) {
  switch (operation.method) {
    case 'get':
      return client.get(operation.url);
    case 'post':
      return client.post(operation.url, {});
    case 'put':
      return client.put(operation.url, {});
    case 'patch':
      return client.patch(operation.url, {});
    case 'delete':
      throw new Error(`No DELETE route is expected: ${operation.path}`);
  }
}

function expectSafeError(body: unknown): void {
  const text = JSON.stringify(body);
  expect(text).not.toMatch(/\bat .+\.(ts|js):\d+/); // stack frames
  expect(text).not.toMatch(/prisma|postgres|SELECT |node_modules|[A-Z]:\\\\/i);
  expect((body as ErrorBody).error?.code).toEqual(expect.any(String));
}

let admin: TestUser;
let adminClient: ApiClient;
let nobody: ApiClient;

beforeAll(async () => {
  admin = await createUser(container);
  adminClient = await apiAs(app, admin);
  nobody = await apiAs(
    app,
    await createUser(container, { departmentCode: await createDepartmentWith(container, []) }),
  );
});

afterAll(async () => {
  await container.dispose();
});

describe('the sweep covers the whole API', () => {
  it('documents every module and marks every non-public route as session-protected', () => {
    expect(operations.length).toBeGreaterThan(120);
    const publicRoutes = operations.filter((operation) => !operation.needsSession).map(label);
    expect(publicRoutes.sort()).toEqual([
      'GET /health/live',
      'GET /health/ready',
      'POST /auth/login',
    ]);
    for (const operation of operations) {
      if (operation.method !== 'get' && operation.needsSession) {
        expect(operation.needsCsrf, label(operation)).toBe(true);
      }
    }
  });
});

describe('without a session (spec 10: authentication)', () => {
  it('answers 401 on every protected route, with a safe body', async () => {
    const failures: string[] = [];
    for (const operation of operations.filter((entry) => entry.needsSession)) {
      const response = await supertest(app)
        [operation.method](operation.url)
        .set('Origin', WEB_ORIGIN)
        .send({});
      if (response.status !== 401)
        failures.push(`${label(operation)} → ${String(response.status)}`);
      expectSafeError(response.body);
    }
    expect(failures).toEqual([]);
  });

  it('refuses a forged or tampered session cookie', async () => {
    const { sessionCookie } = await signIn(app, admin);
    const [name, value = ''] = sessionCookie.split('=');
    const tampered = `${name ?? ''}=${value.slice(0, -2)}${value.endsWith('A') ? 'B' : 'A'}`;
    for (const cookie of [tampered, `${name ?? ''}=${randomUUID()}`]) {
      await supertest(app).get('/api/v1/auth/me').set('Cookie', cookie).expect(401);
    }
  });
});

describe('without the permission (spec 10: authorization, IDOR)', () => {
  it('answers 403 on every business route to a user whose department holds no permission', async () => {
    const failures: string[] = [];
    for (const operation of operations.filter(
      (entry) => entry.needsSession && !SELF_SERVICE.has(label(entry)),
    )) {
      const response = await call(nobody, operation);
      if (response.status !== 403)
        failures.push(`${label(operation)} → ${String(response.status)}`);
      else expect((response.body as ErrorBody).error?.code, label(operation)).toBe('FORBIDDEN');
      expectSafeError(response.body);
    }
    expect(failures).toEqual([]);
  });

  it('checks the permission before reading the record: an existing id answers like an unknown one', async () => {
    const customer = (
      (
        await adminClient
          .post('/api/v1/customers', {
            customerName: 'Idor Check',
            companyName: `Idor Check ${randomUUID().slice(0, 6)}`,
            initials: `I${randomUUID()
              .replace(/[^a-f]/g, '')
              .slice(0, 3)
              .toUpperCase()
              .padEnd(3, 'Q')}`,
            registrationDate: '2010-01-01',
          })
          .expect(201)
      ).body as { data: { id: string } }
    ).data;
    const known = await nobody.get(`/api/v1/customers/${customer.id}`).expect(403);
    const unknown = await nobody.get(`/api/v1/customers/${randomUUID()}`).expect(403);
    expect((known.body as ErrorBody).error?.message).toBe(
      (unknown.body as ErrorBody).error?.message,
    );
  });
});

describe('cross-site request forgery (spec 10: CSRF and Origin)', () => {
  it('refuses every state change without the CSRF token', async () => {
    const { agent } = await signIn(app, admin);
    const failures: string[] = [];
    for (const operation of operations.filter((entry) => entry.needsCsrf)) {
      const response = await agent[operation.method](operation.url)
        .set('Origin', WEB_ORIGIN)
        .send({});
      if (response.status !== 403)
        failures.push(`${label(operation)} → ${String(response.status)}`);
      expectSafeError(response.body);
    }
    expect(failures).toEqual([]);
  });

  it('refuses a state change from a foreign Origin even with a valid token', async () => {
    const { agent, csrfToken } = await signIn(app, admin);
    for (const operation of operations.filter((entry) => entry.needsCsrf).slice(0, 25)) {
      await agent[operation.method](operation.url)
        .set('Origin', 'https://evil.example')
        .set('X-CSRF-Token', csrfToken)
        .send({})
        .expect(403);
    }
  });

  it('does not accept one session’s CSRF token on another session', async () => {
    const first = await signIn(app, admin);
    const second = await signIn(app, admin);
    await second.agent
      .post('/api/v1/agents')
      .set('Origin', WEB_ORIGIN)
      .set('X-CSRF-Token', first.csrfToken)
      .send({ name: `Cross Session ${randomUUID().slice(0, 6)}` })
      .expect(403);
  });
});

describe('safe responses (spec 10: headers and error handling)', () => {
  it('sends hardening headers and hides the framework', async () => {
    for (const url of ['/api/v1/health/live', '/api/v1/auth/me', '/api/v1/no-such-route']) {
      const response = await supertest(app).get(url).set('Origin', WEB_ORIGIN);
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-powered-by']).toBeUndefined();
      expect(
        response.headers['x-frame-options'] ?? response.headers['content-security-policy'],
      ).toBeDefined();
      expect(response.headers['x-request-id']).toEqual(expect.any(String));
    }
    const me = await adminClient.get('/api/v1/auth/me').expect(200);
    expect(me.headers['cache-control']).toMatch(/no-store/);
  });

  it('answers unknown routes, malformed JSON and oversized bodies without internal details', async () => {
    const unknown = await adminClient.get('/api/v1/no-such-route').expect(404);
    expectSafeError(unknown.body);

    const { agent, csrfToken } = await signIn(app, admin);
    const malformed = await agent
      .post('/api/v1/agents')
      .set('Origin', WEB_ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .set('Content-Type', 'application/json')
      .send('{"name": ')
      .expect(400);
    expectSafeError(malformed.body);

    const oversized = await agent
      .post('/api/v1/agents')
      .set('Origin', WEB_ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .send({ name: 'x'.repeat(2 * 1024 * 1024) });
    expect([413, 422]).toContain(oversized.status);
    expectSafeError(oversized.body);
  });

  it('does not let a disabled user keep using an open session', async () => {
    const user = await createUser(container);
    const client = await apiAs(app, user);
    await client.get('/api/v1/customers').expect(200);
    await container.prisma.user.update({ where: { id: user.id }, data: { status: 'DISABLED' } });
    await client.get('/api/v1/customers').expect(401);
  });
});
