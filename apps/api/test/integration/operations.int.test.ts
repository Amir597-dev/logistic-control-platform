import { randomInt, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { businessToday } from '../../src/lib/dates.js';
import {
  type ApiClient,
  apiAs,
  createDepartmentWith,
  createTestContext,
  createUser,
  shipWholeOrder,
  type TestFile,
  WITH_OPERATIONS,
} from './helpers.js';

const { app, container, config } = createTestContext(WITH_OPERATIONS);
let admin: ApiClient;
let adminUserId: string;
let adminUsername: string;
let today: string;

/**
 * DJF rates of this file use dates far in the past, so rates recorded by other
 * test files (today or 2026) never change the rate in force here.
 */
const RATE_DATE = '2003-01-01';
const OPERATION_DATE = '2003-01-15';
const LATER_RATE_DATE = '2003-02-01';
const LATER_OPERATION_DATE = '2003-02-10';
const ORDER_DATE = '2025-06-02';

interface Envelope<T> {
  data: T;
  meta: { requestId: string; page?: number; pageSize?: number; total?: number };
}
interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
interface DocumentDto {
  id: string;
  category: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  operationVersion: number;
  replacedAt: string | null;
}
interface OperationDto {
  id: string;
  fileNumber: string;
  order: { id: string; orderNumber: string; status: string; acceptsOperations?: boolean };
  operationType: string;
  operationDate: string;
  expenseType: { id: string; name: string; systemKey: string | null };
  amountDjf: string;
  unitsPerUsd: string;
  amountUsd: string;
  freeTimeDays: number | null;
  paidBy: { id: string };
  documents: DocumentDto[];
  documentPackage: { uploaded: number; total: number; invoiceReady: boolean };
  documentHistory: DocumentDto[];
  versions: { version: number; amountDjf: string; amountUsd: string; reason: string | null }[];
  statusEffect: { from: string; to: string } | null;
  createdBy: { id: string };
  remarks: string | null;
  rateEffectiveDate: string;
  version: number;
}
interface OrderDto {
  id: string;
  status: string;
  version: number;
  statusHistory: { fromStatus: string | null; toStatus: string; reason: string | null }[];
}

const pdf = (text: string = randomUUID()) => Buffer.from(`%PDF-1.7\n% ${text}\n%%EOF\n`);
const invoice = (content = pdf()): TestFile => ({
  field: 'invoiceAttachment',
  content,
  fileName: 'invoice-000244.pdf',
});
const uniqueInitials = () =>
  Array.from({ length: 5 }, () => String.fromCharCode(65 + randomInt(26))).join('');

let employeeId: string;
let portClearanceId: string;
let deliveryOrderId: string;
let no9ApprovedId: string;

async function createCustomer(): Promise<{ id: string; initials: string; version: number }> {
  const initials = uniqueInitials();
  const response = await admin
    .post('/api/v1/customers', {
      customerName: 'Mekdes Tadesse',
      companyName: `Bole Beverages ${randomUUID().slice(0, 8)}`,
      initials,
      registrationDate: today,
    })
    .expect(201);
  const { id, version } = (response.body as Envelope<{ id: string; version: number }>).data;
  return { id, initials, version };
}

async function createOrder(customerId: string): Promise<string> {
  const agent = (
    (
      await admin
        .post('/api/v1/agents', { name: `Horn Agent ${randomUUID().slice(0, 8)}` })
        .expect(201)
    ).body as Envelope<{ id: string }>
  ).data;
  const response = await admin
    .post('/api/v1/orders', {
      orderNumber: `BL-OP-${randomUUID().slice(0, 8).toUpperCase()}`,
      orderDate: ORDER_DATE,
      customerId,
      agentId: agent.id,
      goodsDescription: 'Packaging materials',
      shipmentType: 'CONTAINER',
      containerPlan: { planned20ft: 0, planned40ft: 2 },
    })
    .expect(201);
  return (response.body as Envelope<{ id: string }>).data.id;
}

function operationBody(orderId: string, overrides: Record<string, unknown> = {}) {
  return {
    orderId,
    operationType: 'DIRECT_SHIPMENT',
    operationDate: OPERATION_DATE,
    expenseTypeId: portClearanceId,
    paidByEmployeeId: employeeId,
    amountDjf: '53,100',
    remarks: 'Port clearance fee',
    ...overrides,
  };
}

function postOperation(
  body: Record<string, unknown>,
  files: readonly TestFile[] = [invoice()],
  client: ApiClient = admin,
  headers: Record<string, string> = {},
) {
  return client.multipart('/api/v1/operations', {
    fields: { operation: JSON.stringify(body) },
    files,
    headers,
  });
}

async function createOperation(
  body: Record<string, unknown>,
  files?: readonly TestFile[],
): Promise<OperationDto> {
  const response = await postOperation(body, files).expect(201);
  return (response.body as Envelope<OperationDto>).data;
}

async function getOrder(id: string): Promise<OrderDto> {
  return ((await admin.get(`/api/v1/orders/${id}`).expect(200)).body as Envelope<OrderDto>).data;
}

async function storedFileCount(): Promise<number> {
  const root = config.storage.provider === 'local' ? config.storage.root : '';
  const walk = async (directory: string): Promise<number> => {
    let count = 0;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) count += await walk(path.join(directory, entry.name));
      else count += 1;
    }
    return count;
  };
  try {
    return await walk(path.join(root, 'operation-documents'));
  } catch {
    return 0;
  }
}

