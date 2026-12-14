import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';

import {
  type CreateReportExportCommand,
  CreateReportExportRequestSchema,
  type Page,
  permittedReportTypes,
  REPORT_PERMISSIONS,
  REPORT_TEMPLATE_VERSION,
  type ReportExport,
  type ReportExportListQuery,
  type ReportExportOverview,
  type ReportType,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { businessDayStart } from '../../lib/dates.js';
import { errors } from '../../lib/errors.js';
import { containsText, isUniqueViolation } from '../../lib/persistence.js';
import type { Prisma } from '../../lib/prisma.js';
import { type DbClient, type PrismaClient } from '../../lib/prisma.js';
import type { StorageProvider } from '../../platform/storage/index.js';
import type { AuditService } from '../audit/index.js';
import { describeRequest } from './report-documents.js';

interface ReportExportServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly storage: StorageProvider;
  /** Wakes the in-process worker when a job is queued (no wait for its next poll). */
  readonly onQueued?: () => void;
}

const EXPORT_INCLUDE = {
  requestedBy: { select: { id: true, displayName: true } },
} as const satisfies Prisma.ReportExportInclude;

type ExportRow = Prisma.ReportExportGetPayload<{ include: typeof EXPORT_INCLUDE }>;

export interface ExportContent {
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly stream: Readable;
}

/**
 * Canonical JSON: object keys sorted at every level, so the same filters in
 * another order give the same fingerprint.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function exportFingerprint(request: CreateReportExportCommand): string {
  return createHash('sha256')
    .update(`${request.reportType}\n${canonicalJson(request.parameters)}`)
    .digest('hex');
}

/** The stored parameters as the export API accepted them (validated again when read). */
export function storedRequest(row: {
  readonly reportType: ReportType;
  readonly parameters: Prisma.JsonValue;
}): CreateReportExportCommand {
  return CreateReportExportRequestSchema.parse({
    reportType: row.reportType,
    parameters: row.parameters,
  });
}

/** Stage shown on the Generated reports timeline. */
function stageOf(row: ExportRow): ReportExport['stage'] {
  switch (row.status) {
    case 'QUEUED':
      return 'QUEUED';
    case 'READY':
      return 'READY';
    case 'FAILED':
      return 'FAILED';
    case 'RUNNING':
      return row.queryCompletedAt ? 'RENDERING' : 'QUERYING';
  }
}

export function toExport(row: ExportRow, reused?: boolean): ReportExport {
  return {
    id: row.id,
    number: row.number,
    reportType: row.reportType,
    title: row.title,
    filterSummary: row.filterSummary,
    parameters: (row.parameters ?? {}) as Record<string, unknown>,
    status: row.status,
    stage: stageOf(row),
    progress: row.progress,
    processedRows: row.processedRows,
    totalRows: row.totalRows,
    attempts: row.attempts,
    failureMessage: row.failureMessage,
    requestedBy: row.requestedBy,
    requestedAt: row.requestedAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    queryCompletedAt: row.queryCompletedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    failedAt: row.failedAt?.toISOString() ?? null,
    dataSnapshotAt: row.dataSnapshotAt?.toISOString() ?? null,
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    templateVersion: row.templateVersion,
    ...(reused === undefined ? {} : { reused }),
  };
}

function assertMayUse(context: CommandContext, reportType: ReportType): void {
  if (!context.permissions.has(REPORT_PERMISSIONS[reportType])) throw errors.forbidden();
}

/**
 * Generated reports (spec REP 04, REP 05, section 9.4; ADR 0010): a PDF
 * export is a job, numbered RPT-000001, rendered by the report worker from
 * one consistent data snapshot and kept in private storage. Repeating an
 * identical request while it is queued or running returns that job. Access
 * is checked when the export is requested, when it is generated and on every
 * download; users see the exports of the reports they may open.
 */
export class ReportExportService {
  constructor(private readonly deps: ReportExportServiceDeps) {}

