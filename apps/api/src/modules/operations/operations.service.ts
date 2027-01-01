import type { Readable } from 'node:stream';

import {
  acceptsOperations,
  type CorrectOperationCommand,
  type CreateOperationCommand,
  DOCUMENT_CATEGORY_LABELS,
  DOCUMENT_UPLOAD_FIELDS,
  type DocumentCategory,
  formatFileNumber,
  type OperationDetail,
  type OperationListQuery,
  type OperationSummary,
  type Page,
  REQUIRED_DOCUMENT_CATEGORY,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { UploadedFile } from '../../http/multipart.js';
import type { Clock } from '../../lib/clock.js';
import { dateOnlyToDb } from '../../lib/dates.js';
import { errors } from '../../lib/errors.js';
import {
  assertVersion,
  containsText,
  isUniqueViolation,
  lockRow,
  moneyToString,
  rateToString,
  updateVersioned,
} from '../../lib/persistence.js';
import { type DbClient, Prisma, type PrismaClient } from '../../lib/prisma.js';
import {
  type IdempotencyScope,
  type IdempotencyStore,
  requestFingerprint,
} from '../../platform/idempotency.js';
import type { AuditService } from '../audit/index.js';
import {
  assertNotInFuture,
  type CustomerInitials,
  type ExchangeRateService,
  pageWindow,
} from '../master-data/index.js';
import { containerSearch, type OrderProgress } from '../orders/index.js';
import { djfToUsd, operationAmount } from './conversion.js';
import { type ValidatedDocument, validateDocuments } from './document-files.js';
import {
  type OperationDocumentStore,
  PDF_CONTENT_TYPE,
  type StoredDocument,
} from './document-store.js';
import { allocateFileSequence } from './file-numbers.js';
import type { OperationLedger } from './operation-ledger.js';
import { DETAIL_INCLUDE, SUMMARY_INCLUDE, toDetail, toSummary } from './operation-mapping.js';

interface OperationServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
  readonly documents: OperationDocumentStore;
  readonly idempotency: IdempotencyStore;
  readonly orders: OrderProgress;
  readonly customerInitials: CustomerInitials;
  readonly exchangeRates: ExchangeRateService;
  /** Posts the operation to its customer's and Paid-by employee's ledger (Phase 7). */
  readonly ledger: OperationLedger;
  /** Per-file upload limit (STORAGE_MAX_UPLOAD_MB). */
  readonly maxUploadBytes: number;
}

export interface CreateOperationResult {
  readonly operation: OperationDetail;
  /** True when an identical earlier request (same Idempotency-Key) created it. */
  readonly replayed: boolean;
}

export interface DocumentContent {
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly contentType: string;
  readonly stream: Readable;
}

const IDEMPOTENCY_SCOPE = 'operations.create';
const FUTURE_DATE = 'The operation date cannot be in the future';
const EARLIEST_DATE = '2000-01-01';
const INVOICE_FIELD = DOCUMENT_UPLOAD_FIELDS[REQUIRED_DOCUMENT_CATEGORY];
const REFERENCE_REQUIRED = 'Enter the supplier reference';
const FREE_TIME_REQUIRED = 'Enter the Free Time for a Delivery Order';
const FREE_TIME_NOT_APPLICABLE = 'Free Time applies to Delivery Order expenses only';

/**
 * Operations of an order (client "Management > Operation"; spec OPS 01-08;
 * ADR 0007). Creating an operation posts it: in one transaction the order is
 * locked, the customer's next File Number is allocated, the order status
 * moves as the rules say, and the operation, its first version, its
 * documents, the idempotency key and the audit entries are written. The PDF
 * files are stored before the transaction and removed again if it fails.
 */
export class OperationService {
  constructor(private readonly deps: OperationServiceDeps) {}

