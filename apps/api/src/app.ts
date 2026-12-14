import cookieParser from 'cookie-parser';
import express, { type Express, type RequestHandler } from 'express';

import type { Container } from './container.js';
import { requireAuth } from './http/middleware/require-auth.js';
import { csrfProtection } from './http/middleware/csrf.js';
import { errorHandler, notFoundHandler } from './http/middleware/error-handler.js';
import {
  apiRateLimiter,
  loginRateLimiter,
  reportRateLimiter,
  uploadRateLimiter,
} from './http/middleware/rate-limit.js';
import { requestId } from './http/middleware/request-id.js';
import { requestLogger } from './http/middleware/request-logger.js';
import { corsPolicy, noStore, originCheck, securityHeaders } from './http/middleware/security.js';
import { createAuditRouter } from './modules/audit/index.js';
import { createFinanceRouter, createInvoicesRouter } from './modules/finance/index.js';
import { createHealthRouter } from './modules/health/index.js';
import {
  authenticate,
  createAdministrationRouter,
  createAuthRouter,
} from './modules/identity/index.js';
import { createMasterDataRouter } from './modules/master-data/index.js';
import { createOperationsRouter } from './modules/operations/index.js';
import { createOrdersRouter } from './modules/orders/index.js';
import { createDashboardsRouter, createReportsRouter } from './modules/reporting/index.js';
import { createWaybillsRouter } from './modules/waybills/index.js';
import { buildOpenApiDocument } from './openapi/document.js';
import { requireModule } from './platform/modules.js';

export const API_PREFIX = '/api/v1';
const MASTER_DATA_PATHS = [
  '/company',
  '/customers',
  '/employees',
  '/agents',
  '/expense-types',
  '/exchange-rates',
  '/order-charge-rates',
] as const;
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

  app.use(
    API_PREFIX,
    createAdministrationRouter({ departments: container.departments, users: container.users }),
  );
  app.use(`${API_PREFIX}/audit-events`, createAuditRouter(container.auditQuery));
  // While the module is switched off, its paths answer 404 as if they did not exist.
  app.use(
    MASTER_DATA_PATHS.map((path) => `${API_PREFIX}${path}`),
    requireModule(config.modules.enabled, 'master-data'),
  );
  app.use(
    API_PREFIX,
    createMasterDataRouter({
      company: container.company,
      customers: container.customers,
      employees: container.employees,
      agents: container.agents,
      expenseTypes: container.expenseTypes,
      exchangeRates: container.exchangeRates,
      orderChargeRates: container.orderChargeRates,
    }),
  );
  app.use(
    `${API_PREFIX}/orders`,
    requireModule(config.modules.enabled, 'orders'),
    createOrdersRouter({ orders: container.orders, lookups: container.orderLookups }),
  );
  app.use(
    `${API_PREFIX}/operations`,
    requireModule(config.modules.enabled, 'operations'),
    createOperationsRouter({
      operations: container.operations,
      lookups: container.operationLookups,
      maxUploadBytes: config.storage.maxUploadBytes,
      uploadRateLimiter: uploadRateLimiter(config.rateLimit),
    }),
  );
  app.use(
    `${API_PREFIX}/waybills`,
    requireModule(config.modules.enabled, 'waybills'),
    createWaybillsRouter({ waybills: container.waybills, lookups: container.waybillLookups }),
  );
  app.use(
    `${API_PREFIX}/finance`,
    requireModule(config.modules.enabled, 'finance'),
    createFinanceRouter({
      ledger: container.ledger,
      lookups: container.financeLookups,
      maxUploadBytes: config.storage.maxUploadBytes,
      uploadRateLimiter: uploadRateLimiter(config.rateLimit),
    }),
  );
  app.use(
    `${API_PREFIX}/invoices`,
    requireModule(config.modules.enabled, 'finance'),
    createInvoicesRouter({
      invoices: container.invoices,
      maxUploadBytes: config.storage.maxUploadBytes,
      uploadRateLimiter: uploadRateLimiter(config.rateLimit),
    }),
  );

  app.use(
    `${API_PREFIX}/reports`,
    requireModule(config.modules.enabled, 'reports'),
    createReportsRouter({
      reports: container.reports,
      exports: container.reportExports,
      reportRateLimiter: reportRateLimiter(config.rateLimit),
    }),
  );
  app.use(
    `${API_PREFIX}/dashboards`,
    requireModule(config.modules.enabled, 'reports'),
    createDashboardsRouter(container.dashboards),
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