beforeAll(async () => {
  const user = await createUser(container);
  adminUserId = user.id;
  adminUsername = user.username;
  admin = await apiAs(app, user);
  today = businessToday(container.clock);

  await admin
    .post('/api/v1/exchange-rates', {
      currency: 'DJF',
      unitsPerUsd: '177',
      effectiveDate: RATE_DATE,
    })
    .expect(201);

  const department = await container.prisma.department.findFirstOrThrow({
    where: { code: 'OPERATION' },
  });
  employeeId = (
    (
      await admin
        .post('/api/v1/employees', {
          fullName: 'Mekdes Tadesse',
          hiredDate: '2020-01-01',
          departmentId: department.id,
        })
        .expect(201)
    ).body as Envelope<{ id: string }>
  ).data.id;
  portClearanceId = (
    (
      await admin
        .post('/api/v1/expense-types', { name: `Port Clearance ${randomUUID().slice(0, 6)}` })
        .expect(201)
    ).body as Envelope<{ id: string }>
  ).data.id;

  const options = (await admin.get('/api/v1/operations/expense-type-options').expect(200))
    .body as Envelope<{ id: string; systemKey: string | null }[]>;
  deliveryOrderId = options.data.find((option) => option.systemKey === 'DELIVERY_ORDER')?.id ?? '';
  no9ApprovedId = options.data.find((option) => option.systemKey === 'NO9_APPROVED')?.id ?? '';
  expect(deliveryOrderId).not.toBe('');
  expect(no9ApprovedId).not.toBe('');
});

afterAll(async () => {
  await container.dispose();
});

