import { createHash } from 'node:crypto';

import {
  type ModuleId,
  REPORT_PERMISSIONS,
  REPORT_TYPE_LABELS,
  type ReportType,
} from '@lcs/contracts';

import type { Clock } from '../../lib/clock.js';
import { AppError } from '../../lib/errors.js';
import type { Logger } from '../../lib/logger.js';
import { Prisma, type PrismaClient } from '../../lib/prisma.js';
import { generateObjectKey, type StorageProvider } from '../../platform/storage/index.js';
import type { AuditService } from '../audit/index.js';
import { effectivePermissions } from '../identity/index.js';
import { buildReport, companyForReports, TooManyRowsError } from './report-documents.js';
import { storedRequest } from './report-exports.service.js';
import { renderReportPdf } from './report-pdf.js';

/** Timing of the report worker (spec section 9.4: bounded retries with backoff). */
export const REPORT_WORKER_SETTINGS = {
  /** How often an idle worker looks for queued jobs. */
  pollMs: 2_000,
  /** A running job not renewed for this long is picked up again (its instance stopped). */
  leaseMs: 120_000,
  /** Attempts before a job fails; the first retries wait 30 s, then 60 s. */
  maxAttempts: 3,
  backoffMs: 30_000,
  /** Upper bound for reading one report's data. */
  queryTimeoutMs: 120_000,
} as const;

/** A failure that another attempt cannot fix (no automatic retry). */
export class PermanentExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentExportError';
  }
}

/** The job was taken over by another worker after its lease ran out. */
class LeaseLostError extends Error {}

interface ReportWorkerDeps {
  readonly prisma: PrismaClient;
  readonly storage: StorageProvider;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly enabledModules: readonly ModuleId[];
}

const GENERIC_FAILURE = 'The report could not be generated. Retry the export.';

/** "Customer_transactions_RPT-000183.pdf". */
export function exportFileName(reportType: ReportType, number: string): string {
  return `${REPORT_TYPE_LABELS[reportType].replace(/[^A-Za-z0-9]+/g, '_')}_${number}.pdf`;
}

/**
 * Generates queued report exports inside the API process (spec 9.4: a
 * PostgreSQL-backed job). A job is claimed with FOR UPDATE SKIP LOCKED and a
 * lease, so several API instances never work on the same job and a job whose
 * instance stopped is resumed once its lease expires. Each attempt checks
 * that the requester may still open the report (REP 04), reads the data in
 * one REPEATABLE READ snapshot, renders the PDF with the controlled template,
 * stores it privately and marks the job Ready. Failed attempts are retried
 * with backoff; after the last one the job is Failed and can be retried by
 * hand.
 */
export class ReportWorker {
  private timer: NodeJS.Timeout | undefined;
  private current: Promise<void> | undefined;
  private wakeRequested = false;
  private stopped = false;

  constructor(private readonly deps: ReportWorkerDeps) {}

  start(): void {
    this.stopped = false;
    this.timer = setInterval(() => {
      this.kick();
    }, REPORT_WORKER_SETTINGS.pollMs);
    this.timer.unref();
    this.kick();
  }

  /** Stops polling and waits for the job in progress. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.current;
  }

  /** A job was queued: look now instead of at the next poll (only while started). */
  wake(): void {
    if (this.timer === undefined || this.stopped) return;
    this.kick();
  }

  private kick(): void {
    if (this.current) {
      this.wakeRequested = true;
      return;
    }
    this.current = this.drain()
      .then(() => undefined)
      .catch((error: unknown) => {
        this.deps.logger.error({ err: error }, 'Report worker failed');
      })
      .finally(() => {
        this.current = undefined;
        if (this.wakeRequested && !this.stopped) {
          this.wakeRequested = false;
          this.kick();
        }
      });
  }

  /** Runs jobs until none is due; returns how many were attempted. */
  async drain(): Promise<number> {
    let attempted = 0;
    while (!this.stopped) {
      if (!(await this.runOnce())) break;
      attempted += 1;
    }
    return attempted;
  }

