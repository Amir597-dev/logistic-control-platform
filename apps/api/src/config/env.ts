import path from 'node:path';

import {
  ALWAYS_ENABLED_MODULES,
  isModuleId,
  type ModuleId,
  SESSION_COOKIE_NAMES,
} from '@lcs/contracts';
import { z } from 'zod';

/**
 * Environment configuration (spec sections 9.3 and 13.6).
 *
 * Configuration is read once at start-up, validated, and frozen. The process
 * refuses to start when a required value is missing or malformed. Error
 * messages name the variable but never echo its value, because several
 * variables are secrets.
 */

const csv = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );

const positiveInt = (fallback: number) => z.coerce.number().int().positive().default(fallback);

const origin = z.string().refine((value) => {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
  } catch {
    return false;
  }
}, 'must be an origin such as https://lcs.example.com (scheme, host and optional port only)');

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    APP_RELEASE: z.string().min(1).default('dev'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    TRUST_PROXY: z.string().default('loopback, linklocal, uniquelocal'),
    WEB_ORIGINS: csv.pipe(z.array(origin).min(1, 'at least one origin is required')),
    CORS_ORIGINS: csv.pipe(z.array(origin)),
    REQUEST_BODY_LIMIT_KB: positiveInt(1024),

    DATABASE_URL: z
      .string()
      .refine(
        (value) => value.startsWith('postgresql://') || value.startsWith('postgres://'),
        'must be a PostgreSQL connection URL',
      ),
    /** Maximum open connections per API instance (node-postgres pool). */
    DATABASE_POOL_MAX: positiveInt(10),
    /** How long a request waits for a free connection before failing. */
    DATABASE_POOL_TIMEOUT_SECONDS: positiveInt(10),

    SESSION_SECRET: z.string().min(32, 'must be at least 32 characters'),
    CSRF_SECRET: z.string().min(32, 'must be at least 32 characters'),
    SESSION_IDLE_TIMEOUT_MINUTES: positiveInt(8 * 60),
    SESSION_ABSOLUTE_TIMEOUT_MINUTES: positiveInt(24 * 60),
    COOKIE_SECURE: z.stringbool().default(true),

    LOGIN_ACCOUNT_FAILURE_THRESHOLD: positiveInt(5),
    LOGIN_IP_FAILURE_THRESHOLD: positiveInt(20),
    LOGIN_LOCKOUT_BASE_SECONDS: positiveInt(30),
    LOGIN_LOCKOUT_MAX_SECONDS: positiveInt(15 * 60),
    LOGIN_FAILURE_WINDOW_MINUTES: positiveInt(30),

    RATE_LIMIT_WINDOW_SECONDS: positiveInt(5 * 60),
    RATE_LIMIT_MAX_REQUESTS: positiveInt(600),
    LOGIN_RATE_LIMIT_WINDOW_SECONDS: positiveInt(15 * 60),
    LOGIN_RATE_LIMIT_MAX_REQUESTS: positiveInt(30),
    UPLOAD_RATE_LIMIT_MAX_REQUESTS: positiveInt(60),
    REPORT_RATE_LIMIT_MAX_REQUESTS: positiveInt(60),

    ARGON2_MEMORY_KIB: z.coerce.number().int().min(19_456).default(19_456),
    ARGON2_TIME_COST: z.coerce.number().int().min(2).default(2),
    ARGON2_PARALLELISM: z.coerce.number().int().min(1).default(1),

    ENABLED_MODULES: csv,

    STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
    STORAGE_LOCAL_ROOT: z.string().min(1).default('./storage'),
    STORAGE_MAX_UPLOAD_MB: positiveInt(10),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().optional(),
    S3_ENDPOINT: z.url().optional(),
    S3_FORCE_PATH_STYLE: z.stringbool().default(false),
    // Off for stores that do not implement SSE headers (e.g. Neon Object Storage).
    S3_SERVER_SIDE_ENCRYPTION: z.stringbool().default(true),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),

    API_DOCS_ENABLED: z.stringbool().default(false),
    SHUTDOWN_TIMEOUT_SECONDS: positiveInt(15),
    HOUSEKEEPING_INTERVAL_MINUTES: positiveInt(60),
  })
  .superRefine((env, ctx) => {
    const deployed = env.APP_ENV === 'staging' || env.APP_ENV === 'production';
    if (deployed && !env.COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_SECURE'],
        message: 'must be true in staging and production (HTTPS only)',
      });
    }
    if (deployed && env.NODE_ENV !== 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['NODE_ENV'],
        message: 'must be production when APP_ENV is staging or production',
      });
    }
    if (env.APP_ENV === 'production' && env.API_DOCS_ENABLED) {
      ctx.addIssue({
        code: 'custom',
        path: ['API_DOCS_ENABLED'],
        message: 'API documentation is only published outside production',
      });
    }
    if (env.SESSION_SECRET === env.CSRF_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['CSRF_SECRET'],
        message: 'must differ from SESSION_SECRET',
      });
    }
    if (env.SESSION_IDLE_TIMEOUT_MINUTES > env.SESSION_ABSOLUTE_TIMEOUT_MINUTES) {
      ctx.addIssue({
        code: 'custom',
        path: ['SESSION_IDLE_TIMEOUT_MINUTES'],
        message: 'must not exceed SESSION_ABSOLUTE_TIMEOUT_MINUTES',
      });
    }
    if (env.TRUST_PROXY.trim().toLowerCase() === 'true') {
      ctx.addIssue({
        code: 'custom',
        path: ['TRUST_PROXY'],
        message:
          '"true" trusts any client-supplied X-Forwarded-For; use a hop count or trusted subnets',
      });
    }
    if (env.STORAGE_PROVIDER === 's3' && (!env.S3_BUCKET || !env.S3_REGION)) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_BUCKET'],
        message: 'S3_BUCKET and S3_REGION are required when STORAGE_PROVIDER is s3',
      });
    }
    if (Boolean(env.S3_ACCESS_KEY_ID) !== Boolean(env.S3_SECRET_ACCESS_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_ACCESS_KEY_ID'],
        message: 'S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set together',
      });
    }
    for (const moduleId of env.ENABLED_MODULES) {
      if (!isModuleId(moduleId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['ENABLED_MODULES'],
          message: `unknown module "${moduleId}"`,
        });
      }
    }
  });

