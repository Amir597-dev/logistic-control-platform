import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  type ApiClient,
  apiAs,
  createDepartmentWith,
  createTestContext,
  createUser,
  type TestFile,
  WITH_FINANCE,
} from './helpers.js';

/**
 * Phase 9 file upload security (spec 7.6, 11 "File upload", ADR 0011): PDF
 * only, a size limit set by the environment (1 MB here so the boundary is
 * cheap to test), signature bytes rather than the declared type or name,
 * random storage keys, and downloads that need the permission and cannot run
 * in the application's origin. Dates are in 2012.
 */
const LIMIT_MB = 1;
const LIMIT = LIMIT_MB * 1024 * 1024;
const { app, container, config } = createTestContext({
  ...WITH_FINANCE,
  STORAGE_MAX_UPLOAD_MB: String(LIMIT_MB),
});

interface Envelope<T> {
  data: T;
}
interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
interface OperationDto {
  id: string;
  documents: { id: string; fileName: string; category: string }[];
}

let admin: ApiClient;
let orderId: string;
let customerId: string;
let employeeId: string;
let expenseTypeId: string;

/** A PDF of exactly `size` bytes. */
function pdfOfSize(size: number): Buffer {
  const head = Buffer.from(`%PDF-1.7\n% ${randomUUID()}\n`);
  const tail = Buffer.from('\n%%EOF\n');
  return Buffer.concat([head, Buffer.alloc(size - head.length - tail.length, 0x20), tail]);
}
const smallPdf = () => pdfOfSize(256);

function operationJson(): string {
  return JSON.stringify({
    orderId,
    operationType: 'DIRECT_SHIPMENT',
    operationDate: '2012-02-05',
    expenseTypeId,
    paidByEmployeeId: employeeId,
    amountDjf: '1770',
  });
}

function postOperation(files: TestFile[], client: ApiClient = admin) {
  return client.multipart('/api/v1/operations', { fields: { operation: operationJson() }, files });
}

