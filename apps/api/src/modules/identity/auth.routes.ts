import {
  type AuthSession,
  ChangePasswordRequestSchema,
  LoginRequestSchema,
  type ModuleId,
} from '@lcs/contracts';
import { type RequestHandler, Router } from 'express';

import type { Config } from '../../config/env.js';
import { type AuthContext, getAuth, requestMeta } from '../../http/auth-context.js';
import { handle } from '../../http/handler.js';
import { requireAuth } from '../../http/middleware/require-auth.js';
import { sendData, sendNoContent } from '../../http/respond.js';
import { createCsrfToken } from '../../lib/csrf.js';
import type { AuthService } from './auth.service.js';
import { clearSessionCookie, readSessionCookie, setSessionCookie } from './session-cookie.js';

interface AuthRouterDeps {
  readonly auth: AuthService;
  readonly config: Pick<Config, 'session' | 'csrf'>;
  readonly enabledModules: readonly ModuleId[];
  readonly loginRateLimiter: RequestHandler;
}

/** Session lifecycle endpoints under /api/v1/auth (spec section 7.3). */
export function createAuthRouter(deps: AuthRouterDeps): Router {
  const { auth, config, enabledModules } = deps;
  const router = Router();

  const toDto = (context: AuthContext): AuthSession => ({
    user: {
      id: context.user.id,
      username: context.user.username,
      displayName: context.user.displayName,
      department: { ...context.user.department },
      mustChangePassword: context.user.mustChangePassword,
    },
    permissions: [...context.permissions].sort(),
    modules: [...enabledModules],
    csrfToken: createCsrfToken(config.csrf.secret, context.sessionId),
    session: {
      idleExpiresAt: context.session.idleExpiresAt.toISOString(),
      absoluteExpiresAt: context.session.absoluteExpiresAt.toISOString(),
    },
  });

  router.post(
    '/login',
    deps.loginRateLimiter,
    handle({ body: LoginRequestSchema }, async ({ body }, req, res) => {
      const result = await auth.login(
        body,
        requestMeta(req),
        readSessionCookie(req, config.session),
      );
      setSessionCookie(res, config.session, result.token, result.auth.session.absoluteExpiresAt);
      sendData(res, 200, toDto(result.auth));
    }),
  );

  router.get(
    '/me',
    requireAuth({ allowPendingPasswordChange: true }),
    handle({}, (_input, req, res) => {
      sendData(res, 200, toDto(getAuth(req)));
    }),
  );

  router.post(
    '/logout',
    requireAuth({ allowPendingPasswordChange: true }),
    handle({}, async (_input, req, res) => {
      await auth.logout(getAuth(req), requestMeta(req));
      clearSessionCookie(res, config.session);
      sendNoContent(res);
    }),
  );

  router.post(
    '/change-password',
    requireAuth({ allowPendingPasswordChange: true }),
    handle({ body: ChangePasswordRequestSchema }, async ({ body }, req, res) => {
      const result = await auth.changePassword(getAuth(req), body, requestMeta(req));
      setSessionCookie(res, config.session, result.token, result.auth.session.absoluteExpiresAt);
      sendData(res, 200, toDto(result.auth));
    }),
  );

  return router;
}
