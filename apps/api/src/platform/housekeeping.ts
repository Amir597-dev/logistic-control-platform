import type { Logger } from '../lib/logger.js';

export interface HousekeepingTask {
  readonly name: string;
  /** Returns the number of records affected, for the log. */
  run(): Promise<number>;
}

/**
 * Periodic clean-up of expired technical records (ended sessions, stale login
 * counters). Tasks are idempotent, so running them on several API instances
 * at once is harmless. Failures are logged and retried at the next interval.
 */
export function startHousekeeping(
  tasks: readonly HousekeepingTask[],
  intervalMs: number,
  logger: Logger,
): { stop(): void } {
  let running = false;

  const runAll = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      for (const task of tasks) {
        try {
          const affected = await task.run();
          if (affected > 0)
            logger.info({ task: task.name, affected }, 'Housekeeping task completed');
        } catch (error) {
          logger.error({ err: error, task: task.name }, 'Housekeeping task failed');
        }
      }
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void runAll();
  }, intervalMs);
  timer.unref();

  return {
    stop: () => {
      clearInterval(timer);
    },
  };
}