describe('posting an operation (spec OPS 01-07, ADR 0007)', () => {
  it('issues the customer File Number, converts DJF, stores documents and moves the order to Processing', async () => {
    const customer = await createCustomer();
    const orderId = await createOrder(customer.id);
    const invoiceContent = pdf('invoice');
    const operation = await createOperation(operationBody(orderId), [
      invoice(invoiceContent),
      { field: 'commercialInvoice', content: pdf('ci'), fileName: 'commercial-invoice.pdf' },
    ]);

    expect(operation.fileNumber).toBe(`${customer.initials}-000001`);
    expect(operation.amountDjf).toBe('53100.0000');
    expect(operation.unitsPerUsd).toBe('177.00000000');
    expect(operation.amountUsd).toBe('300.0000');
    expect(operation.rateEffectiveDate).toBe(RATE_DATE);
    expect(operation.createdBy.id).toBe(adminUserId);
    expect(operation.paidBy.id).toBe(employeeId);
    expect(operation.version).toBe(1);
    expect(operation.versions).toEqual([
      expect.objectContaining({ version: 1, amountDjf: '53100.0000', reason: null }),
    ]);
    expect(operation.documents.map((document) => document.category)).toEqual([
      'INVOICE_ATTACHMENT',
      'COMMERCIAL_INVOICE',
    ]);
    expect(operation.documentPackage).toEqual({ uploaded: 2, total: 4, invoiceReady: true });
    expect(operation.statusEffect).toMatchObject({ from: 'PENDING', to: 'PROCESSING' });
    expect(operation.order.status).toBe('PROCESSING');

    const order = await getOrder(orderId);
    expect(order.status).toBe('PROCESSING');
    expect(order.version).toBe(2);
    expect(order.statusHistory.at(-1)).toMatchObject({
      fromStatus: 'PENDING',
      toStatus: 'PROCESSING',
      reason: `Operation ${operation.fileNumber} posted`,
    });

    // The download is the exact file, behind a fresh permission check.
    const invoiceDocument = operation.documents[0];
    const download = await admin
      .download(`/api/v1/operations/${operation.id}/documents/${invoiceDocument?.id ?? ''}/content`)
      .expect(200);
    expect(download.headers['content-type']).toBe('application/pdf');
    expect(download.headers['content-disposition']).toContain('invoice-000244.pdf');
    expect(Buffer.compare(download.body as Buffer, invoiceContent)).toBe(0);

    // The customer's initials are now locked, and its version moved on.
    const lockedCustomer = await container.prisma.customer.findUniqueOrThrow({
      where: { id: customer.id },
    });
    expect(lockedCustomer.initialsLockedAt).not.toBeNull();
    expect(lockedCustomer.version).toBe(customer.version + 1);
    const rename = await admin
      .patch(`/api/v1/customers/${customer.id}`, {
        version: lockedCustomer.version,
        initials: 'ZZQQ',
      })
      .expect(409);
    expect((rename.body as ErrorBody).error.fields?.initials).toMatch(/File Numbers/);

    const audit = await container.prisma.auditEvent.findMany({
      where: { entityId: { in: [operation.id, orderId, customer.id] } },
      select: { action: true },
    });
    expect(audit.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'operation.created',
        'order.status.changed',
        'customer.initials.locked',
      ]),
    );
  });

  it('numbers operations per customer in sequence, also under concurrency', async () => {
    const customer = await createCustomer();
    const firstOrder = await createOrder(customer.id);
    const secondOrder = await createOrder(customer.id);
    const responses = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        postOperation(operationBody(index % 2 === 0 ? firstOrder : secondOrder)),
      ),
    );
    expect(responses.map((response) => response.status)).toEqual(Array(6).fill(201));
    const numbers = responses
      .map((response) => (response.body as Envelope<OperationDto>).data.fileNumber)
      .sort();
    expect(numbers).toEqual(
      [1, 2, 3, 4, 5, 6].map((n) => `${customer.initials}-${String(n).padStart(6, '0')}`),
    );

    // Another customer starts its own sequence.
    const other = await createCustomer();
    const otherOperation = await createOperation(operationBody(await createOrder(other.id)));
    expect(otherOperation.fileNumber).toBe(`${other.initials}-000001`);
  });

  it('moves the order to Goods in Freezone on No9 Approved, through Processing when Pending', async () => {
    const customer = await createCustomer();
    const orderId = await createOrder(customer.id);
    const no9 = await createOperation(
      operationBody(orderId, { expenseTypeId: no9ApprovedId, operationType: 'FREE_ZONE_SHIPMENT' }),
    );
    expect(no9.statusEffect).toMatchObject({ from: 'PENDING', to: 'GOODS_IN_FREEZONE' });
    const order = await getOrder(orderId);
    expect(order.status).toBe('GOODS_IN_FREEZONE');
    expect(order.statusHistory.map((change) => change.toStatus)).toEqual([
      'PENDING',
      'PROCESSING',
      'GOODS_IN_FREEZONE',
    ]);

    // Later operations, No9 Approved or not, leave the status as it is.
    const later = await createOperation(operationBody(orderId, { expenseTypeId: no9ApprovedId }));
    expect(later.statusEffect).toBeNull();

    const processingOrder = await createOrder(customer.id);
    await createOperation(operationBody(processingOrder));
    const approved = await createOperation(
      operationBody(processingOrder, { expenseTypeId: no9ApprovedId }),
    );
    expect(approved.statusEffect).toMatchObject({ from: 'PROCESSING', to: 'GOODS_IN_FREEZONE' });
  });

  it('requires Free Time for Delivery Order only', async () => {
    const orderId = await createOrder((await createCustomer()).id);
    const missing = await postOperation(
      operationBody(orderId, { expenseTypeId: deliveryOrderId }),
    ).expect(422);
    expect((missing.body as ErrorBody).error.fields).toEqual({
      freeTimeDays: 'Enter the Free Time for a Delivery Order',
    });
    const extra = await postOperation(operationBody(orderId, { freeTimeDays: 7 })).expect(422);
    expect((extra.body as ErrorBody).error.fields?.freeTimeDays).toMatch(/Delivery Order/);

    const deliveryOrder = await createOperation(
      operationBody(orderId, {
        expenseTypeId: deliveryOrderId,
        freeTimeDays: 7,
        amountDjf: '88500',
      }),
    );
    expect(deliveryOrder.freeTimeDays).toBe(7);
    expect(deliveryOrder.amountUsd).toBe('500.0000');
  });

  it('refuses a missing or invalid Invoice PDF without consuming a File Number or keeping files', async () => {
    const customer = await createCustomer();
    const orderId = await createOrder(customer.id);
    const filesBefore = await storedFileCount();

    const missing = await postOperation(operationBody(orderId), []).expect(422);
    expect((missing.body as ErrorBody).error.fields?.invoiceAttachment).toMatch(/required/);

    const html = await postOperation(operationBody(orderId), [
      { field: 'invoiceAttachment', content: Buffer.from('<html>%PDF-</html>') },
    ]).expect(422);
    expect((html.body as ErrorBody).error.fields).toEqual({
      invoiceAttachment: 'Upload a PDF file',
    });

    const declaredHtml = await postOperation(operationBody(orderId), [
      { field: 'invoiceAttachment', content: pdf(), contentType: 'text/html' },
    ]).expect(422);
    expect((declaredHtml.body as ErrorBody).error.fields).toEqual({
      invoiceAttachment: 'Upload a PDF file',
    });

    const tooLarge = await postOperation(operationBody(orderId), [
      {
        field: 'invoiceAttachment',
        content: Buffer.concat([pdf(), Buffer.alloc(config.storage.maxUploadBytes)]),
      },
    ]).expect(422);
    expect((tooLarge.body as ErrorBody).error.fields?.invoiceAttachment).toMatch(/larger than/);

    const unknownField = await postOperation(operationBody(orderId), [
      invoice(),
      { field: 'passport', content: pdf() },
    ]).expect(422);
    expect((unknownField.body as ErrorBody).error.fields?.passport).toMatch(/not accepted/);

    // A failure after the files were stored (no DJF rate on the date) removes them again.
    const noRate = await postOperation(
      operationBody(orderId, { operationDate: '2000-01-05' }),
    ).expect(422);
    expect((noRate.body as ErrorBody).error.fields?.operationDate).toMatch(/Djiboutian Franc rate/);
    expect(await storedFileCount()).toBe(filesBefore);

    const operation = await createOperation(operationBody(orderId));
    expect(operation.fileNumber).toBe(`${customer.initials}-000001`);
    expect((await getOrder(orderId)).status).toBe('PROCESSING');
  });

  it('validates the order, date, expense type, employee and request format', async () => {
    const orderId = await createOrder((await createCustomer()).id);
    const unknown = await postOperation(operationBody(randomUUID())).expect(422);
    expect((unknown.body as ErrorBody).error.fields?.orderId).toBe('Select an existing order');

    const future = await postOperation(
      operationBody(orderId, { operationDate: '2999-01-01' }),
    ).expect(422);
    expect((future.body as ErrorBody).error.fields?.operationDate).toMatch(/future/);

    const archivedType = (
      (
        await admin
          .post('/api/v1/expense-types', { name: `Old fee ${randomUUID().slice(0, 6)}` })
          .expect(201)
      ).body as Envelope<{ id: string; version: number }>
    ).data;
    await admin
      .post(`/api/v1/expense-types/${archivedType.id}/archive`, { version: archivedType.version })
      .expect(200);
    const archived = await postOperation(
      operationBody(orderId, { expenseTypeId: archivedType.id }),
    ).expect(422);
    expect((archived.body as ErrorBody).error.fields?.expenseTypeId).toMatch(/archived/);

    const badJson = await admin
      .multipart('/api/v1/operations', { fields: { operation: '{not json' }, files: [invoice()] })
      .expect(400);
    expect((badJson.body as ErrorBody).error.code).toBe('MALFORMED_REQUEST');

    const notMultipart = await admin.post('/api/v1/operations', operationBody(orderId)).expect(415);
    expect((notMultipart.body as ErrorBody).error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    const unknownProperty = await postOperation({
      ...operationBody(orderId),
      fileNumber: 'X',
    }).expect(422);
    expect((unknownProperty.body as ErrorBody).error.code).toBe('VALIDATION_ERROR');

    expect((await getOrder(orderId)).status).toBe('PENDING');
  });

  it('refuses operations on a Completed order', async () => {
    const orderId = await createOrder((await createCustomer()).id);
    await createOperation(operationBody(orderId, { expenseTypeId: no9ApprovedId }));
    // A waybill of both planned containers completes the order (Phase 6).
    await container.prisma.orderContainer.createMany({
      data: ['A', 'B'].map((suffix) => {
        const containerNumber = `OPCU-${randomUUID().slice(0, 6).toUpperCase()}${suffix}`;
        return {
          orderId,
          containerNumber,
          numberKey: containerNumber.replace(/[^A-Z0-9]/g, ''),
          sealNumber: `SEAL-${suffix}`,
          size: 'FT40' as const,
          weightKg: '21000',
        };
      }),
    });
    await shipWholeOrder(container, orderId, { id: adminUserId, username: adminUsername });
    expect((await getOrder(orderId)).status).toBe('COMPLETED');
    const response = await postOperation(operationBody(orderId)).expect(409);
    expect((response.body as ErrorBody).error.fields?.orderId).toMatch(/Completed/);

    const options = (await admin.get('/api/v1/operations/order-options').expect(200))
      .body as Envelope<{ id: string }[]>;
    expect(options.data.some((option) => option.id === orderId)).toBe(false);
    const all = (await admin.get(`/api/v1/operations/order-options/${orderId}`).expect(200))
      .body as Envelope<{ acceptsOperations: boolean }>;
    expect(all.data.acceptsOperations).toBe(false);
  });

  it('makes an order edit opened before the first operation meet a version conflict', async () => {
    const orderId = await createOrder((await createCustomer()).id);
    const before = await getOrder(orderId);
    await createOperation(operationBody(orderId));
    const stale = await admin
      .put(`/api/v1/orders/${orderId}`, {
        version: before.version,
        orderNumber: `BL-OP-${randomUUID().slice(0, 8).toUpperCase()}`,
        orderDate: ORDER_DATE,
        customerId: (await container.prisma.order.findUniqueOrThrow({ where: { id: orderId } }))
          .customerId,
        agentId: (await container.prisma.order.findUniqueOrThrow({ where: { id: orderId } }))
          .agentId,
        goodsDescription: 'Packaging materials',
        shipmentType: 'CONTAINER',
        containerPlan: { planned20ft: 0, planned40ft: 2 },
      })
      .expect(409);
    expect((stale.body as ErrorBody).error.code).toBe('VERSION_CONFLICT');
  });
});

