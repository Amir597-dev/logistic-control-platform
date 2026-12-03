import supertest from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { resetUserPassword } from '../../src/database/reset-password.js';
import { generateTemporaryPassword } from '../../src/database/temporary-password.js';
import { createTestContext, createUser, signIn, WEB_ORIGIN } from './helpers.js';

const { app, container, config } = createTestContext();
const deps = {
  prisma: container.prisma,
  hasher: container.hasher,
  sessions: container.sessions,
  throttle: container.throttle,
  audit: container.audit,
  clock: container.clock,
};

afterAll(async () => {
  await container.dispose();
});

describe('break-glass reset-password command', () => {
  it('replaces the password, ends sessions, clears the lockout and forces a change', async () => {
    const user = await createUser(container);
    const { agent } = await signIn(app, user);

    // Lock the account with failed attempts.
    for (let attempt = 0; attempt < config.loginThrottle.accountFailureThreshold; attempt += 1) {
      await supertest(app)
        .post('/api/v1/auth/login')
        .set('Origin', WEB_ORIGIN)
        .send({ username: user.username, password: 'Wrong password 123' })
        .expect(401);
    }

    const temporaryPassword = generateTemporaryPassword(user.username);
    const result = await resetUserPassword(deps, {
      username: user.username.toUpperCase(),
      temporaryPassword,
      reason: 'Forgot password, verified by phone',
    });
    expect(result).toMatchObject({ status: 'reset', userId: user.id, revokedSessions: 1 });

    // The existing session no longer works.
    await agent.get('/api/v1/auth/me').expect(401);

    // The old password is rejected; the lockout is gone; the temporary password works
    // and the user must change it before doing anything else.
    await supertest(app)
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ username: user.username, password: user.password })
      .expect(401);
    const login = await supertest(app)
      .post('/api/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ username: user.username, password: temporaryPassword })
      .expect(200);
    expect(
      (login.body as { data: { user: { mustChangePassword: boolean } } }).data.user
        .mustChangePassword,
    ).toBe(true);

    const event = await container.prisma.auditEvent.findFirst({
      where: { action: 'user.password.reset', entityId: user.id },
    });
    expect(event?.metadata).toMatchObject({
      method: 'server-command',
      reason: 'Forgot password, verified by phone',
      revokedSessions: 1,
    });
    expect(JSON.stringify(event)).not.toContain(temporaryPassword);
  });

  it('refuses unknown users, disabled users, weak passwords and missing reasons', async () => {
    const disabled = await createUser(container, { status: 'DISABLED' });
    const active = await createUser(container);
    const strong = generateTemporaryPassword('x');

    await expect(
      resetUserPassword(deps, {
        username: 'nobody-here',
        temporaryPassword: strong,
        reason: 'Testing reset',
      }),
    ).resolves.toMatchObject({ status: 'refused' });
    await expect(
      resetUserPassword(deps, {
        username: disabled.username,
        temporaryPassword: strong,
        reason: 'Testing reset',
      }),
    ).resolves.toMatchObject({ status: 'refused' });
    await expect(
      resetUserPassword(deps, {
        username: active.username,
        temporaryPassword: 'password1234',
        reason: 'Testing reset',
      }),
    ).resolves.toMatchObject({ status: 'refused' });
    await expect(
      resetUserPassword(deps, {
        username: active.username,
        temporaryPassword: strong,
        reason: ' ',
      }),
    ).resolves.toMatchObject({ status: 'refused' });

    // Nothing changed for the active user.
    await signIn(app, active);
  });
});
