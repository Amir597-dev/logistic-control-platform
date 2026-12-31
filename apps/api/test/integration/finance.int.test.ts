import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { businessToday } from '../../src/lib/dates.js';
import {
  type ApiClient,
  apiAs,
  createDepartmentWith,
  createTestContext,
  createUser,
  type TestFile,
  WITH_FINANCE,
} from './helpers.js';

const { app, container } = createTestContext(WITH_FINANCE);
let admin: ApiClient;
let today: string;

/** Rates of this file are dated in 2006, so other test files never change them. */
const RATE_DATE = '2006-01-01';
const LATER_RATE_DATE = '2006-03-01';
const TX_DATE = '2006-01-20';
const LATER_TX_DATE = '2006-03-10';
const ORDER_DATE = '2025-06-02';

interface Envelope<T> {
  data: T;
  meta: { requestId: string; page?: number; pageSize?: number; total?: number };
}
interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
interface EntryDto {
  id: string;
  number: string;
  kind: string;
  typeLabel: string;
  direction: string;
  account: { accountType: string; id: string };
  transactionDate: string;
  currency: string;
  amount: string;
  unitsPerUsd: string;
  amountUsd: string;
  signedUsd: string;
  reference: string | null;
  status: string;
  automatic: boolean;
  rate: { exchangeRateId: string | null; unitsPerUsd: string; effectiveDate: string | null };
  balance: { before: string; after: string };
  document: { fileName: string; contentType: string } | null;
  reverses: { id: string; number: string; typeLabel: string } | null;
  reversal: { number: string; reason: string } | null;
  reversible: boolean;
  notReversibleReason: string | null;
  invoicePayment: { invoiceId: string; number: string } | null;
  operation: { id: string; version: number | null } | null;
  accountBalanceUsd: string;
}
interface AccountDto {
  id: string;
  balanceUsd: string;
}
interface InvoiceDto {
  id: string;
  number: string;
  status: string;
  totalUsd: string;
  paidUsd: string;
  outstandingUsd: string;
  creditUsd: string;
  version: number;
  lines: { lineNumber: number; amountUsd: string; source: string }[];
  costSummary: { source: string; amountUsd: string }[];
  payments: {
    number: string;
    amountUsd: string;
    status: string;
    ledgerEntry: { id: string; number: string };
  }[];
}
interface DraftDto {
  lines: {
    description: string;
    quantity: string;
    unitPriceUsd: string;
    amountUsd: string;
    orderChargeId: string | null;
    operation: { id: string } | null;
  }[];
  existingInvoices: { number: string }[];
}
interface OrderDto {
  id: string;
  version: number;
  orderNumber: string;
  orderDate: string;
  agent: { id: string };
  goodsDescription: string;
  charges: { lines: { kind: string; amountUsd: string }[]; totalUsd: string };
}

let customerId: string;
let otherCustomerId: string;
let agentId: string;
let employeeId: string;
let expenseTypeId: string;

const pdf = (): TestFile => ({
  field: 'attachment',
  content: Buffer.from(`%PDF-1.7\n% ${randomUUID()}\n%%EOF\n`),
  fileName: 'invoice-port-clearance.pdf',
});
const png = (): TestFile => ({
  field: 'attachment',
  content: Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(randomUUID()),
  ]),
  fileName: 'receipt.png',
  contentType: 'image/png',
});

async function createCustomer(): Promise<string> {
  const response = await admin
    .post('/api/v1/customers', {
      customerName: 'Hana Bekele',
      companyName: `Finance Imports ${randomUUID().slice(0, 8)}`,
      registrationDate: today,
    })
    .expect(201);
  return (response.body as Envelope<{ id: string }>).data.id;
}

async function createOrder(customer = customerId, planned20ft = 2): Promise<OrderDto> {
  const response = await admin
    .post('/api/v1/orders', {
      orderNumber: `BL-FIN-${randomUUID().slice(0, 8).toUpperCase()}`,
      orderDate: ORDER_DATE,
      customerId: customer,
      agentId,
      goodsDescription: 'Fertilizer',
      category: 'IMPORT',
      shipmentType: 'CONTAINER',
      containerPlan: { planned20ft, planned40ft: 0 },
      containers: [],
    })
    .expect(201);
  return (response.body as Envelope<OrderDto>).data;
}