describe('duplicate submissions (spec section 7.5)', () => {
  it('returns the first operation for a repeated Idempotency-Key and refuses other content', async () => {
    const orderId = await createOrder((await createCustomer()).id);
    const key = randomUUID();
    const content = pdf('same');
    const first = await postOperation(operationBody(orderId), [invoice(content)], admin, {
      'Idempotency-Key': key,
    }).expect(201);
    const repeat = await postOperation(operationBody(orderId), [invoice(content)], admin, {
      'Idempotency-Key': key,
    }).expect(201);
    expect(repeat.headers['idempotent-replayed']).toBe('true');
    expect((repeat.body as Envelope<OperationDto>).data.id).toBe(
      (first.body as Envelope<OperationDto>).data.id,
    );

    const different = await postOperation(
      operationBody(orderId, { amountDjf: '1' }),
      [invoice(content)],
      admin,
      { 'Idempotency-Key': key },
    ).expect(409);
    expect((different.body as ErrorBody).error.message).toMatch(/Idempotency-Key/);

    const concurrentKey = randomUUID();
    const concurrent = await Promise.all(
      [1, 2, 3].map(() =>
        postOperation(operationBody(orderId), [invoice(content)], admin, {
          'Idempotency-Key': concurrentKey,
        }),
      ),
    );
    expect(concurrent.map((response) => response.status)).toEqual([201, 201, 201]);
    expect(new Set(concurrent.map((r) => (r.body as Envelope<OperationDto>).data.id)).size).toBe(1);
    expect(await container.prisma.operation.count({ where: { orderId } })).toBe(2);

    await postOperation(operationBody(orderId), [invoice()], admin, {
      'Idempotency-Key': 'short',
    }).expect(422);
  });
});