  async create(request: CreateReportExportCommand, context: CommandContext): Promise<ReportExport> {
    const { prisma, audit } = this.deps;
    assertMayUse(context, request.reportType);
    // Also refuses filters naming records that do not exist (422).
    const description = await describeRequest(prisma, request);
    const fingerprint = exportFingerprint(request);
    const userId = context.actor.id;

    const inProgress = await this.findInProgress(prisma, userId, fingerprint);
    if (inProgress) return toExport(inProgress, true);

    let created: ExportRow;
    try {
      created = await prisma.$transaction(async (tx) => {
        const row = await tx.reportExport.create({
          data: {
            reportType: request.reportType,
            parameters: request.parameters,
            fingerprint,
            title: description.title.slice(0, 300),
            filterSummary: description.filterSummary.slice(0, 1000),
            requestedByUserId: userId,
            requestedAt: this.deps.clock.now(),
            nextAttemptAt: this.deps.clock.now(),
            templateVersion: REPORT_TEMPLATE_VERSION,
          },
          include: EXPORT_INCLUDE,
        });
        await audit.record(
          {
            action: 'report.export.requested',
            entityType: 'report-export',
            entityId: row.id,
            actor: context.actor,
            request: context.request,
            metadata: {
              number: row.number,
              reportType: row.reportType,
              filters: description.filterSummary,
            },
          },
          tx,
        );
        return row;
      });
    } catch (error) {
      // A concurrent identical request won the race for the in-progress index.
      if (isUniqueViolation(error)) {
        const winner = await this.findInProgress(prisma, userId, fingerprint);
        if (winner) return toExport(winner, true);
      }
      throw error;
    }
    this.deps.onQueued?.();
    return toExport(created, false);
  }

  private findInProgress(db: DbClient, userId: string, fingerprint: string) {
    return db.reportExport.findFirst({
      where: { requestedByUserId: userId, fingerprint, status: { in: ['QUEUED', 'RUNNING'] } },
      include: EXPORT_INCLUDE,
    });
  }

  private visibleWhere(
    context: CommandContext,
    query: Pick<ReportExportListQuery, 'reportType' | 'createdBy'>,
  ): Prisma.ReportExportWhereInput {
    const permitted = permittedReportTypes(context.permissions);
    const types =
      query.reportType.length > 0
        ? query.reportType.filter((type) => permitted.includes(type))
        : permitted;
    return {
      reportType: { in: types },
      ...(query.createdBy === 'me' ? { requestedByUserId: context.actor.id } : {}),
    };
  }