  async list(query: OperationListQuery): Promise<Page<OperationSummary>> {
    const { prisma } = this.deps;
    const where: Prisma.OperationWhereInput = {
      ...(query.orderId ? { orderId: query.orderId } : {}),
      ...(query.operationType ? { operationType: query.operationType } : {}),
      ...(query.expenseTypeId.length > 0 ? { expenseTypeId: { in: query.expenseTypeId } } : {}),
      ...(query.from || query.to
        ? {
            operationDate: {
              ...(query.from ? { gte: dateOnlyToDb(query.from) } : {}),
              ...(query.to ? { lt: dateOnlyToDb(query.to) } : {}),
            },
          }
        : {}),
      ...(query.search ? { OR: searchConditions(query.search) } : {}),
    };
    const orderBy: Prisma.OperationOrderByWithRelationInput[] =
      query.sort === 'createdAt'
        ? [{ createdAt: query.order }, { id: query.order }]
        : [{ [query.sort]: query.order }, { createdAt: 'desc' }, { id: 'desc' }];
    const [rows, total] = await Promise.all([
      prisma.operation.findMany({ where, orderBy, include: SUMMARY_INCLUDE, ...pageWindow(query) }),
      prisma.operation.count({ where }),
    ]);
    return { items: rows.map(toSummary), page: query.page, pageSize: query.pageSize, total };
  }

  async get(id: string): Promise<OperationDetail> {
    const row = await this.deps.prisma.operation.findUnique({
      where: { id },
      include: DETAIL_INCLUDE,
    });
    if (!row) throw errors.notFound();
    return toDetail(row);
  }