async function postOperation(
  orderId: string,
  amountDjf = '17700',
): Promise<{ id: string; fileNumber: string }> {
  const response = await admin
    .multipart('/api/v1/operations', {
      fields: {
        operation: JSON.stringify({
          orderId,
          operationType: 'FREE_ZONE_SHIPMENT',
          operationDate: TX_DATE,
          expenseTypeId,
          paidByEmployeeId: employeeId,
          supplierReference: 'SUP-1001',
          quantity: '1',
          unitCostDjf: amountDjf,
        }),
      },
      files: [{ field: 'invoiceAttachment', content: pdf().content }],
    })
    .expect(201);
  return (response.body as Envelope<{ id: string; fileNumber: string }>).data;
}

function deposit(
  body: Record<string, unknown>,
  options: { files?: TestFile[]; key?: string; client?: ApiClient } = {},
) {
  return (options.client ?? admin).multipart('/api/v1/finance/deposits', {
    fields: {
      deposit: JSON.stringify({
        accountType: 'CUSTOMER',
        accountId: customerId,
        transactionDate: TX_DATE,
        paymentMethod: 'BANK',
        currency: 'ETB',
        amount: '154250',
        bankReference: 'TRX-84519',
        remarks: 'Advance deposit for logistics services',
        ...body,
      }),
    },
    files: options.files ?? [],
    headers: options.key ? { 'Idempotency-Key': options.key } : {},
  });
}

function expense(body: Record<string, unknown>, files: TestFile[] = [pdf()]) {
  return admin.multipart('/api/v1/finance/expenses', {
    fields: {
      expense: JSON.stringify({
        accountType: 'CUSTOMER',
        accountId: customerId,
        transactionDate: TX_DATE,
        paymentMethod: 'CASH',
        currency: 'DJF',
        amount: '88500',
        expenseScope: 'OTHER',
        expenseTypeId,
        reason: 'Port clearance fee paid at PK12',
        ...body,
      }),
    },
    files,
  });
}

function reverse(entry: EntryDto, body: Record<string, unknown> = {}, client: ApiClient = admin) {
  return client.multipart(`/api/v1/finance/ledger/${entry.id}/reversal`, {
    fields: {
      reversal: JSON.stringify({
        reason: 'WRONG_ACCOUNT',
        explanation: 'Recorded against the wrong account',
        reversalDate: entry.transactionDate,
        confirmation: entry.number,
        ...body,
      }),
    },
  });
}

async function entry(id: string): Promise<EntryDto> {
  return ((await admin.get(`/api/v1/finance/ledger/${id}`).expect(200)).body as Envelope<EntryDto>)
    .data;
}

async function ledger(query: string): Promise<EntryDto[]> {
  return (
    (await admin.get(`/api/v1/finance/ledger?pageSize=100&${query}`).expect(200)).body as Envelope<
      EntryDto[]
    >
  ).data;
}

async function balance(accountType: 'CUSTOMER' | 'EMPLOYEE', id: string): Promise<string> {
  return (
    (await admin.get(`/api/v1/finance/accounts/${accountType}/${id}`).expect(200))
      .body as Envelope<AccountDto>
  ).data.balanceUsd;
}

/** Sum of the signed USD values of entries, as decimal strings with 4 places. */
function sumSigned(entries: readonly EntryDto[]): string {
  const units = entries.reduce(
    (total, item) => total + BigInt(item.signedUsd.replace('.', '')),
    0n,
  );
  const negative = units < 0n;
  const text = String(negative ? -units : units).padStart(5, '0');
  return `${negative ? '-' : ''}${text.slice(0, -4)}.${text.slice(-4)}`;
}

