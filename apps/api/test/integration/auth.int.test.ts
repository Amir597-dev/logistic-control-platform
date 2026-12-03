import supertest from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestContext, createUser, signIn, TEST_PASSWORD, WEB_ORIGIN } from './helpers.js';

const context = createTestContext();
const { app, container, clock, config } = context;
const api = () => supertest(app);

interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string>; requestId: string };
}
interface SessionBody {
  data: {
    user: { username: string; mustChangePassword: boolean; department: { code: string } };
    permissions: string[];
    modules: string[];
    csrfToken: string;
  };
  meta: { requestId: string };
}

beforeEach(async () => {
  await container.prisma.loginThrottle.deleteMany();
});

afterAll(async () => {
  await container.dispose();
});

describe('POST /api/v1/auth/login', () => {
  it('creates a session with a hardened cookie and returns permissions (IAM 02, IAM 03)', async () => {
    const user = await createUser(container);
    const response = await api()
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ username: `  ${user.username.toUpperCase()} `, password: user.password })
      .expect(200);

    const cookie = String(response.headers['set-cookie']);
    expect(cookie).toContain(`${config.session.cookieName}=`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');

    const body = response.body as SessionBody;
    expect(body.data.user.username).toBe(user.username);
    expect(body.data.user.department.code).toBe('ADMIN');
    expect(body.data.permissions).toContain('users.manage');
    expect(body.data.modules).toEqual(['identity']);
    expect(body.data.csrfToken.length).toBeGreaterThan(20);
    expect(response.headers['cache-control']).toBe('no-store');

    const event = await container.prisma.auditEvent.findFirst({
      where: { action: 'auth.login.succeeded', entityId: user.id },
    });
    expect(event?.requestId).toBe(body.meta.requestId);
  });

  it('returns the same generic error for a wrong password, an unknown user and a disabled user', async () => {
    const active = await createUser(container);
    const disabled = await createUser(container, { status: 'DISABLED' });

    const attempts = [
      { username: active.username, password: 'Wrong password 123' },
      { username: 'no-such-user', password: TEST_PASSWORD },
      { username: disabled.username, password: disabled.password },
    ];
    for (const attempt of attempts) {
      const response = await api()
        .post('/api/v1/auth/login')
        .set('Origin', WEB_ORIGIN)
        .send(attempt)
        .expect(401);
      const { error } = response.body as ErrorBody;
      expect(error.code).toBe('INVALID_CREDENTIALS');
      expect(error.message).toBe('Invalid username or password');
      expect(response.headers['set-cookie']).toBeUndefined();
    }

    const reasons = await container.prisma.auditEvent.findMany({
      where: { action: 'auth.login.failed', entityId: { in: [active.id, disabled.id] } },
      select: { metadata: true },
    });
    expect(reasons.map((row) => (row.metadata as { reason: string }).reason).sort()).toEqual([
      'account_disabled',
      'wrong_password',
    ]);
  });

  it('locks the account after repeated failures, even for the correct password (IAM 06)', async () => {
    const user = await createUser(container);
    for (let attempt = 0; attempt < config.loginThrottle.accountFailureThreshold; attempt += 1) {
      await api()
        .post('/api/v1/auth/login')
        .set('Origin', WEB_ORIGIN)
        .send({ username: user.username, password: 'Wrong password 123' })
        .expect(401);
    }

    const locked = await api()
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ username: user.username, password: user.password })
      .expect(429);
    expect((locked.body as ErrorBody).error.code).toBe('RATE_LIMITED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);

    clock.advance(config.loginThrottle.lockoutBaseMs + 1_000);
    await api()
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ username: user.username, password: user.password })
      .expect(200);
  });

  it('throttles unknown usernames the same way, revealing nothing about accounts', async () => {
    for (let attempt = 0; attempt < config.loginThrottle.accountFailureThreshold; attempt += 1) {
      await api()
        .post('/api/v1/auth/login')
        .set('Origin', WEB_ORIGIN)
        .send({ username: 'ghost-account', password: 'Wrong password 123' })
        .expect(401);
    }
    await api()
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ username: 'ghost-account', password: 'Wrong password 123' })
      .expect(429);
  });

  it('rejects unknown fields and malformed JSON', async () => {
    const invalid = await api()
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ username: 'a', password: 'b', isAdmin: true })
      .expect(422);
    expect((invalid.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');

    const malformed = await api()
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .set('Content-Type', 'application/json')
      .send('{"username": ')
      .expect(400);
    expect((malformed.body as ErrorBody).error.code).toBe('MALFORMED_REQUEST');
  });

  it('rejects state-changing requests from an untrusted origin', async () => {
    const response = await api()
      .post('/api/v1/auth/login')
      .set('Origin', 'https://attacker.example')
      .send({ username: 'anyone', password: TEST_PASSWORD })
      .expect(403);
    expect((response.body as ErrorBody).error.code).toBe('ORIGIN_NOT_ALLOWED');
  });
});