describe('documents after posting and corrections (spec OPS 04, OPS 08)', () => {
  it('uploads missing documents, and refuses a category that is already present', async () => {
    const operation = await createOperation(
      operationBody(await createOrder((await createCustomer()).id)),
    );
    const added = await admin
      .multipart(`/api/v1/operations/${operation.id}/documents`, {
        files: [{ field: 'packingList', content: pdf('pl'), fileName: 'packing-list.pdf' }],
      })
      .expect(200);
    expect((added.body as Envelope<OperationDto>).data.documentPackage.uploaded).toBe(2);

    const again = await admin
      .multipart(`/api/v1/operations/${operation.id}/documents`, {
        files: [{ field: 'packingList', content: pdf('pl2') }],
      })
      .expect(409);
    expect((again.body as ErrorBody).error.fields?.packingList).toMatch(/correction/);
    const invoiceAgain = await admin
      .multipart(`/api/v1/operations/${operation.id}/documents`, { files: [invoice()] })
      .expect(409);
    expect((invoiceAgain.body as ErrorBody).error.fields?.invoiceAttachment).toMatch(/correction/);
    // Without any part there is no multipart body at all.
    await admin.multipart(`/api/v1/operations/${operation.id}/documents`, {}).expect(415);
  });

  it('corrects the amount as a new version with the saved rate and replaces documents', async () => {
    const orderId = await createOrder((await createCustomer()).id);
    const original = await createOperation(
      operationBody(orderId, { expenseTypeId: no9ApprovedId, amountDjf: '21240' }),
    );
    expect(original.amountUsd).toBe('120.0000');

    // A later rate does not change the operation or its corrections (spec FIN 03).
    await admin
      .post('/api/v1/exchange-rates', {
        currency: 'DJF',
        unitsPerUsd: '180',
        effectiveDate: LATER_RATE_DATE,
      })
      .expect(201);

    const correct = (body: Record<string, unknown>, files: readonly TestFile[] = []) =>
      admin.multipart(`/api/v1/operations/${original.id}/corrections`, {
        fields: { correction: JSON.stringify(body) },
        files,
      });

    const unchanged = await correct({
      version: 1,
      reason: 'Nothing',
      amountDjf: '21240',
      remarks: original.remarks,
    }).expect(422);
    expect((unchanged.body as ErrorBody).error.fields?.amountDjf).toMatch(/Change the amount/);

    const noReason = await correct({ version: 1, amountDjf: '23010' }).expect(422);
    expect((noReason.body as ErrorBody).error.fields?.reason).toBe('Required');

    const preview = (
      (
        await admin
          .get(`/api/v1/operations/${original.id}/correction-preview?amountDjf=23010`)
          .expect(200)
      ).body as Envelope<Record<string, string>>
    ).data;
    expect(preview).toEqual({
      unitsPerUsd: '177.00000000',
      amountDjf: '23010.0000',
      amountUsd: '130.0000',
      differenceDjf: '1770.0000',
      differenceUsd: '10.0000',
    });

    const newInvoice = pdf('corrected invoice');
    const corrected = (
      (
        await correct(
          {
            version: 1,
            reason: 'Supplier invoice amount corrected',
            amountDjf: '23010',
            remarks: 'Corrected supplier invoice amount',
          },
          [{ field: 'invoiceAttachment', content: newInvoice, fileName: 'invoice-v2.pdf' }],
        ).expect(200)
      ).body as Envelope<OperationDto>
    ).data;

    expect(corrected.fileNumber).toBe(original.fileNumber);
    expect(corrected.version).toBe(2);
    expect(corrected.amountDjf).toBe('23010.0000');
    expect(corrected.unitsPerUsd).toBe('177.00000000');
    expect(corrected.amountUsd).toBe('130.0000');
    expect(
      corrected.versions.map((version) => [version.version, version.amountUsd, version.reason]),
    ).toEqual([
      [1, '120.0000', null],
      [2, '130.0000', 'Supplier invoice amount corrected'],
    ]);
    const currentInvoice = corrected.documents.find((d) => d.category === 'INVOICE_ATTACHMENT');
    expect(currentInvoice).toMatchObject({ fileName: 'invoice-v2.pdf', operationVersion: 2 });
    expect(corrected.documentHistory).toEqual([
      expect.objectContaining({ category: 'INVOICE_ATTACHMENT', fileName: 'invoice-000244.pdf' }),
    ]);
    // The replaced file stays downloadable.
    await admin
      .download(
        `/api/v1/operations/${original.id}/documents/${corrected.documentHistory[0]?.id ?? ''}/content`,
      )
      .expect(200);

    // The order status is untouched by a correction.
    expect((await getOrder(orderId)).status).toBe('GOODS_IN_FREEZONE');

    const stale = await correct({ version: 1, reason: 'Again', amountDjf: '1' }).expect(409);
    expect((stale.body as ErrorBody).error.code).toBe('VERSION_CONFLICT');

    const freeTime = await correct({
      version: 2,
      reason: 'Free time',
      amountDjf: '23010',
      freeTimeDays: 3,
    }).expect(422);
    expect((freeTime.body as ErrorBody).error.fields?.freeTimeDays).toMatch(/Delivery Order/);

    // A new operation dated after the later rate uses it.
    const later = await createOperation(
      operationBody(orderId, { operationDate: LATER_OPERATION_DATE, amountDjf: '18000' }),
    );
    expect(later.unitsPerUsd).toBe('180.00000000');
    expect(later.amountUsd).toBe('100.0000');

    const audit = await container.prisma.auditEvent.findFirstOrThrow({
      where: { entityId: original.id, action: 'operation.corrected' },
    });
    expect(audit.changes).toMatchObject({
      amountDjf: { from: '21240.0000', to: '23010.0000' },
      amountUsd: { from: '120.0000', to: '130.0000' },
    });
  });
});