  /**
   * Creates and posts an operation with its document package (ADR 0007: no
   * drafts). The PDF Invoice Attachment is required.
   */
  async create(
    input: CreateOperationCommand,
    uploads: readonly UploadedFile[],
    context: CommandContext,
    idempotencyKey?: string,
  ): Promise<CreateOperationResult> {
    const { prisma, audit, documents: store, idempotency } = this.deps;
    this.assertOperationDate(input.operationDate);
    const amountDjf = operationAmount(input.quantity, input.unitCostDjf);
    const documents = this.validateUploads(uploads, { requireInvoice: true });

    const scope: IdempotencyScope | undefined = idempotencyKey
      ? { userId: context.actor.id, scope: IDEMPOTENCY_SCOPE, key: idempotencyKey }
      : undefined;
    const fingerprint = requestFingerprint({
      ...input,
      documents: documents.map(({ category, sha256 }) => ({ category, sha256 })),
    });
    if (scope) {
      const earlier = await idempotency.replay(scope, fingerprint);
      if (earlier !== undefined) return { operation: await this.get(earlier), replayed: true };
    }

    const stored = await store.put(documents);
    let id: string;
    try {
      id = await prisma.$transaction(async (tx) => {
        const order = await this.deps.orders.lockForOperation(tx, input.orderId);
        if (!order) throw errors.validation({ orderId: 'Select an existing order' });
        if (!acceptsOperations(order.status)) {
          const message = `Order ${order.orderNumber} is Completed and takes no new operations`;
          throw errors.conflict(message, { orderId: message });
        }
        const expenseType = await activeExpenseType(tx, input.expenseTypeId);
        assertFreeTime(expenseType.systemKey, input.freeTimeDays ?? null);
        await assertActiveEmployee(tx, input.paidByEmployeeId);
        const rate = await this.deps.exchangeRates.rateOn(tx, 'DJF', input.operationDate);
        if (!rate) {
          throw errors.validation({
            operationDate:
              'No Djiboutian Franc rate is in force on this date. Record one under Exchange rates',
          });
        }
        const amountUsd = djfToUsd(amountDjf, rate.unitsPerUsd);
        // The ledger posts no empty entry (ledger_transactions_amounts_chk).
        if (amountUsd.isZero()) {
          throw errors.validation({ unitCostDjf: 'The amount is worth less than USD 0.01' });
        }

        const initials = await this.deps.customerInitials.lockForFileNumber(
          tx,
          order.customerId,
          context,
        );
        const sequence = await allocateFileSequence(tx, order.customerId);
        const fileNumber = formatFileNumber(initials, sequence);
        const statusAfter = await this.deps.orders.applyOperationPosted(
          tx,
          order,
          { fileNumber, no9Approved: expenseType.systemKey === 'NO9_APPROVED' },
          context,
        );

        const versionedFields = {
          supplierReference: input.supplierReference,
          paidTo: input.paidTo ?? null,
          quantity: input.quantity,
          unitCostDjf: input.unitCostDjf,
          amountDjf,
          unitsPerUsd: rate.unitsPerUsd,
          amountUsd,
          freeTimeDays: input.freeTimeDays ?? null,
          remarks: input.remarks ?? null,
        };
        const operation = await tx.operation.create({
          data: {
            fileNumber,
            fileSequence: sequence,
            customerId: order.customerId,
            orderId: order.id,
            operationType: input.operationType,
            operationDate: dateOnlyToDb(input.operationDate),
            expenseTypeId: input.expenseTypeId,
            paidByEmployeeId: input.paidByEmployeeId,
            exchangeRateId: rate.id,
            ...versionedFields,
            orderStatusBefore: order.status,
            orderStatusAfter: statusAfter,
            createdByUserId: context.actor.id,
            updatedByUserId: context.actor.id,
            versions: {
              create: { version: 1, ...versionedFields, createdByUserId: context.actor.id },
            },
            documents: {
              create: stored.map((document) => documentColumns(document, 1, context.actor.id)),
            },
          },
        });
        await this.deps.ledger.postOperation(tx, operation.id, context);
        if (scope) await idempotency.record(tx, scope, fingerprint, operation.id);

        await audit.record(
          {
            action: 'operation.created',
            entityType: 'operation',
            entityId: operation.id,
            actor: context.actor,
            request: context.request,
            changes: {
              fileNumber: { from: null, to: fileNumber },
              operationType: { from: null, to: input.operationType },
              operationDate: { from: null, to: input.operationDate },
              expenseType: { from: null, to: expenseType.code },
              paidBy: { from: null, to: input.paidByEmployeeId },
              supplierReference: { from: null, to: operation.supplierReference },
              paidTo: { from: null, to: operation.paidTo },
              quantity: { from: null, to: operation.quantity.toFixed(4) },
              unitCostDjf: { from: null, to: moneyToString(operation.unitCostDjf) },
              amountDjf: { from: null, to: moneyToString(operation.amountDjf) },
              amountUsd: { from: null, to: moneyToString(operation.amountUsd) },
              freeTimeDays: { from: null, to: operation.freeTimeDays },
              remarks: { from: null, to: operation.remarks },
            },
            metadata: {
              fileNumber,
              orderNumber: order.orderNumber,
              unitsPerUsd: rateToString(operation.unitsPerUsd),
              rateEffectiveDate: rate.effectiveDate,
              orderStatusBefore: order.status,
              orderStatusAfter: statusAfter,
              documents: stored.map(documentAuditView),
            },
          },
          tx,
        );
        return operation.id;
      });
    } catch (error) {
      await store.discard(stored);
      if (scope && isUniqueViolation(error)) {
        // A concurrent request with the same key committed first.
        const earlier = await idempotency.replay(scope, fingerprint);
        if (earlier !== undefined) return { operation: await this.get(earlier), replayed: true };
      }
      throw error;
    }
    return { operation: await this.get(id), replayed: false };
  }