  async list(query: ReportExportListQuery, context: CommandContext): Promise<Page<ReportExport>> {
    const { prisma } = this.deps;
    const where: Prisma.ReportExportWhereInput = {
      ...this.visibleWhere(context, query),
      ...(query.status.length > 0 ? { status: { in: query.status } } : {}),
      ...requestedIn(query),
      ...(query.search
        ? {
            OR: [
              { number: containsText(query.search) },
              { title: containsText(query.search) },
              { filterSummary: containsText(query.search) },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.reportExport.findMany({
        where,
        include: EXPORT_INCLUDE,
        orderBy: [{ requestedAt: 'desc' }, { number: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.reportExport.count({ where }),
    ]);
    return {
      items: rows.map((row) => toExport(row)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  /** The status cards of Generated reports, for the same visibility as the list. */
  async overview(
    query: ReportExportListQuery,
    context: CommandContext,
  ): Promise<ReportExportOverview> {
    const { prisma } = this.deps;
    const where = this.visibleWhere(context, query);
    const [byStatus, inPeriod] = await Promise.all([
      prisma.reportExport.groupBy({ by: ['status'], where, _count: true }),
      prisma.reportExport.count({ where: { ...where, ...requestedIn(query) } }),
    ]);
    const count = (status: ReportExport['status']) =>
      byStatus.find((row) => row.status === status)?._count ?? 0;
    return {
      ready: count('READY'),
      generating: count('QUEUED') + count('RUNNING'),
      failed: count('FAILED'),
      inPeriod,
    };
  }

  /** The latest exports the user may see (Reports overview). */
  async recent(context: CommandContext, take: number): Promise<ReportExport[]> {
    const rows = await this.deps.prisma.reportExport.findMany({
      where: this.visibleWhere(context, { reportType: [], createdBy: 'all' }),
      include: EXPORT_INCLUDE,
      orderBy: [{ requestedAt: 'desc' }, { number: 'desc' }],
      take,
    });
    return rows.map((row) => toExport(row));
  }

  async get(id: string, context: CommandContext): Promise<ReportExport> {
    const row = await this.deps.prisma.reportExport.findUnique({
      where: { id },
      include: EXPORT_INCLUDE,
    });
    // An export of a report the user may not open does not exist for them.
    if (!row || !context.permissions.has(REPORT_PERMISSIONS[row.reportType])) {
      throw errors.notFound();
    }
    return toExport(row);
  }

  /**
   * Queues a failed export again with the same filters (template "Failed job
   * retry"). Only its requester may retry it; others request a new export.
   */
  async retry(id: string, context: CommandContext): Promise<ReportExport> {
    const { prisma, audit, clock } = this.deps;
    const current = await this.get(id, context);
    if (current.requestedBy.id !== context.actor.id) {
      throw errors.conflict(
        'Only the user who requested this export can retry it. Request a new export instead',
      );
    }
    if (current.status !== 'FAILED') {
      throw errors.conflict('Only a failed export can be retried');
    }
    let row: ExportRow;
    try {
      row = await prisma.$transaction(async (tx) => {
        const updated = await tx.reportExport.updateMany({
          where: { id, status: 'FAILED' },
          data: {
            status: 'QUEUED',
            progress: 0,
            processedRows: null,
            totalRows: null,
            failureMessage: null,
            failedAt: null,
            startedAt: null,
            queryCompletedAt: null,
            nextAttemptAt: clock.now(),
          },
        });
        if (updated.count !== 1) throw errors.conflict('Only a failed export can be retried');
        await audit.record(
          {
            action: 'report.export.retried',
            entityType: 'report-export',
            entityId: id,
            actor: context.actor,
            request: context.request,
            metadata: { number: current.number, attempts: current.attempts },
          },
          tx,
        );
        return tx.reportExport.findUniqueOrThrow({ where: { id }, include: EXPORT_INCLUDE });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const other = await this.findInProgress(
          prisma,
          context.actor.id,
          exportFingerprint(
            storedRequest({
              reportType: current.reportType,
              parameters: current.parameters as Prisma.JsonObject,
            }),
          ),
        );
        throw errors.conflict(
          `The same export is already in progress${other ? ` (${other.number})` : ''}`,
        );
      }
      throw error;
    }
    this.deps.onQueued?.();
    return toExport(row);
  }

  /** The PDF of a ready export; the permission is checked again at download (REP 04). */
  async openContent(id: string, context: CommandContext): Promise<ExportContent> {
    const { prisma, storage, audit } = this.deps;
    const row = await prisma.reportExport.findUnique({ where: { id } });
    if (!row || !context.permissions.has(REPORT_PERMISSIONS[row.reportType])) {
      throw errors.notFound();
    }
    if (row.status !== 'READY' || !row.storageKey || !row.fileName || !row.sizeBytes) {
      throw errors.conflict('The report is not ready yet');
    }
    const stream = await storage.get(row.storageKey);
    await audit.record({
      action: 'report.export.downloaded',
      entityType: 'report-export',
      entityId: id,
      actor: context.actor,
      request: context.request,
      metadata: { number: row.number },
    });
    return { fileName: row.fileName, sizeBytes: row.sizeBytes, stream };
  }
}

function requestedIn(range: {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}): Prisma.ReportExportWhereInput {
  if (!range.from && !range.to) return {};
  return {
    requestedAt: {
      ...(range.from ? { gte: businessDayStart(range.from) } : {}),
      ...(range.to ? { lt: businessDayStart(range.to) } : {}),
    },
  };
}