describe('listing and lookups', () => {
  it('lists the operations of an order with filters, search and the document package', async () => {
    const customer = await createCustomer();
    const orderId = await createOrder(customer.id);
    await createOperation(operationBody(orderId));
    await createOperation(operationBody(orderId, { operationType: 'FREE_ZONE_SHIPMENT' }), [
      invoice(),
      { field: 'packingList', content: pdf() },
    ]);

    const list = (
      await admin.get(`/api/v1/operations?orderId=${orderId}&sort=fileNumber&order=asc`).expect(200)
    ).body as Envelope<OperationDto[]>;
    expect(list.meta.total).toBe(2);
    expect(list.data.map((operation) => operation.fileNumber)).toEqual([
      `${customer.initials}-000001`,
      `${customer.initials}-000002`,
    ]);
    expect(list.data[1]?.documents).toEqual({ uploaded: 2, total: 4, invoiceReady: true });

    const freeZone = (
      await admin
        .get(`/api/v1/operations?orderId=${orderId}&operationType=FREE_ZONE_SHIPMENT`)
        .expect(200)
    ).body as Envelope<OperationDto[]>;
    expect(freeZone.meta.total).toBe(1);

    await createOperation(operationBody(orderId, { expenseTypeId: no9ApprovedId }));
    await createOperation(
      operationBody(orderId, { expenseTypeId: deliveryOrderId, freeTimeDays: 7 }),
    );
    const expenseTypesOf = async (ids: readonly string[]) =>
      (
        (
          await admin
            .get(
              `/api/v1/operations?orderId=${orderId}&expenseTypeId=${ids.join(',')}&sort=fileNumber&order=asc`,
            )
            .expect(200)
        ).body as Envelope<OperationDto[]>
      ).data.map((operation) => operation.expenseType.id);
    expect(await expenseTypesOf([deliveryOrderId])).toEqual([deliveryOrderId]);
    expect(await expenseTypesOf([no9ApprovedId, deliveryOrderId])).toEqual([
      no9ApprovedId,
      deliveryOrderId,
    ]);

    const search = (
      await admin.get(`/api/v1/operations?search=${customer.initials}-000002`).expect(200)
    ).body as Envelope<OperationDto[]>;
    expect(search.data.map((operation) => operation.fileNumber)).toEqual([
      `${customer.initials}-000002`,
    ]);
  });

  it('previews the conversion and gives the form defaults', async () => {
    const conversion = (
      await admin
        .get(`/api/v1/operations/conversion?operationDate=${OPERATION_DATE}&amountDjf=88500`)
        .expect(200)
    ).body as Envelope<{ rate: { unitsPerUsd: string } | null; amountUsd: string }>;
    expect(conversion.data).toMatchObject({
      rate: { unitsPerUsd: '177.00000000' },
      amountUsd: '500.0000',
    });
    const none = (
      await admin.get('/api/v1/operations/conversion?operationDate=2000-01-02').expect(200)
    ).body as Envelope<{ rate: null; amountUsd: null }>;
    expect(none.data).toMatchObject({ rate: null, amountUsd: null });

    const defaults = (await admin.get('/api/v1/operations/form-defaults').expect(200))
      .body as Envelope<{ paidBy: unknown; maxUploadBytes: number }>;
    // The test user has no employee.
    expect(defaults.data).toEqual({ paidBy: null, maxUploadBytes: config.storage.maxUploadBytes });
  });
});

