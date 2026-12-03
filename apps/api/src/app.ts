import cookieParser from 'cookie-parser';
import express, { type Express, type RequestHandler } from 'express';

import type { Container } from './container.js';
import { requireAuth } from './http/middleware/require-auth.js';
import { csrfProtection } from './http/middleware/csrf.js';
import { errorHandler, notFoundHandler } from './http/middleware/error-handler.js';
import { apiRateLimiter, loginRateLimiter } from './http/middleware/rate-limit.js';
import { requestId } from './http/middleware/request-id.js';
import { requestLogger } from './http/middleware/request-logger.js';
import { corsPolicy, noStore, originCheck, securityHeaders } from './http/middleware/security.js';
import { createHealthRouter } from './modules/health/index.js';
import { authenticate, createAuthRouter } from './modules/identity/index.js';
import { buildOpenApiDocument } from './openapi/document.js';

export const API_PREFIX = '/api/v1';
const LOGIN_PATH = `${API_PREFIX}/auth/login`;

/**
 * Request pipeline (spec section 9.2), in order:
 *  1. correlation id and request logging
 *  2. security headers, CORS policy, no-store caching
 *  3. health probes (before rate limits and sessions)
 *  4. body size limit and JSON parsing, cookies
 *  5. origin check and rate limit for every API route
 *  6. session resolution, then CSRF verification for state changes
 *  7. module routers (each route enforces authentication and permissions)
 *  8. not-found and central error handling
 */
export function createApp(container: Container): Express {
  const { config, logger } = container;
  const app = express();

  app.disable('x-powered-by');
  app.set('etag', false);
  app.set('trust proxy', config.http.trustProxy);

  app.use(requestId());
  app.use(requestLogger(logger));
  app.use(securityHeaders());
  const cors = corsPolicy(config.http.corsOrigins);
  if (cors) app.use('/api', cors);
  app.use('/api', noStore());

  app.use(`${API_PREFIX}/health`, createHealthRouter(container.health));

  app.use(
    express.json({ limit: config.http.bodyLimitBytes, strict: true, type: 'application/json' }),
  );
  app.use(cookieParser());
  app.use('/api', originCheck([...config.http.webOrigins, ...config.http.corsOrigins]));
  app.use('/api', apiRateLimiter(config.rateLimit));
  app.use(authenticate(container.sessions, config.session));
  app.use(csrfProtection(config.csrf.secret, [LOGIN_PATH]));

  app.use(
    `${API_PREFIX}/auth`,
    createAuthRouter({
      auth: container.auth,
      config,
      enabledModules: config.modules.enabled,
      loginRateLimiter: loginRateLimiter(config.rateLimit),
    }),
  );

  if (config.apiDocsEnabled) {
    const document = buildOpenApiDocument(config);
    const docsGuards: RequestHandler[] =
      config.appEnv === 'development' || config.appEnv === 'test' ? [] : [requireAuth()];
    app.get(`${API_PREFIX}/openapi.json`, ...docsGuards, (_req, res) => {
      res.json(document);
    });
  }

  app.use(notFoundHandler());
  app.use(errorHandler(logger));
  return app;
}