  /** Claims and runs one due job; false when there is none. */
  async runOnce(): Promise<boolean> {
    const { prisma, clock } = this.deps;
    const now = clock.now();
    const lease = new Date(now.getTime() + REPORT_WORKER_SETTINGS.leaseMs);
    const claimed = await prisma.$queryRaw<{ id: string }[]>`
      UPDATE "report_exports" SET
        "status" = 'RUNNING', "attempts" = "attempts" + 1, "progress" = 5,
        "started_at" = ${now}, "query_completed_at" = NULL,
        "processed_rows" = NULL, "total_rows" = NULL,
        "lease_expires_at" = ${lease}, "updated_at" = ${now}
      WHERE "id" = (
        SELECT "id" FROM "report_exports"
        WHERE ("status" = 'QUEUED' AND "next_attempt_at" <= ${now})
           OR ("status" = 'RUNNING' AND "lease_expires_at" < ${now})
        ORDER BY "requested_at", "number"
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING "id"::text AS "id"`;
    const job = claimed[0];
    if (!job) return false;
    await this.process(job.id, lease);
    return true;
  }

  private async process(id: string, claimedLease: Date): Promise<void> {
    const { prisma, storage, clock, audit } = this.deps;
    let lease = claimedLease;
    const job = await prisma.reportExport.findUniqueOrThrow({
      where: { id },
      include: {
        requestedBy: {
          select: {
            id: true,
            username: true,
            status: true,
            department: {
              select: { archivedAt: true, permissions: { select: { permissionCode: true } } },
            },
          },
        },
      },
    });
    const actor = { id: job.requestedBy.id, username: job.requestedBy.username };
    let storedKey: string | undefined;
    try {
      const request = storedRequest(job);
      const permissions = effectivePermissions(
        job.requestedBy.department.permissions.map((grant) => grant.permissionCode),
        this.deps.enabledModules,
      );
      if (
        job.requestedBy.status !== 'ACTIVE' ||
        job.requestedBy.department.archivedAt !== null ||
        !permissions.has(REPORT_PERMISSIONS[job.reportType])
      ) {
        throw new PermanentExportError(
          'The requester can no longer open this report, so it was not generated.',
        );
      }

      // One consistent snapshot of the data (the totals and rows agree).
      const snapshotAt = clock.now();
      const { built, company } = await prisma
        .$transaction(
          async (tx) => ({
            built: await buildReport(tx, request),
            company: await companyForReports(tx),
          }),
          {
            isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
            timeout: REPORT_WORKER_SETTINGS.queryTimeoutMs,
            maxWait: 10_000,
          },
        )
        .catch((error: unknown) => {
          if (error instanceof TooManyRowsError) throw new PermanentExportError(error.message);
          if (error instanceof AppError) {
            // For example a record named in the filters no longer exists.
            const detail = Object.values(error.fields ?? {})[0] ?? error.message;
            throw new PermanentExportError(`${detail}.`.replace(/\.\.$/, '.'));
          }
          throw error;
        });

      lease = await this.advance(id, lease, {
        progress: 50,
        totalRows: built.rows,
        processedRows: 0,
        queryCompletedAt: clock.now(),
      });

      const pdf = await renderReportPdf(
        {
          title: built.heading,
          subtitle: built.subtitle,
          company,
          reference: job.number,
          generatedAt: clock.now(),
          snapshotAt,
          filters: built.filters,
          blocks: built.blocks,
          landscape: built.landscape,
        },
        async (drawn) => {
          const share = built.rows === 0 ? 1 : Math.min(drawn / built.rows, 1);
          lease = await this.advance(id, lease, {
            processedRows: drawn,
            progress: 50 + Math.floor(40 * share),
          });
        },
      );
      lease = await this.advance(id, lease, { processedRows: built.rows, progress: 90 });

      storedKey = generateObjectKey('report-exports', clock.now());
      await storage.put(storedKey, pdf, { contentType: 'application/pdf' });
      const done = await prisma.$transaction(async (tx) => {
        const updated = await tx.reportExport.updateMany({
          where: { id, status: 'RUNNING', leaseExpiresAt: lease },
          data: {
            status: 'READY',
            progress: 100,
            leaseExpiresAt: null,
            failureMessage: null,
            completedAt: clock.now(),
            dataSnapshotAt: snapshotAt,
            storageKey: storedKey,
            fileName: exportFileName(job.reportType, job.number),
            sizeBytes: pdf.length,
            sha256: createHash('sha256').update(pdf).digest('hex'),
          },
        });
        if (updated.count !== 1) return false;
        await audit.record(
          {
            action: 'report.export.completed',
            entityType: 'report-export',
            entityId: id,
            actor,
            metadata: { number: job.number, rows: built.rows, sizeBytes: pdf.length },
          },
          tx,
        );
        return true;
      });
      if (!done) throw new LeaseLostError();
    } catch (error) {
      if (storedKey) {
        await storage.delete(storedKey).catch((cleanup: unknown) => {
          this.deps.logger.warn({ err: cleanup, key: storedKey }, 'Could not remove a report file');
        });
      }
      await this.fail(job, lease, actor, error);
    }
  }

