import type { Server } from 'node:http';

import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config/env.js';
import { loadEnvFileIfPresent } from './config/load-env-file.js';
import { createContainer, SESSION_RETENTION_MS } from './container.js';
import { createLogger, type Logger } from './lib/logger.js';
import { startHousekeeping } from './platform/housekeeping.js';

/**
 * Process entry point: validated configuration, HTTP server, housekeeping and
 * graceful shutdown (spec section 9.4). On SIGTERM/SIGINT the instance turns
 * not-ready, stops accepting connections, lets in-flight requests finish
 * within SHUTDOWN_TIMEOUT_SECONDS, then closes the database pool.
 */
function main(): void {
  loadEnvFileIfPresent();
  const config = loadConfig();
  const logger = createLogger(config);
  registerFatalHandlers(logger);

  const container = createContainer(config, logger);
  const app = createApp(container);

  // Express 5 passes listen errors (for example, port already in use) to this callback.
  const server: Server = app.listen(config.http.port, config.http.host, (error?: Error) => {
    if (error) {
      logger.fatal({ err: error }, 'HTTP server failed to start');
      process.exit(1);
    }
    logger.info(
      { port: config.http.port, modules: config.modules.enabled, storage: container.storage.kind },
      'API listening',
    );
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 120_000;
  server.on('error', (error) => {
    logger.fatal({ err: error }, 'HTTP server failed');
    process.exit(1);
  });

  const housekeeping = startHousekeeping(
    [
      {
        name: 'purge-ended-sessions',
        run: () => container.sessions.purgeEnded(SESSION_RETENTION_MS),
      },
      { name: 'purge-stale-login-throttles', run: () => container.throttle.purgeStale() },
      { name: 'purge-expired-idempotency-keys', run: () => container.idempotency.purgeExpired() },
    ],
    config.housekeepingIntervalMs,
    logger,
  );

  // Report exports (Phase 8) are generated in this process while the module is on.
  if (config.modules.enabled.includes('reports')) container.reportWorker.start();

  let shuttingDown = false;
  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutdown started');
    container.health.markShuttingDown();
    housekeeping.stop();

    const forceExit = setTimeout(() => {
      logger.error('Shutdown timed out; exiting with in-flight requests');
      process.exit(1);
    }, config.shutdownTimeoutMs);
    forceExit.unref();

    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
      server.closeIdleConnections();
    });
    await container.dispose();
    clearTimeout(forceExit);
    logger.info('Shutdown complete');
    process.exit(0);
  };

  process.on('SIGTERM', (signal) => void shutdown(signal));
  process.on('SIGINT', (signal) => void shutdown(signal));
}

function registerFatalHandlers(logger: Logger): void {
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'Unhandled promise rejection');
    process.exit(1);
  });
  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'Uncaught exception');
    process.exit(1);
  });
}

try {
  main();
} catch (error: unknown) {
  // The logger may not exist yet (for example when configuration is invalid).
  const message = error instanceof ConfigError ? error.message : String(error);
  process.stderr.write(`Failed to start the API: ${message}\n`);
  process.exit(1);
}