describe('permissions and module flag', () => {
  it('enforces view, manage and correct separately', async () => {
    const operation = await createOperation(
      operationBody(await createOrder((await createCustomer()).id)),
    );

    const viewer = await apiAs(
      app,
      await createUser(container, {
        departmentCode: await createDepartmentWith(container, ['operations.view']),
      }),
    );
    await viewer.get(`/api/v1/operations/${operation.id}`).expect(200);
    await viewer
      .download(
        `/api/v1/operations/${operation.id}/documents/${operation.documents[0]?.id ?? ''}/content`,
      )
      .expect(200);
    await postOperation(operationBody(operation.order.id), [invoice()], viewer).expect(403);
    await viewer
      .multipart(`/api/v1/operations/${operation.id}/corrections`, {
        fields: { correction: JSON.stringify({ version: 1, reason: 'x', amountDjf: '1' }) },
      })
      .expect(403);

    const manager = await apiAs(
      app,
      await createUser(container, {
        departmentCode: await createDepartmentWith(container, ['operations.manage']),
      }),
    );
    await manager.get('/api/v1/operations').expect(403);
    await postOperation(operationBody(operation.order.id), [invoice()], manager).expect(201);
    await manager
      .multipart(`/api/v1/operations/${operation.id}/corrections`, {
        fields: { correction: JSON.stringify({ version: 1, reason: 'x', amountDjf: '1' }) },
      })
      .expect(403);

    // A document of another operation is not found under this one.
    const other = await createOperation(operationBody(operation.order.id));
    await admin
      .download(
        `/api/v1/operations/${operation.id}/documents/${other.documents[0]?.id ?? ''}/content`,
      )
      .expect(404);
  });

  it('answers 404 while the operations module is switched off', async () => {
    const off = createTestContext({ ENABLED_MODULES: 'identity,master-data,orders' });
    try {
      const client = await apiAs(off.app, await createUser(off.container));
      await client.get('/api/v1/operations').expect(404);
    } finally {
      await off.container.dispose();
    }
  });
});

describe('database rules', () => {
  it('never deletes or rewrites operations, versions and documents', async () => {
    const operation = await createOperation(
      operationBody(await createOrder((await createCustomer()).id)),
    );
    const { prisma } = container;
    await expect(prisma.operation.delete({ where: { id: operation.id } })).rejects.toThrow(
      /never deleted|permission denied/,
    );
    await expect(
      prisma.operation.update({ where: { id: operation.id }, data: { fileNumber: 'ZZ-999999' } }),
    ).rejects.toThrow();
    await expect(
      prisma.operationVersion.updateMany({
        where: { operationId: operation.id },
        data: { reason: 'rewritten' },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.operationDocument.deleteMany({ where: { operationId: operation.id } }),
    ).rejects.toThrow();
    // An amount change without a new version is refused at commit.
    await expect(
      prisma.operation.update({
        where: { id: operation.id },
        data: { amountDjf: '1', amountUsd: '0.0056', version: 2 },
      }),
    ).rejects.toThrow(/latest version/);
    // A wrong USD amount is refused.
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.operation.update({
          where: { id: operation.id },
          data: { amountDjf: '177', amountUsd: '2', version: 2 },
        });
      }),
    ).rejects.toThrow(/operations_amount_usd_chk/);
  });
});