  /**
   * Uploads optional documents that are still missing after posting (ADR
   * 0007). A category that already has a document is replaced only through a
   * correction.
   */
  async addDocuments(
    id: string,
    uploads: readonly UploadedFile[],
    context: CommandContext,
  ): Promise<OperationDetail> {
    const { prisma, audit, documents: store } = this.deps;
    const documents = this.validateUploads(uploads, { requireInvoice: false });
    if (documents.length === 0) {
      throw errors.validation({ documents: 'Choose at least one PDF document to upload' });
    }
    const stored = await store.put(documents);
    try {
      await prisma.$transaction(async (tx) => {
        const operation = await lockOperation(tx, id);
        const present = await currentCategories(tx, id);
        const taken: Record<string, string> = {};
        for (const document of stored) {
          if (present.has(document.category)) {
            taken[DOCUMENT_UPLOAD_FIELDS[document.category]] =
              `${DOCUMENT_CATEGORY_LABELS[document.category]} is already uploaded. Replace it through a correction`;
          }
        }
        if (Object.keys(taken).length > 0) {
          throw errors.conflict('A document of this kind is already uploaded', taken);
        }
        await tx.operationDocument.createMany({
          data: stored.map((document) => ({
            operationId: id,
            ...documentColumns(document, operation.version, context.actor.id),
          })),
        });
        await audit.record(
          {
            action: 'operation.documents.added',
            entityType: 'operation',
            entityId: id,
            actor: context.actor,
            request: context.request,
            metadata: {
              fileNumber: operation.fileNumber,
              documents: stored.map(documentAuditView),
            },
          },
          tx,
        );
      });
    } catch (error) {
      await store.discard(stored);
      if (isUniqueViolation(error)) {
        throw errors.conflict(
          'A document of this kind was uploaded at the same time. Reload the operation',
        );
      }
      throw error;
    }
    return this.get(id);
  }