beforeAll(async () => {
  admin = await apiAs(app, await createUser(container));
  today = businessToday(container.clock);
  customerId = await createCustomer();
  otherCustomerId = await createCustomer();
  agentId = (
    (
      await admin
        .post('/api/v1/agents', { name: `Finance Agent ${randomUUID().slice(0, 8)}` })
        .expect(201)
    ).body as Envelope<{ id: string }>
  ).data.id;
  for (const [currency, unitsPerUsd] of [
    ['ETB', '154.25'],
    ['DJF', '177'],
  ] as const) {
    await admin
      .post('/api/v1/exchange-rates', { currency, unitsPerUsd, effectiveDate: RATE_DATE })
      .expect(201);
  }
  const department = await container.prisma.department.findFirstOrThrow({
    where: { code: 'FINANCE' },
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
  expenseTypeId = (
    (
      await admin
        .post('/api/v1/expense-types', { name: `Port Clearance ${randomUUID().slice(0, 6)}` })
        .expect(201)
    ).body as Envelope<{ id: string }>
  ).data.id;
});

afterAll(async () => {
  await container.dispose();
});

describe('module flag and permissions (FIN 09)', () => {
  it('answers 404 while the module is switched off, and posts nothing by hand', async () => {
    const disabled = createTestContext({
      ENABLED_MODULES: 'identity,master-data,orders,operations,waybills',
    });
    try {
      const client = await apiAs(disabled.app, await createUser(disabled.container));
      await client.get('/api/v1/finance/ledger').expect(404);
      await client.get('/api/v1/invoices').expect(404);
    } finally {
      await disabled.container.dispose();
    }
  });

  it('checks view, post, reverse and invoice permissions separately', async () => {
    const viewer = await apiAs(
      app,
      await createUser(container, {
        departmentCode: await createDepartmentWith(container, ['finance.view']),
      }),
    );
    await viewer.get('/api/v1/finance/ledger').expect(200);
    await deposit({}, { client: viewer }).expect(403);
    await viewer.get('/api/v1/invoices').expect(403);

    const poster = await apiAs(
      app,
      await createUser(container, {
        departmentCode: await createDepartmentWith(container, ['finance.view', 'finance.post']),
      }),
    );
    const posted = ((await deposit({}, { client: poster }).expect(201)).body as Envelope<EntryDto>)
      .data;
    await reverse(posted, {}, poster).expect(403);
    await reverse(posted).expect(200);
  });
});

describe('deposits (client "Deposit" menu; FIN 02, FIN 03, FIN 11)', () => {
  it('posts a customer deposit in ETB with its rate snapshot and balance effect', async () => {
    const before = await balance('CUSTOMER', customerId);
    const created = ((await deposit({}).expect(201)).body as Envelope<EntryDto>).data;
    expect(created.number).toMatch(/^FTX-\d{6}$/);
    expect(created).toMatchObject({
      kind: 'DEPOSIT',
      typeLabel: 'Customer Deposit',
      direction: 'CREDIT',
      currency: 'ETB',
      amount: '154250.0000',
      unitsPerUsd: '154.25000000',
      amountUsd: '1000.0000',
      signedUsd: '1000.0000',
      reference: 'Bank TRX-84519',
      status: 'POSTED',
      automatic: false,
      reversible: true,
    });
    expect(created.rate.effectiveDate).toBe(RATE_DATE);
    expect(created.balance.before).toBe(before);
    expect(Number(created.balance.after) - Number(before)).toBeCloseTo(1000, 4);

    // A later rate does not change a posted entry (FIN 03).
    await admin
      .post('/api/v1/exchange-rates', {
        currency: 'ETB',
        unitsPerUsd: '160',
        effectiveDate: LATER_RATE_DATE,
      })
      .expect(201);
    const again = await entry(created.id);
    expect(again.unitsPerUsd).toBe('154.25000000');
    expect(again.amountUsd).toBe('1000.0000');
    const later = (
      (await deposit({ transactionDate: LATER_TX_DATE, amount: '16000' }).expect(201))
        .body as Envelope<EntryDto>
    ).data;
    expect(later.amountUsd).toBe('100.0000');
  });

  it('posts an employee deposit in USD cash with a PNG receipt', async () => {
    const created = (
      (
        await deposit(
          {
            accountType: 'EMPLOYEE',
            accountId: employeeId,
            paymentMethod: 'CASH',
            currency: 'USD',
            amount: '600',
            bankReference: null,
            remarks: 'Cash advance for port fees',
          },
          { files: [png()] },
        ).expect(201)
      ).body as Envelope<EntryDto>
    ).data;
    expect(created).toMatchObject({
      typeLabel: 'Employee Deposit',
      amountUsd: '600.0000',
      unitsPerUsd: '1.00000000',
      reference: 'Cash receipt',
    });
    expect(created.rate.exchangeRateId).toBeNull();
    expect(created.document).toMatchObject({ fileName: 'receipt.png', contentType: 'image/png' });
    const file = await admin
      .download(`/api/v1/finance/ledger/${created.id}/document/content`)
      .expect(200);
    expect((file.body as Buffer).subarray(0, 4).toString('hex')).toBe('89504e47');
  });

  it('refuses a bank deposit without reference, a future date and a declared type that lies', async () => {
    const noReference = await deposit({ bankReference: null }).expect(422);
    expect((noReference.body as ErrorBody).error.fields?.bankReference).toMatch(/bank reference/);
    const future = await deposit({ transactionDate: '2999-01-01' }).expect(422);
    expect((future.body as ErrorBody).error.fields?.transactionDate).toMatch(/future/);
    const fake = await deposit(
      {},
      {
        files: [
          { field: 'attachment', content: Buffer.from('not a png'), contentType: 'image/png' },
        ],
      },
    ).expect(422);
    expect((fake.body as ErrorBody).error.fields?.attachment).toMatch(/PDF, JPG or PNG/);
  });

  it('replays a deposit with the same Idempotency-Key and refuses the key for other content', async () => {
    const key = `deposit-${randomUUID()}`;
    const first = await deposit({ amount: '1542.5' }, { key }).expect(201);
    const second = await deposit({ amount: '1542.5' }, { key }).expect(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect((second.body as Envelope<EntryDto>).data.id).toBe(
      (first.body as Envelope<EntryDto>).data.id,
    );
    await deposit({ amount: '99' }, { key }).expect(409);
  });
});

describe('expenses (client "Customer / Employee Expense")', () => {
  it('requires the PDF invoice, the order of the same customer and an operation of that order', async () => {
    const missing = await expense({}, []).expect(422);
    expect((missing.body as ErrorBody).error.fields?.attachment).toMatch(/PDF invoice/);
    await expense({}, [png()]).expect(422);
    const foreign = await createOrder(otherCustomerId);
    const wrongOrder = await expense({ expenseScope: 'ORDER', orderId: foreign.id }).expect(422);
    expect((wrongOrder.body as ErrorBody).error.fields?.orderId).toMatch(/another customer/);
    const order = await createOrder();
    const foreignOperation = await postOperation(foreign.id);
    const wrongOperation = await expense({
      expenseScope: 'ORDER',
      orderId: order.id,
      operationId: foreignOperation.id,
    }).expect(422);
    expect((wrongOperation.body as ErrorBody).error.fields?.operationId).toMatch(
      /operation of order/,
    );
  });

  it('posts an order-related customer expense in DJF as a debit', async () => {
    const order = await createOrder();
    const operation = await postOperation(order.id);
    const before = await balance('CUSTOMER', customerId);
    const created = (
      (
        await expense({
          expenseScope: 'ORDER',
          orderId: order.id,
          operationId: operation.id,
        }).expect(201)
      ).body as Envelope<EntryDto>
    ).data;
    expect(created).toMatchObject({
      typeLabel: 'Customer Expense',
      direction: 'DEBIT',
      amount: '88500.0000',
      amountUsd: '500.0000',
      signedUsd: '-500.0000',
      reference: `${order.orderNumber} / ${operation.fileNumber}`,
    });
    expect(created.document?.contentType).toBe('application/pdf');
    expect(await balance('CUSTOMER', customerId)).toBe((Number(before) - 500).toFixed(4));
  });
});

describe('ledger filters', () => {
  it('lists the entries in any of the chosen currencies', async () => {
    const idOf = async (request: ReturnType<typeof deposit>) =>
      ((await request.expect(201)).body as Envelope<EntryDto>).data.id;
    const etb = await idOf(deposit({ currency: 'ETB', amount: '1000' }));
    const djf = await idOf(expense({ currency: 'DJF', amount: '1000' }));
    const usd = await idOf(deposit({ currency: 'USD', amount: '10' }));
    const created = async (currency: string) =>
      (await ledger(`customerId=${customerId}&currency=${currency}`))
        .map((item) => item.id)
        .filter((id) => [etb, djf, usd].includes(id))
        .sort();
    expect(await created('ETB')).toEqual([etb]);
    expect(await created('ETB,DJF')).toEqual([etb, djf].sort());
    await admin.get('/api/v1/finance/ledger?currency=ETB,EUR').expect(422);
  });
});

describe('automatic postings (ADR 0009)', () => {
  it('posts the order charges to the customer and moves them when the customer changes', async () => {
    const order = await createOrder(customerId, 2);
    const charges = await ledger(`orderId=${order.id}&kind=ORDER_CHARGE`);
    expect(charges).toHaveLength(order.charges.lines.length);
    expect(charges.every((item) => item.account.id === customerId && item.automatic)).toBe(true);
    expect(sumSigned(charges)).toBe(`-${order.charges.totalUsd}`);
    expect(charges.map((item) => item.typeLabel).sort()).toEqual(['File Cost', 'Service Charge']);
    expect((await entry(charges[0]?.id ?? '')).reversible).toBe(false);
    const refused = await reverse(charges[0] as EntryDto).expect(409);
    expect((refused.body as ErrorBody).error.message).toMatch(/follow their order/);

    // Customer changed while Pending: the lines move to the new customer.
    await admin
      .put(`/api/v1/orders/${order.id}`, {
        version: order.version,
        orderNumber: order.orderNumber,
        orderDate: order.orderDate,
        customerId: otherCustomerId,
        agentId,
        goodsDescription: order.goodsDescription,
        category: 'IMPORT',
        shipmentType: 'CONTAINER',
        containerPlan: { planned20ft: 3, planned40ft: 0 },
        containers: [],
      })
      .expect(200);
    const after = await ledger(`orderId=${order.id}`);
    const reversals = after.filter((item) => item.kind === 'REVERSAL');
    expect(reversals).toHaveLength(charges.length);
    expect(reversals.every((item) => item.account.id === customerId && item.automatic)).toBe(true);
    expect(sumSigned(after.filter((item) => item.account.id === customerId))).toBe('0.0000');
    const moved = after.filter((item) => item.kind === 'ORDER_CHARGE' && item.status === 'POSTED');
    expect(moved.every((item) => item.account.id === otherCustomerId)).toBe(true);
    const updated = (
      (await admin.get(`/api/v1/orders/${order.id}`).expect(200)).body as Envelope<OrderDto>
    ).data;
    expect(sumSigned(moved)).toBe(`-${updated.charges.totalUsd}`);
  });

  it('posts an operation to the customer and the Paid-by employee and corrections as adjustments', async () => {
    const order = await createOrder();
    const employeeBefore = await balance('EMPLOYEE', employeeId);
    const operation = await postOperation(order.id, '17700');
    const posted = await ledger(`orderId=${order.id}&kind=OPERATION_EXPENSE`);
    expect(posted).toHaveLength(2);
    expect(posted.map((item) => item.account.accountType).sort()).toEqual(['CUSTOMER', 'EMPLOYEE']);
    expect(
      posted.every((item) => item.amount === '17700.0000' && item.amountUsd === '100.0000'),
    ).toBe(true);
    expect(await balance('EMPLOYEE', employeeId)).toBe((Number(employeeBefore) - 100).toFixed(4));

    await admin
      .multipart(`/api/v1/operations/${operation.id}/corrections`, {
        fields: {
          correction: JSON.stringify({
            version: 1,
            reason: 'Wrong amount',
            supplierReference: 'SUP-1001',
            quantity: '1',
            unitCostDjf: '21240',
          }),
        },
      })
      .expect(200);
    const adjustments = await ledger(`orderId=${order.id}&kind=OPERATION_ADJUSTMENT`);
    expect(adjustments).toHaveLength(2);
    expect(
      adjustments.every(
        (item) =>
          item.direction === 'DEBIT' && item.amount === '3540.0000' && item.amountUsd === '20.0000',
      ),
    ).toBe(true);
    expect(await balance('EMPLOYEE', employeeId)).toBe((Number(employeeBefore) - 120).toFixed(4));

    // A correction back down credits the difference.
    await admin
      .multipart(`/api/v1/operations/${operation.id}/corrections`, {
        fields: {
          correction: JSON.stringify({
            version: 2,
            reason: 'Back to quote',
            supplierReference: 'SUP-1001',
            quantity: '1',
            unitCostDjf: '8850',
          }),
        },
      })
      .expect(200);
    expect(await balance('EMPLOYEE', employeeId)).toBe((Number(employeeBefore) - 50).toFixed(4));
    const detail = await entry(posted[0]?.id ?? '');
    expect(detail.notReversibleReason).toMatch(/Correct operation/);
  });
});

describe('reversals (FIN 08)', () => {
  it('reverses a deposit once, keeps both entries and restores the balance', async () => {
    const posted = ((await deposit({ amount: '30850' }).expect(201)).body as Envelope<EntryDto>)
      .data;
    const before = await balance('CUSTOMER', customerId);
    const wrong = await reverse(posted, { confirmation: 'FTX-999999' }).expect(422);
    expect((wrong.body as ErrorBody).error.fields?.confirmation).toMatch(posted.number);
    const early = await reverse(posted, { reversalDate: '2006-01-01' }).expect(422);
    expect((early.body as ErrorBody).error.fields?.reversalDate).toMatch(/before the transaction/);

    const reversed = ((await reverse(posted).expect(200)).body as Envelope<EntryDto>).data;
    expect(reversed.status).toBe('REVERSED');
    expect(reversed.reversal?.reason).toBe('WRONG_ACCOUNT');
    const reversal = (await ledger(`search=${reversed.reversal?.number ?? ''}`))[0];
    expect(reversal).toMatchObject({
      kind: 'REVERSAL',
      typeLabel: 'Customer Deposit Reversal',
      direction: 'DEBIT',
      amountUsd: posted.amountUsd,
      reference: `Reverses ${posted.number}`,
    });
    expect(await balance('CUSTOMER', customerId)).toBe(
      (Number(before) - Number(posted.amountUsd)).toFixed(4),
    );
    await reverse(posted).expect(409);
    await reverse(reversal as EntryDto).expect(409);
  });

  it('serialises two reversals of the same entry', async () => {
    const posted = ((await deposit({ amount: '1000' }).expect(201)).body as Envelope<EntryDto>)
      .data;
    const results = await Promise.all([reverse(posted), reverse(posted)]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
  });
});

describe('invoices and payments (FIN 06, FIN 07)', () => {
  it('prefills from the order, issues without changing the balance and takes partial, full and over-payments', async () => {
    const order = await createOrder(customerId, 2);
    await postOperation(order.id, '35400');
    const draft = (
      (await admin.get(`/api/v1/invoices/draft?orderId=${order.id}`).expect(200))
        .body as Envelope<DraftDto>
    ).data;
    expect(draft.lines.length).toBe(order.charges.lines.length + 1);
    expect(draft.existingInvoices).toHaveLength(0);
    const before = await balance('CUSTOMER', customerId);

    const issued = (
      (
        await admin
          .post('/api/v1/invoices', {
            customerId,
            orderId: order.id,
            issueDate: TX_DATE,
            lines: [
              ...draft.lines.map((line) => ({
                description: line.description,
                quantity: line.quantity,
                unitPriceUsd: line.unitPriceUsd,
                orderChargeId: line.orderChargeId,
                operationId: line.operation?.id ?? null,
              })),
              { description: 'Freezone handling', quantity: '1', unitPriceUsd: '120' },
            ],
          })
          .expect(201)
      ).body as Envelope<InvoiceDto>
    ).data;
    expect(issued.number).toMatch(/^INV-\d{6}$/);
    expect(issued.status).toBe('ISSUED');
    const expectedTotal =
      draft.lines.reduce((total, line) => total + Number(line.amountUsd), 0) + 120;
    expect(issued.totalUsd).toBe(expectedTotal.toFixed(4));
    expect(issued.costSummary.map((item) => item.source)).toEqual([
      'FILE_COST',
      'SERVICE_CHARGE',
      'OPERATION',
      'OTHER',
    ]);
    expect(await balance('CUSTOMER', customerId)).toBe(before);
    const second = (
      (await admin.get(`/api/v1/invoices/draft?orderId=${order.id}`).expect(200))
        .body as Envelope<DraftDto>
    ).data;
    expect(second.existingInvoices.map((item) => item.number)).toEqual([issued.number]);

    const pay = (body: Record<string, unknown>) =>
      admin.multipart(`/api/v1/invoices/${issued.id}/payments`, {
        fields: {
          payment: JSON.stringify({
            paymentDate: TX_DATE,
            paymentMethod: 'BANK',
            currency: 'USD',
            amount: '100',
            bankReference: 'TRX-99128',
            ...body,
          }),
        },
      });
    const early = await pay({ paymentDate: '2006-01-02' }).expect(422);
    expect((early.body as ErrorBody).error.fields?.paymentDate).toMatch(/before the invoice/);

    const partial = (
      (await pay({ currency: 'ETB', amount: '15425' }).expect(201)).body as Envelope<InvoiceDto>
    ).data;
    expect(partial).toMatchObject({ status: 'PARTIALLY_PAID', paidUsd: '100.0000' });
    expect(partial.payments[0]?.number).toMatch(/^PMT-\d{6}$/);
    expect(await balance('CUSTOMER', customerId)).toBe((Number(before) + 100).toFixed(4));

    const cancelBlocked = await admin
      .post(`/api/v1/invoices/${issued.id}/cancellation`, {
        version: partial.version,
        reason: 'Wrong order',
        confirmation: issued.number,
      })
      .expect(409);
    expect((cancelBlocked.body as ErrorBody).error.message).toMatch(/Reverse its payments/);

    // Overpayment: the invoice is Paid and the excess stays on the balance (ADR 0009).
    const overpaid = (
      (await pay({ amount: (expectedTotal - 100 + 50).toFixed(2) }).expect(201))
        .body as Envelope<InvoiceDto>
    ).data;
    expect(overpaid).toMatchObject({
      status: 'PAID',
      outstandingUsd: '0.0000',
      creditUsd: '50.0000',
    });
    await pay({}).expect(409);

    // Reversing a payment reopens the invoice.
    const paymentEntry = await entry(overpaid.payments[1]?.ledgerEntry.id ?? '');
    expect(paymentEntry.typeLabel).toBe('Invoice Payment');
    expect(paymentEntry.invoicePayment?.invoiceId).toBe(issued.id);
    await reverse(paymentEntry, { reason: 'WRONG_AMOUNT' }).expect(200);
    const reopened = (
      (await admin.get(`/api/v1/invoices/${issued.id}`).expect(200)).body as Envelope<InvoiceDto>
    ).data;
    expect(reopened).toMatchObject({ status: 'PARTIALLY_PAID', paidUsd: '100.0000' });
    expect(reopened.payments[1]?.status).toBe('REVERSED');

    const file = await admin.download(`/api/v1/invoices/${issued.id}/pdf`).expect(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect((file.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('cancels an invoice without payments and then refuses payments', async () => {
    const issued = (
      (
        await admin
          .post('/api/v1/invoices', {
            customerId,
            issueDate: TX_DATE,
            lines: [{ description: 'Storage', quantity: '2.5', unitPriceUsd: '33.33' }],
          })
          .expect(201)
      ).body as Envelope<InvoiceDto>
    ).data;
    expect(issued.totalUsd).toBe('83.3300'); // 2.5 × 33.33 = 83.325, half up to cents
    await admin
      .post(`/api/v1/invoices/${issued.id}/cancellation`, {
        version: issued.version,
        reason: 'Issued twice',
        confirmation: 'INV-000000',
      })
      .expect(422);
    const cancelled = (
      (
        await admin
          .post(`/api/v1/invoices/${issued.id}/cancellation`, {
            version: issued.version,
            reason: 'Issued twice',
            confirmation: issued.number,
          })
          .expect(200)
      ).body as Envelope<InvoiceDto>
    ).data;
    expect(cancelled.status).toBe('CANCELLED');
    await admin
      .multipart(`/api/v1/invoices/${issued.id}/payments`, {
        fields: {
          payment: JSON.stringify({
            paymentDate: TX_DATE,
            paymentMethod: 'CASH',
            currency: 'USD',
            amount: '10',
          }),
        },
      })
      .expect(409);
  });

  it('stores converted amounts in cents, so paying the balance shown leaves exactly zero (ADR 0013)', async () => {
    // 1000 DJF at 177 per USD is 5.649717…: stored as USD 5.65, not 5.6497.
    const converted = ((await expense({ amount: '1000' }).expect(201)).body as Envelope<EntryDto>)
      .data;
    expect(converted.amountUsd).toBe('5.6500');
    const shown = await balance('CUSTOMER', customerId);
    expect(shown).toMatch(/\.\d\d00$/);

    // Pay (or charge) exactly what is shown: the balance is then exactly zero.
    const owed = shown.startsWith('-') ? shown.slice(1) : null;
    if (owed) {
      await deposit({ currency: 'USD', amount: Number(owed).toFixed(2) }).expect(201);
    } else if (shown !== '0.0000') {
      await expense({ currency: 'USD', amount: Number(shown).toFixed(2) }).expect(201);
    }
    expect(await balance('CUSTOMER', customerId)).toBe('0.0000');
  });

  it('settles an invoice paid to the cent, and accepts prices sent back as the API wrote them', async () => {
    const issued = (
      (
        await admin
          .post('/api/v1/invoices', {
            customerId,
            issueDate: TX_DATE,
            lines: [
              { description: 'Service Charge', quantity: '1', unitPriceUsd: '530' },
              // As the draft returns an operation converted from DJF.
              { description: 'Operation', quantity: '1', unitPriceUsd: '5.6100' },
            ],
          })
          .expect(201)
      ).body as Envelope<InvoiceDto>
    ).data;
    expect(issued.totalUsd).toBe('535.6100');
    const pay = (amount: string) =>
      admin
        .multipart(`/api/v1/invoices/${issued.id}/payments`, {
          fields: {
            payment: JSON.stringify({
              paymentDate: TX_DATE,
              paymentMethod: 'CASH',
              currency: 'USD',
              amount,
            }),
          },
        })
        .expect(201);
    await pay('500');
    const partial = (
      (await admin.get(`/api/v1/invoices/${issued.id}`).expect(200)).body as Envelope<InvoiceDto>
    ).data;
    expect(partial.status).toBe('PARTIALLY_PAID');
    expect(partial.outstandingUsd).toBe('35.6100');
    await pay('35.61');
    const settled = (
      (await admin.get(`/api/v1/invoices/${issued.id}`).expect(200)).body as Envelope<InvoiceDto>
    ).data;
    expect(settled.status).toBe('PAID');
    expect(settled.paidUsd).toBe('535.6100');
    expect(settled.outstandingUsd).toBe('0.0000');
    expect(settled.creditUsd).toBe('0.0000');

    // A price with more than whole cents is refused.
    await admin
      .post('/api/v1/invoices', {
        customerId,
        issueDate: TX_DATE,
        lines: [{ description: 'Operation', quantity: '1', unitPriceUsd: '5.6148' }],
      })
      .expect(422);
  });

  it('refuses charge lines of another order and lines without the linked order', async () => {
    const order = await createOrder();
    const other = await createOrder();
    const draft = (
      (await admin.get(`/api/v1/invoices/draft?orderId=${other.id}`).expect(200))
        .body as Envelope<DraftDto>
    ).data;
    const line = draft.lines[0];
    const response = await admin
      .post('/api/v1/invoices', {
        customerId,
        orderId: order.id,
        issueDate: TX_DATE,
        lines: [
          {
            description: line?.description,
            quantity: line?.quantity,
            unitPriceUsd: line?.unitPriceUsd,
            orderChargeId: line?.orderChargeId,
          },
        ],
      })
      .expect(422);
    expect((response.body as ErrorBody).error.fields?.['lines.0.description']).toMatch(
      /another order/,
    );
    await admin
      .post('/api/v1/invoices', {
        customerId,
        issueDate: TX_DATE,
        lines: [{ ...line, orderChargeId: line?.orderChargeId, amountUsd: undefined }],
      })
      .expect(422);
  });
});

describe('balances and reconciliation (FIN 05)', () => {
  it('reconciles each balance to the sum of its ledger entries', async () => {
    for (const [accountType, id, filter] of [
      ['CUSTOMER', customerId, `customerId=${customerId}`],
      ['EMPLOYEE', employeeId, `employeeId=${employeeId}`],
    ] as const) {
      const entries = await ledger(filter);
      expect(sumSigned(entries)).toBe(await balance(accountType, id));
    }
    const customers = (
      (await admin.get(`/api/v1/customers/${customerId}`).expect(200)).body as Envelope<{
        balanceUsd: string;
      }>
    ).data;
    expect(customers.balanceUsd).toBe(await balance('CUSTOMER', customerId));
  });

  it('reports the overview cards', async () => {
    const overview = (
      (await admin.get('/api/v1/finance/overview').expect(200)).body as Envelope<{
        customerAccounts: number;
        postedThisMonthCount: number;
      }>
    ).data;
    expect(overview.customerAccounts).toBeGreaterThan(0);
    expect(overview.postedThisMonthCount).toBeGreaterThan(0);
    await admin.get('/api/v1/invoices/overview').expect(200);
  });
});

describe('database rules (FIN 01)', () => {
  it('refuses to update or delete a ledger entry, even directly', async () => {
    const posted = ((await deposit({ amount: '500' }).expect(201)).body as Envelope<EntryDto>).data;
    await expect(
      container.prisma.ledgerTransaction.update({
        where: { id: posted.id },
        data: { remarks: 'changed' },
      }),
    ).rejects.toThrow();
    await expect(
      container.prisma.ledgerTransaction.delete({ where: { id: posted.id } }),
    ).rejects.toThrow();
    await expect(container.prisma.invoice.deleteMany({ where: { customerId } })).rejects.toThrow();
  });
});