export type TrustProxySetting = boolean | number | string;

export interface Config {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly appEnv: 'development' | 'test' | 'staging' | 'production';
  readonly release: string;
  readonly logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  readonly http: {
    readonly host: string;
    readonly port: number;
    readonly trustProxy: TrustProxySetting;
    readonly webOrigins: readonly string[];
    readonly corsOrigins: readonly string[];
    readonly bodyLimitBytes: number;
  };
  readonly database: {
    readonly url: string;
    readonly poolMax: number;
    readonly poolTimeoutMs: number;
  };
  readonly session: {
    readonly secret: string;
    readonly idleTimeoutMs: number;
    readonly absoluteTimeoutMs: number;
    readonly cookieName: string;
    readonly cookieSecure: boolean;
  };
  readonly csrf: { readonly secret: string };
  readonly loginThrottle: {
    readonly accountFailureThreshold: number;
    readonly ipFailureThreshold: number;
    readonly lockoutBaseMs: number;
    readonly lockoutMaxMs: number;
    readonly failureWindowMs: number;
  };
  readonly rateLimit: {
    readonly windowMs: number;
    readonly maxRequests: number;
    readonly loginWindowMs: number;
    readonly loginMaxRequests: number;
    /** Document uploads per IP within `windowMs` (spec section 10: tighter for uploads). */
    readonly uploadMaxRequests: number;
    /** Report prints and exports per IP within `windowMs` (spec section 10: expensive report routes). */
    readonly reportMaxRequests: number;
  };
  readonly passwordHashing: {
    readonly memoryCostKib: number;
    readonly timeCost: number;
    readonly parallelism: number;
  };
  readonly modules: { readonly enabled: readonly ModuleId[] };
  readonly storage:
    | { readonly provider: 'local'; readonly root: string; readonly maxUploadBytes: number }
    | {
        readonly provider: 's3';
        readonly bucket: string;
        readonly region: string;
        readonly endpoint: string | undefined;
        readonly forcePathStyle: boolean;
        /** Send `x-amz-server-side-encryption: AES256` with every upload. */
        readonly serverSideEncryption: boolean;
        readonly credentials:
          { readonly accessKeyId: string; readonly secretAccessKey: string } | undefined;
        readonly maxUploadBytes: number;
      };
  readonly apiDocsEnabled: boolean;
  readonly shutdownTimeoutMs: number;
  readonly housekeepingIntervalMs: number;
}