  /**
   * Corrects a posted operation (spec OPS 08; ADR 0007): the next version with
   * the reason, new cost details, Free Time or remarks (the USD amount uses
   * the rate saved with the operation), and optionally replacement documents.
   * The ledger moves only when the amount does.
   * The previous version and replaced files stay in history.
   */
  async correct(
    id: string,
    input: CorrectOperationCommand,
    uploads: readonly UploadedFile[],
    context: CommandContext,
  ): Promise<OperationDetail> {
    const { prisma, audit, clock, documents: store } = this.deps;
    const documents = this.validateUploads(uploads, { requireInvoice: false });
    const stored = await store.put(documents);
    try {
      await prisma.$transaction(async (tx) => {
        // The order first, as issuing an invoice does: the two then wait for each
        // other, and an invoice never bills an amount that is being corrected.
        const { orderId } = await operationOrder(tx, id);
        await lockRow(tx, 'orders', orderId, 'share');
        await lockOperation(tx, id);
        const current = await tx.operation.findUniqueOrThrow({
          where: { id },
          include: { expenseType: { select: { systemKey: true } } },
        });
        assertVersion(current.version, input.version);
        assertFreeTime(current.expenseType.systemKey, input.freeTimeDays ?? null);

        const supplierReference = input.supplierReference ?? null;
        if (supplierReference === null && current.supplierReference !== null) {
          throw errors.validation({ supplierReference: REFERENCE_REQUIRED });
        }
        const paidTo = input.paidTo ?? null;
        const quantity = new Prisma.Decimal(input.quantity);
        const unitCostDjf = new Prisma.Decimal(input.unitCostDjf);
        const amountDjf = operationAmount(input.quantity, input.unitCostDjf);
        const amountUsd = djfToUsd(amountDjf, current.unitsPerUsd);
        const freeTimeDays = input.freeTimeDays ?? null;
        const remarks = input.remarks ?? null;
        const amountChanged = !amountDjf.equals(current.amountDjf);
        const changes: Record<
          string,
          { from: string | number | null; to: string | number | null }
        > = {};
        if (supplierReference !== current.supplierReference) {
          changes.supplierReference = { from: current.supplierReference, to: supplierReference };
        }
        if (paidTo !== current.paidTo) changes.paidTo = { from: current.paidTo, to: paidTo };
        if (!quantity.equals(current.quantity)) {
          changes.quantity = { from: current.quantity.toFixed(4), to: quantity.toFixed(4) };
        }
        if (!unitCostDjf.equals(current.unitCostDjf)) {
          changes.unitCostDjf = {
            from: moneyToString(current.unitCostDjf),
            to: moneyToString(unitCostDjf),
          };
        }
        if (amountChanged) {
          changes.amountDjf = {
            from: moneyToString(current.amountDjf),
            to: moneyToString(amountDjf),
          };
          changes.amountUsd = {
            from: moneyToString(current.amountUsd),
            to: moneyToString(amountUsd),
          };
        }
        if (freeTimeDays !== current.freeTimeDays) {
          changes.freeTimeDays = { from: current.freeTimeDays, to: freeTimeDays };
        }
        if (remarks !== current.remarks) changes.remarks = { from: current.remarks, to: remarks };
        if (Object.keys(changes).length === 0 && stored.length === 0) {
          throw errors.validation({
            unitCostDjf: 'Change a cost detail, Free Time or the remarks, or replace a document',
          });
        }

        const version = current.version + 1;
        const versionedFields = {
          supplierReference,
          paidTo,
          quantity,
          unitCostDjf,
          amountDjf,
          amountUsd,
          freeTimeDays,
          remarks,
        };
        // One instant for the version and its documents, so they read as one correction.
        const correctedAt = clock.now();
        await updateVersioned(() =>
          tx.operation.update({
            where: { id, version: input.version },
            data: {
              ...versionedFields,
              updatedByUserId: context.actor.id,
              version,
            },
          }),
        );
        await tx.operationVersion.create({
          data: {
            operationId: id,
            version,
            ...versionedFields,
            unitsPerUsd: current.unitsPerUsd,
            reason: input.reason,
            createdByUserId: context.actor.id,
            createdAt: correctedAt,
          },
        });
        if (amountChanged) await this.deps.ledger.postCorrection(tx, id, context);
        const replaced = stored.map((document) => document.category);
        if (replaced.length > 0) {
          await tx.operationDocument.updateMany({
            where: { operationId: id, category: { in: replaced }, replacedAt: null },
            data: { replacedAt: correctedAt, replacedByUserId: context.actor.id },
          });
          await tx.operationDocument.createMany({
            data: stored.map((document) => ({
              operationId: id,
              ...documentColumns(document, version, context.actor.id),
              uploadedAt: correctedAt,
            })),
          });
          changes.documents = {
            from: null,
            to: replaced.map((category) => DOCUMENT_CATEGORY_LABELS[category]).join(', '),
          };
        }
        await audit.record(
          {
            action: 'operation.corrected',
            entityType: 'operation',
            entityId: id,
            actor: context.actor,
            request: context.request,
            changes,
            metadata: {
              fileNumber: current.fileNumber,
              version,
              reason: input.reason,
              unitsPerUsd: rateToString(current.unitsPerUsd),
              documents: stored.map(documentAuditView),
            },
          },
          tx,
        );
      });
    } catch (error) {
      await store.discard(stored);
      throw error;
    }
    return this.get(id);
  }

  /** A stored document of the operation, current or replaced, for download. */
  async openDocument(operationId: string, documentId: string): Promise<DocumentContent> {
    const document = await this.deps.prisma.operationDocument.findFirst({
      where: { id: documentId, operationId },
      select: { fileName: true, sizeBytes: true, contentType: true, storageKey: true },
    });
    if (!document) throw errors.notFound();
    const stream = await this.deps.documents.open(document.storageKey);
    return {
      fileName: document.fileName,
      sizeBytes: document.sizeBytes,
      contentType: document.contentType,
      stream,
    };
  }

  private assertOperationDate(date: string): void {
    assertNotInFuture(this.deps.clock, date, 'operationDate', FUTURE_DATE);
    if (date < EARLIEST_DATE) {
      throw errors.validation({ operationDate: 'The operation date cannot be before 2000' });
    }
  }