function listFiles(root: string): string[] {
  return readdirSync(root).flatMap((entry) => {
    const full = path.join(root, entry);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

beforeAll(async () => {
  admin = await apiAs(app, await createUser(container));
  const suffix = randomUUID().slice(0, 6);
  customerId = (
    (
      await admin
        .post('/api/v1/customers', {
          customerName: 'Upload Check',
          companyName: `Upload Check ${suffix}`,
          initials: `U${randomUUID()
            .replace(/[^a-f]/g, '')
            .slice(0, 3)
            .toUpperCase()
            .padEnd(3, 'Q')}`,
          registrationDate: '2012-01-01',
        })
        .expect(201)
    ).body as Envelope<{ id: string }>
  ).data.id;
  const agentId = (
    (await admin.post('/api/v1/agents', { name: `Upload Agent ${suffix}` }).expect(201))
      .body as Envelope<{ id: string }>
  ).data.id;
  const department = await container.prisma.department.findFirstOrThrow({
    where: { code: 'OPERATION' },
  });
  employeeId = (
    (
      await admin
        .post('/api/v1/employees', {
          fullName: 'Upload Clerk',
          hiredDate: '2011-01-01',
          departmentId: department.id,
        })
        .expect(201)
    ).body as Envelope<{ id: string }>
  ).data.id;
  expenseTypeId = (
    (await admin.post('/api/v1/expense-types', { name: `Upload Fees ${suffix}` }).expect(201))
      .body as Envelope<{ id: string }>
  ).data.id;
  await admin
    .post('/api/v1/exchange-rates', {
      currency: 'DJF',
      unitsPerUsd: '177',
      effectiveDate: '2012-01-01',
    })
    .expect(201);
  orderId = (
    (
      await admin
        .post('/api/v1/orders', {
          orderNumber: `BL-UP-${randomUUID().slice(0, 8).toUpperCase()}`,
          orderDate: '2012-02-01',
          customerId,
          agentId,
          goodsDescription: 'Bulk cement',
          shipmentType: 'BULK',
          bulk: { quantity: '10', quantityUnit: 'MT', weightTons: '10' },
        })
        .expect(201)
    ).body as Envelope<{ id: string }>
  ).data.id;
});

afterAll(async () => {
  await container.dispose();
});

describe('size limit (spec 11: 10 MB default, configurable)', () => {
  it('accepts a PDF of exactly the limit and refuses one byte more without storing anything', async () => {
    // Defect D-001: a file of exactly the limit used to be refused.
    await postOperation([{ field: 'invoiceAttachment', content: pdfOfSize(LIMIT) }]).expect(201);
    const before = await container.prisma.operation.count({ where: { orderId } });
    const response = await postOperation([
      { field: 'invoiceAttachment', content: pdfOfSize(LIMIT + 1) },
    ]);
    expect([413, 422]).toContain(response.status);
    expect(JSON.stringify(response.body)).toMatch(/1 MB/);
    expect(await container.prisma.operation.count({ where: { orderId } })).toBe(before);
  });

  it('refuses an empty file', async () => {
    const response = await postOperation([
      { field: 'invoiceAttachment', content: Buffer.alloc(0) },
    ]).expect(422);
    expect((response.body as ErrorBody).error.fields?.invoiceAttachment).toBeDefined();
  });
});

describe('content checks (spec 7.6: the declared type and name are not trusted)', () => {
  const cases: [string, TestFile][] = [
    [
      'an HTML page named .pdf and declared as PDF',
      {
        field: 'invoiceAttachment',
        content: Buffer.from('<html><script>alert(1)</script></html>'),
        fileName: 'invoice.pdf',
      },
    ],
    [
      'a Windows executable named .pdf',
      {
        field: 'invoiceAttachment',
        content: Buffer.from('MZ\x90\x00\x03'),
        fileName: 'invoice.pdf',
      },
    ],
    [
      'a PNG image declared as PDF',
      {
        field: 'invoiceAttachment',
        content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        fileName: 'scan.pdf',
      },
    ],
    [
      'a real PDF declared as an image',
      {
        field: 'invoiceAttachment',
        content: smallPdf(),
        contentType: 'image/png',
        fileName: 'x.png',
      },
    ],
    [
      'a ZIP archive declared as PDF',
      { field: 'invoiceAttachment', content: Buffer.from('PK\x03\x04rest'), fileName: 'docs.pdf' },
    ],
  ];

  for (const [name, file] of cases) {
    it(`refuses ${name}`, async () => {
      const response = await postOperation([file]).expect(422);
      expect((response.body as ErrorBody).error.fields?.invoiceAttachment).toBeDefined();
    });
  }

  it('refuses an unknown file field and a second file in the same field (defect D-002)', async () => {
    const before = await container.prisma.operation.count({ where: { orderId } });
    for (const files of [
      [
        { field: 'invoiceAttachment', content: smallPdf() },
        { field: 'script', content: smallPdf() },
      ],
      [
        { field: 'invoiceAttachment', content: smallPdf() },
        { field: 'invoiceAttachment', content: smallPdf() },
      ],
    ]) {
      const response = await postOperation(files).expect(422);
      expect(Object.values((response.body as ErrorBody).error.fields ?? {})).toEqual([
        expect.stringMatching(/not accepted|one file per document/),
      ]);
    }
    expect(await container.prisma.operation.count({ where: { orderId } })).toBe(before);
  });

  it('refuses a body that is not multipart', async () => {
    await admin.post('/api/v1/operations', { operation: operationJson() }).expect(415);
  });

  it('applies the same checks to finance attachments', async () => {
    const expense = (file: TestFile) =>
      admin.multipart('/api/v1/finance/expenses', {
        fields: {
          expense: JSON.stringify({
            accountType: 'CUSTOMER',
            accountId: customerId,
            transactionDate: '2012-02-07',
            paymentMethod: 'CASH',
            currency: 'USD',
            amount: '5',
            expenseScope: 'OTHER',
            expenseTypeId,
            reason: 'Upload check',
          }),
        },
        files: [file],
      });
    await expense({ field: 'attachment', content: Buffer.from('GIF89a') }).expect(422);
    const big = await expense({ field: 'attachment', content: pdfOfSize(LIMIT + 1) });
    expect([413, 422]).toContain(big.status);
    await expense({ field: 'attachment', content: smallPdf() }).expect(201);
  });
});

describe('storage and download (spec 7.6: private storage, authorized download)', () => {
  let operation: OperationDto;
  const hostileName = '..\\..\\..\\etc/passwd"; filename=evil.html\r\nX-Injected: 1.pdf';

  beforeAll(async () => {
    operation = (
      (
        await postOperation([
          { field: 'invoiceAttachment', content: smallPdf(), fileName: hostileName },
        ]).expect(201)
      ).body as Envelope<OperationDto>
    ).data;
  });

  it('stores files under random keys inside the storage root, never under the uploaded name', () => {
    const root = config.storage.provider === 'local' ? config.storage.root : '';
    const files = listFiles(root);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(path.resolve(file).startsWith(path.resolve(root))).toBe(true);
      expect(path.basename(file)).not.toMatch(/passwd|evil|invoice/i);
    }
    // Every stored file is a PDF.
    for (const file of files) expect(readFileSync(file).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('downloads as an attachment with safe headers, whatever the uploaded name', async () => {
    const document = operation.documents[0];
    const response = await admin
      .download(`/api/v1/operations/${operation.id}/documents/${document?.id ?? ''}/content`)
      .expect(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toMatch(/sandbox/);
    expect(response.headers['x-injected']).toBeUndefined();
    // Exactly one quoted ASCII name and one percent-encoded name: the uploaded
    // name cannot close the quotes, add parameters or start a new header line.
    const disposition = String(response.headers['content-disposition']);
    expect(disposition).toMatch(
      /^attachment; filename="[^"\\\r\n]*"; filename\*=UTF-8''[A-Za-z0-9%._~!-]+$/,
    );
    expect(disposition).not.toMatch(/\.\.[\\/]/);
  });

  it('needs operations.view to download, and answers 404 for a document of another operation', async () => {
    const document = operation.documents[0];
    const url = `/api/v1/operations/${operation.id}/documents/${document?.id ?? ''}/content`;
    const outsider = await apiAs(
      app,
      await createUser(container, {
        departmentCode: await createDepartmentWith(container, ['orders.view']),
      }),
    );
    await outsider.download(url).expect(403);

    const other = (
      (await postOperation([{ field: 'invoiceAttachment', content: smallPdf() }]).expect(201))
        .body as Envelope<OperationDto>
    ).data;
    await admin
      .download(`/api/v1/operations/${other.id}/documents/${document?.id ?? ''}/content`)
      .expect(404);
  });
});