  /** Records progress and renews the lease; fails when the job is no longer ours. */
  private async advance(
    id: string,
    lease: Date,
    data: Prisma.ReportExportUpdateManyMutationInput,
  ): Promise<Date> {
    const renewed = new Date(this.deps.clock.now().getTime() + REPORT_WORKER_SETTINGS.leaseMs);
    const updated = await this.deps.prisma.reportExport.updateMany({
      where: { id, status: 'RUNNING', leaseExpiresAt: lease },
      data: { ...data, leaseExpiresAt: renewed },
    });
    if (updated.count !== 1) throw new LeaseLostError();
    return renewed;
  }

  private async fail(
    job: { readonly id: string; readonly number: string; readonly attempts: number },
    lease: Date,
    actor: { readonly id: string; readonly username: string },
    error: unknown,
  ): Promise<void> {
    const { prisma, clock, audit, logger } = this.deps;
    if (error instanceof LeaseLostError) {
      logger.warn({ exportId: job.id }, 'Report export taken over by another worker');
      return;
    }
    const permanent = error instanceof PermanentExportError;
    const attempts = job.attempts;
    if (!permanent)
      logger.error({ err: error, exportId: job.id, attempts }, 'Report export attempt failed');

    const now = clock.now();
    if (!permanent && attempts < REPORT_WORKER_SETTINGS.maxAttempts) {
      await prisma.reportExport.updateMany({
        where: { id: job.id, status: 'RUNNING', leaseExpiresAt: lease },
        data: {
          status: 'QUEUED',
          leaseExpiresAt: null,
          nextAttemptAt: new Date(
            now.getTime() + REPORT_WORKER_SETTINGS.backoffMs * 2 ** (attempts - 1),
          ),
          failureMessage: `Attempt ${String(attempts)} of ${String(REPORT_WORKER_SETTINGS.maxAttempts)} failed; it is retried automatically.`,
        },
      });
      return;
    }
    const message = permanent ? error.message.slice(0, 500) : GENERIC_FAILURE;
    await prisma.$transaction(async (tx) => {
      const updated = await tx.reportExport.updateMany({
        where: { id: job.id, status: 'RUNNING', leaseExpiresAt: lease },
        data: { status: 'FAILED', leaseExpiresAt: null, failedAt: now, failureMessage: message },
      });
      if (updated.count !== 1) return;
      await audit.record(
        {
          action: 'report.export.failed',
          entityType: 'report-export',
          entityId: job.id,
          actor,
          metadata: { number: job.number, attempts, reason: message },
        },
        tx,
      );
    });
  }
}