  private validateUploads(
    uploads: readonly UploadedFile[],
    options: { readonly requireInvoice: boolean },
  ): readonly ValidatedDocument[] {
    const { documents, fieldErrors } = validateDocuments(uploads, this.deps.maxUploadBytes);
    const fields: Record<string, string> = { ...fieldErrors };
    if (
      options.requireInvoice &&
      fields[INVOICE_FIELD] === undefined &&
      !documents.some((document) => document.category === REQUIRED_DOCUMENT_CATEGORY)
    ) {
      fields[INVOICE_FIELD] = 'Attach the PDF invoice. It is required to post the operation';
    }
    if (Object.keys(fields).length > 0) throw errors.validation(fields);
    return documents;
  }
}

function searchConditions(search: string): Prisma.OperationWhereInput[] {
  const text = containsText(search);
  return [
    { fileNumber: text },
    { supplierReference: text },
    { expenseType: { is: { name: text } } },
    { order: { is: { orderNumber: text } } },
    { order: { is: { containers: { some: containerSearch(search) } } } },
    { customer: { is: { companyName: text } } },
    { customer: { is: { code: text } } },
    { remarks: text },
  ];
}

/** An operation keeps its order, so this needs no lock. */
async function operationOrder(tx: DbClient, id: string) {
  const operation = await tx.operation.findUnique({ where: { id }, select: { orderId: true } });
  if (!operation) throw errors.notFound();
  return operation;
}

async function lockOperation(tx: DbClient, id: string) {
  if (!(await lockRow(tx, 'operations', id, 'update'))) throw errors.notFound();
  return tx.operation.findUniqueOrThrow({
    where: { id },
    select: { fileNumber: true, version: true },
  });
}

async function currentCategories(tx: DbClient, id: string): Promise<Set<DocumentCategory>> {
  const rows = await tx.operationDocument.findMany({
    where: { operationId: id, replacedAt: null },
    select: { category: true },
  });
  return new Set(rows.map((row) => row.category));
}

/** The expense type must exist and be active; its row is locked FOR SHARE until commit. */
async function activeExpenseType(tx: DbClient, id: string) {
  const row = await lockRow(tx, 'expense_types', id, 'share');
  if (!row) throw errors.validation({ expenseTypeId: 'Select an existing expense type' });
  if (row.archivedAt !== null) {
    throw errors.validation({
      expenseTypeId: 'This expense type is archived. Select an active expense type',
    });
  }
  return tx.expenseType.findUniqueOrThrow({
    where: { id },
    select: { code: true, name: true, systemKey: true },
  });
}

async function assertActiveEmployee(tx: DbClient, id: string): Promise<void> {
  const row = await lockRow(tx, 'employees', id, 'share');
  if (!row) throw errors.validation({ paidByEmployeeId: 'Select an existing employee' });
  if (row.archivedAt !== null) {
    throw errors.validation({
      paidByEmployeeId: 'This employee is archived. Select an active employee',
    });
  }
}

/** Free Time is required for Delivery Order and refused for every other expense (spec OPS 05). */
function assertFreeTime(systemKey: string | null, freeTimeDays: number | null): void {
  const deliveryOrder = systemKey === 'DELIVERY_ORDER';
  if (deliveryOrder && freeTimeDays === null) {
    throw errors.validation({ freeTimeDays: FREE_TIME_REQUIRED });
  }
  if (!deliveryOrder && freeTimeDays !== null) {
    throw errors.validation({ freeTimeDays: FREE_TIME_NOT_APPLICABLE });
  }
}

function documentColumns(document: StoredDocument, operationVersion: number, userId: string) {
  return {
    category: document.category,
    fileName: document.fileName,
    contentType: PDF_CONTENT_TYPE,
    sizeBytes: document.sizeBytes,
    sha256: document.sha256,
    storageKey: document.storageKey,
    operationVersion,
    uploadedByUserId: userId,
  };
}

function documentAuditView(document: StoredDocument) {
  return {
    category: document.category,
    fileName: document.fileName,
    sizeBytes: document.sizeBytes,
    sha256: document.sha256,
  };
}