describe('session lifecycle', () => {
  it('requires authentication for /auth/me', async () => {
    const response = await api().get('/api/v1/auth/me').expect(401);
    expect((response.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');
  });

  it('reports SESSION_EXPIRED and clears the cookie for an unknown session token', async () => {
    const response = await api()
      .get('/api/v1/auth/me')
      .set('Cookie', `${config.session.cookieName}=forged-token`)
      .expect(401);
    expect((response.body as ErrorBody).error.code).toBe('SESSION_EXPIRED');
    expect(String(response.headers['set-cookie'])).toContain(`${config.session.cookieName}=;`);
  });

  it('expires an idle session (IAM 04)', async () => {
    const user = await createUser(container);
    const { agent } = await signIn(app, user);
    await agent.get('/api/v1/auth/me').expect(200);

    clock.advance(config.session.idleTimeoutMs + 60_000);
    const response = await agent.get('/api/v1/auth/me').expect(401);
    expect((response.body as ErrorBody).error.code).toBe('SESSION_EXPIRED');
  });

  it('requires the CSRF token to log out, then revokes the session', async () => {
    const user = await createUser(container);
    const { agent, csrfToken } = await signIn(app, user);

    const rejected = await agent.post('/api/v1/auth/logout').set('Origin', WEB_ORIGIN).expect(403);
    expect((rejected.body as ErrorBody).error.code).toBe('CSRF_TOKEN_INVALID');

    await agent
      .post('/api/v1/auth/logout')
      .set('Origin', WEB_ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .expect(204);
    await agent.get('/api/v1/auth/me').expect(401);
  });

  it('stores only a keyed hash of the session token', async () => {
    const user = await createUser(container);
    const response = await api()
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ username: user.username, password: user.password })
      .expect(200);
    const token = /=([^;]+)/.exec(String(response.headers['set-cookie']))?.[1] ?? '';
    const sessions = await container.prisma.session.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.tokenHash).not.toBe(token);
    expect(sessions[0]?.tokenHash).not.toContain(token);
  });
});

describe('temporary password flow', () => {
  it('blocks protected routes until the password is changed, then rotates the session', async () => {
    const user = await createUser(container, { mustChangePassword: true });
    const { agent, csrfToken, sessionCookie } = await signIn(app, user);

    const me = await agent.get('/api/v1/auth/me').expect(200);
    expect((me.body as SessionBody).data.user.mustChangePassword).toBe(true);

    const weak = await agent
      .post('/api/v1/auth/change-password')
      .set('Origin', WEB_ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .send({ currentPassword: user.password, newPassword: 'password1234' })
      .expect(422);
    expect((weak.body as ErrorBody).error.code).toBe('PASSWORD_POLICY_VIOLATION');

    const changed = await agent
      .post('/api/v1/auth/change-password')
      .set('Origin', WEB_ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .send({ currentPassword: user.password, newPassword: 'A much better passphrase 7' })
      .expect(200);
    const body = changed.body as SessionBody;
    expect(body.data.user.mustChangePassword).toBe(false);
    expect(body.data.csrfToken).not.toBe(csrfToken);

    // The previous session was revoked; the agent now holds the new cookie.
    await api().get('/api/v1/auth/me').set('Cookie', sessionCookie).expect(401);
    await agent.get('/api/v1/auth/me').expect(200);
  });
});

describe('audit trail', () => {
  it('cannot be updated or deleted by the application role (AUD 03)', async () => {
    await expect(
      container.prisma.$executeRawUnsafe(`UPDATE "audit_events" SET "action" = 'x.y'`),
    ).rejects.toThrow();
    await expect(
      container.prisma.$executeRawUnsafe('DELETE FROM "audit_events"'),
    ).rejects.toThrow();
  });
});

describe('platform behaviour', () => {
  it('reports liveness and readiness', async () => {
    const live = await api().get('/api/v1/health/live').expect(200);
    expect((live.body as { data: { status: string } }).data.status).toBe('ok');

    const ready = await api().get('/api/v1/health/ready').expect(200);
    expect((ready.body as { data: { checks: Record<string, string> } }).data.checks).toEqual({
      database: 'ok',
      migrations: 'ok',
      storage: 'ok',
    });
  });

  it('echoes a safe correlation id and answers unknown routes with NOT_FOUND', async () => {
    const response = await api()
      .get('/api/v1/does-not-exist')
      .set('X-Request-Id', 'test-correlation-123')
      .expect(404);
    expect(response.headers['x-request-id']).toBe('test-correlation-123');
    expect((response.body as ErrorBody).error).toEqual({
      code: 'NOT_FOUND',
      message: 'The requested resource was not found',
      requestId: 'test-correlation-123',
    });
  });

  it('sends security headers', async () => {
    const response = await api().get('/api/v1/health/live').expect(200);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