export class ConfigError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

export function parseTrustProxy(raw: string): TrustProxySetting {
  const value = raw.trim();
  if (value.toLowerCase() === 'false' || value === '') return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

const MINUTE = 60_000;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map(
        (issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`,
      ),
    );
  }
  const env = parsed.data;

  const enabledModules = Array.from(
    new Set<ModuleId>([...ALWAYS_ENABLED_MODULES, ...env.ENABLED_MODULES.filter(isModuleId)]),
  );
  const maxUploadBytes = env.STORAGE_MAX_UPLOAD_MB * 1024 * 1024;

  const config: Config = {
    nodeEnv: env.NODE_ENV,
    appEnv: env.APP_ENV,
    release: env.APP_RELEASE,
    logLevel: env.LOG_LEVEL,
    http: {
      host: env.HOST,
      port: env.PORT,
      trustProxy: parseTrustProxy(env.TRUST_PROXY),
      webOrigins: env.WEB_ORIGINS,
      corsOrigins: env.CORS_ORIGINS,
      bodyLimitBytes: env.REQUEST_BODY_LIMIT_KB * 1024,
    },
    database: {
      url: env.DATABASE_URL,
      poolMax: env.DATABASE_POOL_MAX,
      poolTimeoutMs: env.DATABASE_POOL_TIMEOUT_SECONDS * 1000,
    },
    session: {
      secret: env.SESSION_SECRET,
      idleTimeoutMs: env.SESSION_IDLE_TIMEOUT_MINUTES * MINUTE,
      absoluteTimeoutMs: env.SESSION_ABSOLUTE_TIMEOUT_MINUTES * MINUTE,
      cookieName: env.COOKIE_SECURE ? SESSION_COOKIE_NAMES.secure : SESSION_COOKIE_NAMES.insecure,
      cookieSecure: env.COOKIE_SECURE,
    },
    csrf: { secret: env.CSRF_SECRET },
    loginThrottle: {
      accountFailureThreshold: env.LOGIN_ACCOUNT_FAILURE_THRESHOLD,
      ipFailureThreshold: env.LOGIN_IP_FAILURE_THRESHOLD,
      lockoutBaseMs: env.LOGIN_LOCKOUT_BASE_SECONDS * 1000,
      lockoutMaxMs: env.LOGIN_LOCKOUT_MAX_SECONDS * 1000,
      failureWindowMs: env.LOGIN_FAILURE_WINDOW_MINUTES * MINUTE,
    },
    rateLimit: {
      windowMs: env.RATE_LIMIT_WINDOW_SECONDS * 1000,
      maxRequests: env.RATE_LIMIT_MAX_REQUESTS,
      loginWindowMs: env.LOGIN_RATE_LIMIT_WINDOW_SECONDS * 1000,
      loginMaxRequests: env.LOGIN_RATE_LIMIT_MAX_REQUESTS,
      uploadMaxRequests: env.UPLOAD_RATE_LIMIT_MAX_REQUESTS,
      reportMaxRequests: env.REPORT_RATE_LIMIT_MAX_REQUESTS,
    },
    passwordHashing: {
      memoryCostKib: env.ARGON2_MEMORY_KIB,
      timeCost: env.ARGON2_TIME_COST,
      parallelism: env.ARGON2_PARALLELISM,
    },
    modules: { enabled: enabledModules },
    storage:
      env.STORAGE_PROVIDER === 'local'
        ? {
            provider: 'local',
            root: path.resolve(env.STORAGE_LOCAL_ROOT),
            maxUploadBytes,
          }
        : {
            provider: 's3',
            bucket: env.S3_BUCKET ?? '',
            region: env.S3_REGION ?? '',
            endpoint: env.S3_ENDPOINT,
            forcePathStyle: env.S3_FORCE_PATH_STYLE,
            serverSideEncryption: env.S3_SERVER_SIDE_ENCRYPTION,
            credentials:
              env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
                ? {
                    accessKeyId: env.S3_ACCESS_KEY_ID,
                    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
                  }
                : undefined,
            maxUploadBytes,
          },
    apiDocsEnabled: env.API_DOCS_ENABLED,
    shutdownTimeoutMs: env.SHUTDOWN_TIMEOUT_SECONDS * 1000,
    housekeepingIntervalMs: env.HOUSEKEEPING_INTERVAL_MINUTES * MINUTE,
  };

  return deepFreeze(config);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}
