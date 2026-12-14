import {
  ApiErrorBodySchema,
  AuthSessionSchema,
  ChangePasswordRequestSchema,
  dataEnvelope,
  HEADERS,
  LivenessSchema,
  LoginRequestSchema,
  type ModuleId,
  ReadinessSchema,
} from '@lcs/contracts';

import type { Config } from '../config/env.js';
import {
  authenticated,
  authenticatedMutation,
  errorResponse,
  json,
  type JsonSchema,
  schema,
} from './builders.js';
import { administrationPaths, masterDataPaths } from './phase-3-paths.js';
import { ordersPaths } from './phase-4-paths.js';
import { operationsPaths } from './phase-5-paths.js';
import { waybillsPaths } from './phase-6-paths.js';
import { financePaths } from './phase-7-paths.js';
import { reportsPaths } from './phase-8-paths.js';

/**
 * OpenAPI 3.1 document generated from the same Zod schemas that validate
 * requests (spec section 7.1), so documentation cannot drift from behaviour.
 * Served at GET /api/v1/openapi.json outside production when API_DOCS_ENABLED
 * is true. New modules add their paths here; a module that is switched off
 * in the environment is left out, like its routes.
 */
export function buildOpenApiDocument(
  config: Pick<Config, 'release' | 'session'> & {
    readonly modules: { readonly enabled: readonly ModuleId[] };
  },
): JsonSchema {
  const enabled = new Set(config.modules.enabled);
  return {
    openapi: '3.1.0',
    info: {
      title: 'Logistics Control System API',
      version: config.release,
      description:
        'Internal REST API. Successful responses use `{ data, meta: { requestId } }`; lists ' +
        'add `page`, `pageSize` and `total` to `meta`. Errors use ' +
        '`{ error: { code, message, fields?, requestId } }`. State-changing requests made with a ' +
        `session require the \`${HEADERS.csrfToken}\` header returned by /auth/login and /auth/me. ` +
        'Updates, archive and restore carry the `version` that was read; a stale version ' +
        'answers 409 VERSION_CONFLICT.',
    },
    servers: [{ url: '/api/v1' }],
    components: {
      securitySchemes: {
        sessionCookie: { type: 'apiKey', in: 'cookie', name: config.session.cookieName },
        csrfToken: { type: 'apiKey', in: 'header', name: HEADERS.csrfToken },
      },
      schemas: { ErrorResponse: schema(ApiErrorBodySchema) },
    },
    paths: {
      '/health/live': {
        get: {
          tags: ['Health'],
          summary: 'Process liveness',
          responses: {
            '200': { description: 'Alive', content: json(dataEnvelope(LivenessSchema)) },
          },
        },
      },
      '/health/ready': {
        get: {
          tags: ['Health'],
          summary: 'Readiness: database, migrations and document storage',
          responses: {
            '200': { description: 'Ready', content: json(dataEnvelope(ReadinessSchema)) },
            '503': { description: 'Not ready', content: json(dataEnvelope(ReadinessSchema)) },
          },
        },
      },
      '/auth/login': {
        post: {
          tags: ['Authentication'],
          summary: 'Sign in with username and password',
          description:
            'Creates a server-side session and sets an HttpOnly session cookie. Failed attempts ' +
            'return a generic INVALID_CREDENTIALS error and are throttled per account and per IP.',
          requestBody: { required: true, content: json(LoginRequestSchema, 'input') },
          responses: {
            '200': { description: 'Signed in', content: json(dataEnvelope(AuthSessionSchema)) },
            '401': errorResponse('INVALID_CREDENTIALS'),
            '403': errorResponse('ORIGIN_NOT_ALLOWED'),
            '422': errorResponse('VALIDATION_ERROR'),
            '429': errorResponse('RATE_LIMITED (see Retry-After header)'),
          },
        },
      },
      '/auth/me': {
        get: {
          tags: ['Authentication'],
          summary: 'Current user, effective permissions, enabled modules and CSRF token',
          security: authenticated,
          responses: {
            '200': {
              description: 'Current session',
              content: json(dataEnvelope(AuthSessionSchema)),
            },
            '401': errorResponse('UNAUTHENTICATED or SESSION_EXPIRED'),
          },
        },
      },
      '/auth/logout': {
        post: {
          tags: ['Authentication'],
          summary: 'End the current session',
          security: authenticatedMutation,
          responses: {
            '204': { description: 'Signed out' },
            '401': errorResponse('UNAUTHENTICATED or SESSION_EXPIRED'),
            '403': errorResponse('CSRF_TOKEN_INVALID'),
          },
        },
      },
      '/auth/change-password': {
        post: {
          tags: ['Authentication'],
          summary: 'Change own password; ends all sessions and starts a new one',
          security: authenticatedMutation,
          requestBody: { required: true, content: json(ChangePasswordRequestSchema, 'input') },
          responses: {
            '200': {
              description: 'Password changed',
              content: json(dataEnvelope(AuthSessionSchema)),
            },
            '401': errorResponse('UNAUTHENTICATED or SESSION_EXPIRED'),
            '403': errorResponse('CSRF_TOKEN_INVALID'),
            '422': errorResponse('VALIDATION_ERROR or PASSWORD_POLICY_VIOLATION'),
            '429': errorResponse('RATE_LIMITED'),
          },
        },
      },
      ...administrationPaths(),
      ...(enabled.has('master-data') ? masterDataPaths() : {}),
      ...(enabled.has('orders') ? ordersPaths() : {}),
      ...(enabled.has('operations') ? operationsPaths() : {}),
      ...(enabled.has('waybills') ? waybillsPaths() : {}),
      ...(enabled.has('finance') ? financePaths() : {}),
      ...(enabled.has('reports') ? reportsPaths() : {}),
    },
  };
}
