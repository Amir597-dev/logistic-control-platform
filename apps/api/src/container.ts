import { fileURLToPath } from 'node:url';

import type { Config } from './config/env.js';
import { type Clock, systemClock } from './lib/clock.js';
import type { Logger } from './lib/logger.js';
import { createPrismaClient, type PrismaClient } from './lib/prisma.js';
import { AuditService } from './modules/audit/index.js';
import { HealthService } from './modules/health/index.js';
import {
  AuthService,
  LoginThrottleService,
  PasswordHasher,
  SessionService,
} from './modules/identity/index.js';
import { createStorageProvider, type StorageProvider } from './platform/storage/index.js';

/** Ended sessions are kept this long for investigation before housekeeping deletes them. */
export const SESSION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface Container {
  readonly config: Config;
  readonly logger: Logger;
  readonly clock: Clock;
  readonly prisma: PrismaClient;
  readonly storage: StorageProvider;
  readonly audit: AuditService;
  readonly hasher: PasswordHasher;
  readonly sessions: SessionService;
  readonly throttle: LoginThrottleService;
  readonly auth: AuthService;
  readonly health: HealthService;
  dispose(): Promise<void>;
}

export interface ContainerOverrides {
  readonly clock?: Clock;
  readonly prisma?: PrismaClient;
  readonly storage?: StorageProvider;
}

/**
 * Composition root (spec section 9.3): every service receives its
 * dependencies explicitly, so tests can replace the clock, database client or
 * storage provider.
 */
export function createContainer(
  config: Config,
  logger: Logger,
  overrides: ContainerOverrides = {},
): Container {
  const clock = overrides.clock ?? systemClock;
  const prisma = overrides.prisma ?? createPrismaClient(config.database);
  const storage = overrides.storage ?? createStorageProvider(config.storage);

  const audit = new AuditService(prisma);
  const hasher = new PasswordHasher(config.passwordHashing);
  const sessions = new SessionService(prisma, config.session, config.modules.enabled, clock);
  const throttle = new LoginThrottleService(prisma, config.loginThrottle, clock);
  const auth = new AuthService({ prisma, hasher, sessions, throttle, audit, clock });
  const health = new HealthService({
    prisma,
    storage,
    logger,
    release: config.release,
    migrationsDirectory: fileURLToPath(new URL('../prisma/migrations/', import.meta.url)),
  });

  return {
    config,
    logger,
    clock,
    prisma,
    storage,
    audit,
    hasher,
    sessions,
    throttle,
    auth,
    health,
    dispose: async () => {
      storage.close?.();
      await prisma.$disconnect();
    },
  };
}
