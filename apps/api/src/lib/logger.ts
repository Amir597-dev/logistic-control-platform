import { pino, type Logger } from 'pino';

import type { Config } from '../config/env.js';

/**
 * Structured JSON logger (spec section 14.1). Every line carries service,
 * environment and release. Secrets, cookies, tokens and password fields are
 * redacted even if a caller logs them by mistake.
 */
export const REDACTED_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  'password',
  'currentPassword',
  'newPassword',
  'passwordHash',
  'token',
  'csrfToken',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.passwordHash',
  '*.token',
  '*.tokenHash',
  '*.csrfToken',
  '*.secret',
] as const;

export function createLogger(config: Pick<Config, 'logLevel' | 'appEnv' | 'release'>): Logger {
  return pino({
    level: config.logLevel,
    base: { service: 'lcs-api', env: config.appEnv, release: config.release },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
    },
    redact: { paths: [...REDACTED_PATHS], censor: '[REDACTED]' },
  });
}

export type { Logger };
