import { randomUUID } from 'node:crypto';

import { MAX_INVOICE_LINES } from '@lcs/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { businessToday } from '../../src/lib/dates.js';
import { pdfPages, pdfText } from '../pdf-text.js';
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
 * Paid costs on the order's invoice (client request 5, ADR 0015): a complete
 * draft at the ledger's amounts, no cost invoiced twice, warnings when an
 * invoiced cost changed, and expenses that stay while they are invoiced.
 * Dates are in 2003, so the rates of other files do not matter.
 */
const { app, container } = createTestContext({
  ...WITH_FINANCE,
  UPLOAD_RATE_LIMIT_MAX_REQUESTS: '100000',
});
let admin: ApiClient;
let second: ApiClient;
let customerId: string;
let otherCustomerId: string;
let agentId: string;
let employeeId: string;
let expenseTypeId: string;
const EXPENSE_NAME = `Port Handling ${randomUUID().slice(0, 6)}`;

const RATE_DATE = '2003-01-01';
const TX_DATE = '2003-01-20';
const ORDER_DATE = '2025-06-02';

interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
interface Line {
  description: string;
  quantity: string;
  unitPriceUsd: string;
  amountUsd: string;
  source: string;
  supplierReference: string | null;
  costQuantity: string | null;
  unitCostDjf: string | null;
  orderChargeId: string | null;
  operation: { id: string; fileNumber: string } | null;
  ledgerEntry: { id: string; number: string } | null;
}
interface Draft {
  lines: Line[];
  alreadyInvoiced: {
    description: string;
    invoice: { number: string; customerName: string };
    invoicedUsd: string;
    currentUsd: string | null;
    issue: string | null;
  }[];
}
interface Invoice {
  id: string;
  number: string;
  version: number;
  status: string;
  totalUsd: string;
  lines: Line[];
}
interface Entry {
  id: string;
  number: string;
  kind: string;
  signedUsd: string;
  reversible: boolean;
  notReversibleReason: string | null;
}
interface Order {
  id: string;
  version: number;
  orderNumber: string;
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the data's type
const dataOf = <T>(response: { body: unknown }): T => (response.body as { data: T }).data;
const errorOf = (response: { body: unknown }) => (response.body as ErrorBody).error;
const pdf = (field: string): TestFile => ({
  field,
  content: Buffer.from(`%PDF-1.7\n% ${randomUUID()}\n%%EOF\n`),
  fileName: 'supplier.pdf',
});

const createCustomer = async () =>
  dataOf<{ id: string }>(
    await admin
      .post('/api/v1/customers', {
        customerName: 'Sara Example',
        companyName: `Cost Imports ${randomUUID().slice(0, 8)}`,
        registrationDate: businessToday(container.clock),
      })
      .expect(201),
  ).id;

const orderBody = (planned20ft: number, planned40ft: number, customer: string) => ({
  orderDate: ORDER_DATE,
  customerId: customer,
  agentId,
  goodsDescription: 'Fertilizer',
  category: 'IMPORT',
  shipmentType: 'CONTAINER',
  containerPlan: { planned20ft, planned40ft },
  containers: [],
});

const createOrder = async (planned20ft = 2) =>
  dataOf<Order>(
    await admin
      .post('/api/v1/orders', {
        orderNumber: `BL-COST-${randomUUID().slice(0, 8).toUpperCase()}`,
        ...orderBody(planned20ft, 0, customerId),
      })
      .expect(201),
  );

const editOrder = async (id: string, planned: [number, number], customer = customerId) => {
  const order = dataOf<Order>(await admin.get(`/api/v1/orders/${id}`).expect(200));
  await admin
    .put(`/api/v1/orders/${id}`, {
      version: order.version,
      orderNumber: order.orderNumber,
      ...orderBody(...planned, customer),
    })
    .expect(200);
};

const postOperation = async (orderId: string, quantity = '1', unitCostDjf = '17700') =>
  dataOf<{ id: string; fileNumber: string }>(
    await admin
      .multipart('/api/v1/operations', {
        fields: {
          operation: JSON.stringify({
            orderId,
            operationType: 'DIRECT_SHIPMENT',
            operationDate: TX_DATE,
            expenseTypeId,
            paidByEmployeeId: employeeId,
            supplierReference: 'SUP-77',
            quantity,
            unitCostDjf,
          }),
        },
        files: [pdf('invoiceAttachment')],
      })
      .expect(201),
  );

const correct = (id: string, unitCostDjf: string, client = admin) =>
  client.multipart(`/api/v1/operations/${id}/corrections`, {
    fields: {
      correction: JSON.stringify({
        version: 1,
        reason: 'Supplier corrected the price',
        supplierReference: 'SUP-78',
        quantity: '1',
        unitCostDjf,
      }),
    },
  });

const postExpense = async (orderId: string, body: Record<string, unknown> = {}) =>
  dataOf<Entry>(
    await admin
      .multipart('/api/v1/finance/expenses', {
        fields: {
          expense: JSON.stringify({
            accountType: 'CUSTOMER',
            accountId: customerId,
            transactionDate: TX_DATE,
            paymentMethod: 'CASH',
            currency: 'DJF',
            amount: '8850',
            expenseScope: 'ORDER',
            orderId,
            expenseTypeId,
            reason: 'Internal remark',
            ...body,
          }),
        },
        files: [pdf('attachment')],
      })
      .expect(201),
  );

const reverse = (entry: Entry, client = admin) =>
  client.multipart(`/api/v1/finance/ledger/${entry.id}/reversal`, {
    fields: {
      reversal: JSON.stringify({
        reason: 'WRONG_ACCOUNT',
        explanation: 'Posted by mistake',
        reversalDate: TX_DATE,
        confirmation: entry.number,
      }),
    },
  });

const draftOf = async (orderId: string) =>
  dataOf<Draft>(await admin.get(`/api/v1/invoices/draft?orderId=${orderId}`).expect(200));

const toRequest = (line: Line) => ({
  description: line.description,
  quantity: line.quantity,
  unitPriceUsd: line.unitPriceUsd,
  orderChargeId: line.orderChargeId,
  operationId: line.operation?.id ?? null,
  ledgerTransactionId: line.ledgerEntry?.id ?? null,
});

const issue = (orderId: string, lines: readonly unknown[], client = admin, customer = customerId) =>
  client.post('/api/v1/invoices', { customerId: customer, orderId, issueDate: TX_DATE, lines });

const issueAll = async (orderId: string) =>
  dataOf<Invoice>(await issue(orderId, (await draftOf(orderId)).lines.map(toRequest)).expect(201));

const cancel = (invoice: Invoice) =>
  admin
    .post(`/api/v1/invoices/${invoice.id}/cancellation`, {
      version: invoice.version,
      reason: 'Issued by mistake',
      confirmation: invoice.number,
    })
    .expect(200);

beforeAll(async () => {
  admin = await apiAs(app, await createUser(container));
  second = await apiAs(app, await createUser(container));
  customerId = await createCustomer();
  otherCustomerId = await createCustomer();
  agentId = dataOf<{ id: string }>(
    await admin.post('/api/v1/agents', { name: `Cost Agent ${randomUUID().slice(0, 8)}` }),
  ).id;
  for (const [currency, unitsPerUsd] of [
    ['ETB', '150'],
    ['DJF', '177.7'],
  ] as const) {
    await admin
      .post('/api/v1/exchange-rates', { currency, unitsPerUsd, effectiveDate: RATE_DATE })
      .expect(201);
  }
  const department = await container.prisma.department.findFirstOrThrow({
    where: { code: 'FINANCE' },
  });
  employeeId = dataOf<{ id: string }>(
    await admin.post('/api/v1/employees', {
      fullName: 'Example Clerk',
      hiredDate: '2000-01-01',
      departmentId: department.id,
    }),
  ).id;
  expenseTypeId = dataOf<{ id: string }>(
    await admin.post('/api/v1/expense-types', { name: EXPENSE_NAME }).expect(201),
  ).id;
});

afterAll(async () => {
  await container.dispose();
});

describe('a complete draft', () => {
  it('lists charges, operations and Finance expenses at the amounts of the ledger', async () => {
    const order = await createOrder();
    const operation = await postOperation(order.id, '3', '3000');
    const expense = await postExpense(order.id);
    const birr = await postExpense(order.id, { currency: 'ETB', amount: '1000' });
    // Not on the invoice: linked to an operation, another account, reversed.
    const linked = await postExpense(order.id, { operationId: operation.id });
    await postExpense(order.id, { accountType: 'EMPLOYEE', accountId: employeeId });
    await reverse(await postExpense(order.id)).expect(200);

    const draft = await draftOf(order.id);
    expect(draft.lines.map((line) => line.source)).toEqual([
      'FILE_COST',
      'SERVICE_CHARGE',
      'OPERATION',
      'EXPENSE',
      'EXPENSE',
    ]);
    expect(draft.alreadyInvoiced).toEqual([]);
    // 9,000 / 177.7 = 50.647…: three times a rounded unit price would be USD 50.64.
    expect(draft.lines[2]).toMatchObject({
      description: EXPENSE_NAME,
      quantity: '1.0000',
      unitPriceUsd: '50.6500',
      amountUsd: '50.6500',
      supplierReference: 'SUP-77',
      costQuantity: '3.0000',
      unitCostDjf: '3000.0000',
      operation: { id: operation.id, fileNumber: operation.fileNumber },
    });
    expect(draft.lines[3]).toMatchObject({
      description: EXPENSE_NAME,
      costQuantity: '1.0000',
      unitCostDjf: '8850.0000',
      ledgerEntry: { id: expense.id, number: expense.number },
    });
    expect(draft.lines[4]).toMatchObject({ costQuantity: null, ledgerEntry: { id: birr.id } });

    const invoice = await issueAll(order.id);
    const ledger = dataOf<(Entry & { status: string; account: { id: string } })[]>(
      await admin.get(`/api/v1/finance/ledger?pageSize=100&orderId=${order.id}`).expect(200),
    ).filter(
      (entry) =>
        entry.account.id === customerId &&
        entry.status === 'POSTED' &&
        entry.kind !== 'REVERSAL' &&
        entry.id !== linked.id,
    );
    const usd = (values: string[]) => values.sort();
    expect(usd(invoice.lines.map((line) => line.amountUsd))).toEqual(
      usd(ledger.map((entry) => entry.signedUsd.replace('-', ''))),
    );

    const text = pdfText(
      (await admin.download(`/api/v1/invoices/${invoice.id}/pdf`).expect(200)).body as Buffer,
    );
    expect(text).toContain('Supplier ref: SUP-77 · 3 × 3,000 DJF');
    expect(text).not.toContain(operation.fileNumber);
    expect(text).not.toContain('Internal remark');
  });

  it('is readable with invoices.view, as the order page needs', async () => {
    const order = await createOrder();
    const signIn = async (permission: 'invoices.view' | 'orders.view') =>
      apiAs(
        app,
        await createUser(container, {
          departmentCode: await createDepartmentWith(container, [permission]),
        }),
      );
    const viewer = await signIn('invoices.view');
    await viewer.get(`/api/v1/invoices/draft?orderId=${order.id}`).expect(200);
    const stranger = await signIn('orders.view');
    await stranger.get(`/api/v1/invoices/draft?orderId=${order.id}`).expect(403);
  });

  it('offers more costs than one invoice takes, and bills the rest on the next', async () => {
    const order = await createOrder();
    const EXTRA = 3;
    // The order's two charges and enough expenses to pass the limit.
    const expenses = MAX_INVOICE_LINES - 2 + EXTRA;
    for (let done = 0; done < expenses; done += 8) {
      await Promise.all(
        Array.from({ length: Math.min(8, expenses - done) }, () => postExpense(order.id)),
      );
    }
    const { lines } = await draftOf(order.id);
    expect(lines).toHaveLength(MAX_INVOICE_LINES + EXTRA);
    await issue(order.id, lines.map(toRequest)).expect(422);
    const invoice = dataOf<Invoice>(
      await issue(order.id, lines.slice(0, MAX_INVOICE_LINES).map(toRequest)).expect(201),
    );
    expect(invoice.lines).toHaveLength(MAX_INVOICE_LINES);
    const rest = await draftOf(order.id);
    expect(rest.lines).toHaveLength(EXTRA);
    expect(rest.alreadyInvoiced).toHaveLength(MAX_INVOICE_LINES);
    const file = await admin.download(`/api/v1/invoices/${invoice.id}/pdf`).expect(200);
    expect(pdfPages(file.body as Buffer).length).toBeGreaterThan(3);
  }, 60_000);
});

describe('no cost is invoiced twice', () => {
  it('leaves invoiced costs out, refuses them again and frees them on cancellation', async () => {
    const order = await createOrder();
    await postOperation(order.id);
    await postExpense(order.id);
    const lines = (await draftOf(order.id)).lines.map(toRequest);
    const invoice = dataOf<Invoice>(await issue(order.id, lines).expect(201));

    const after = await draftOf(order.id);
    expect(after.lines).toEqual([]);
    expect(after.alreadyInvoiced).toHaveLength(lines.length);
    expect(
      after.alreadyInvoiced.every(
        (cost) => cost.invoice.number === invoice.number && cost.issue === null,
      ),
    ).toBe(true);

    for (const line of lines) {
      const refused = await issue(order.id, [line]).expect(409);
      expect(errorOf(refused).fields?.['lines.0.description']).toContain(invoice.number);
    }
    // A late cost is offered alone.
    const late = await postOperation(order.id);
    expect((await draftOf(order.id)).lines.map((line) => line.operation?.id)).toEqual([late.id]);

    await cancel(invoice);
    expect((await draftOf(order.id)).lines).toHaveLength(lines.length + 1);
    await issue(order.id, lines).expect(201);
  });

  it('refuses the same cost twice on one invoice', async () => {
    const order = await createOrder();
    const line = (await draftOf(order.id)).lines.map(toRequest)[0];
    await issue(order.id, [line, line]).expect(422);
  });

  it('issues only one of two invoices sent together', async () => {
    const order = await createOrder();
    await postOperation(order.id);
    const lines = (await draftOf(order.id)).lines.map(toRequest);
    const responses = await Promise.all([
      issue(order.id, lines),
      issue(order.id, lines, second),
      issue(order.id, lines.slice(2)),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409, 409]);
  });
});

describe('amounts are those of the ledger', () => {
  it('refuses another quantity or price, but accepts another description', async () => {
    const order = await createOrder();
    await postOperation(order.id);
    await postExpense(order.id);
    for (const line of (await draftOf(order.id)).lines.map(toRequest)) {
      for (const change of [{ unitPriceUsd: '1.23' }, { quantity: '7' }]) {
        const refused = await issue(order.id, [{ ...line, ...change }]).expect(409);
        expect(errorOf(refused).fields?.['lines.0.description']).toMatch(/must be USD .*Refresh/);
      }
      const issued = dataOf<Invoice>(
        await issue(order.id, [{ ...line, description: 'Renamed' }]).expect(201),
      );
      expect(issued.lines[0]?.description).toBe('Renamed');
    }
  });

  it('asks to refresh when a cost changed while the form was open', async () => {
    const order = await createOrder();
    const operation = await postOperation(order.id);
    const expense = await postExpense(order.id);
    const lines = (await draftOf(order.id)).lines.map(toRequest);
    await correct(operation.id, '20000').expect(200);
    await reverse(expense).expect(200);
    await editOrder(order.id, [3, 0]);
    const fields = errorOf(await issue(order.id, lines).expect(409)).fields;
    expect(fields).toEqual({
      'lines.1.description': expect.stringMatching(/recalculated\. Refresh/) as string,
      'lines.2.description': expect.stringMatching(/must be USD 112\.55.*Refresh/) as string,
      'lines.3.description': expect.stringMatching(/reversed by FTX-\d+\. Refresh/) as string,
    });
  });

  it('refuses an expense of another customer, order or operation', async () => {
    const order = await createOrder();
    const other = await createOrder();
    const operation = await postOperation(order.id);
    const linked = await postExpense(order.id, { operationId: operation.id });
    const elsewhere = await postExpense(other.id);
    for (const entry of [linked, elsewhere]) {
      await issue(order.id, [
        { description: 'X', quantity: '1', unitPriceUsd: '49.8', ledgerTransactionId: entry.id },
      ]).expect(422);
    }
  });

  it('never bills a stale amount when a correction races the invoice', async () => {
    for (let round = 0; round < 4; round += 1) {
      const order = await createOrder();
      const operation = await postOperation(order.id);
      const lines = (await draftOf(order.id)).lines.slice(2).map(toRequest);
      const [issued, corrected] = await Promise.all([
        issue(order.id, lines),
        correct(operation.id, '20000', second),
      ]);
      expect(corrected.status).toBe(200);
      expect([201, 409]).toContain(issued.status);
      const draft = await draftOf(order.id);
      if (issued.status === 201) expect(draft.alreadyInvoiced[0]?.issue).toBe('AMOUNT_CHANGED');
      else expect(draft.alreadyInvoiced).toEqual([]);
    }
  });
});

describe('costs that change after they were invoiced', () => {
  it('warns about corrected, recalculated and dropped costs without changing the invoice', async () => {
    const order = await createOrder(2);
    const operation = await postOperation(order.id);
    const invoice = await issueAll(order.id);
    await correct(operation.id, '20000').expect(200);
    await editOrder(order.id, [3, 1]);

    const changed = await draftOf(order.id);
    // The first 40-foot container was never invoiced.
    expect(changed.lines.map((line) => line.description)).toEqual([
      expect.stringMatching(/^Service Charge — 1 × /),
    ]);
    const issues = Object.fromEntries(
      changed.alreadyInvoiced.map((cost) => [cost.description, cost]),
    );
    expect(issues['File Cost']?.issue).toBeNull();
    const service = issues['Service Charge, 20-foot container'];
    expect(service?.issue).toBe('AMOUNT_CHANGED');
    expect(Number(service?.currentUsd)).toBeCloseTo(Number(service?.invoicedUsd) * 1.5, 2);
    expect(issues[EXPENSE_NAME]).toMatchObject({
      issue: 'AMOUNT_CHANGED',
      invoicedUsd: '99.6100',
      currentUsd: '112.5500',
    });

    await editOrder(order.id, [0, 1]);
    const dropped = (await draftOf(order.id)).alreadyInvoiced.find((cost) =>
      cost.description.includes('20-foot'),
    );
    expect(dropped).toMatchObject({ issue: 'NOT_APPLICABLE', currentUsd: null });

    const kept = dataOf<Invoice>(await admin.get(`/api/v1/invoices/${invoice.id}`).expect(200));
    expect(kept).toEqual(invoice);
    expect(kept.lines.at(-1)).toMatchObject({
      supplierReference: 'SUP-77',
      unitCostDjf: '17700.0000',
    });
  });

  it("offers the charges to an order's new customer and warns about the old invoice", async () => {
    const order = await createOrder();
    const invoice = await issueAll(order.id);
    await editOrder(order.id, [2, 0], otherCustomerId);
    const draft = await draftOf(order.id);
    expect(draft.lines.map((line) => line.source)).toEqual(['FILE_COST', 'SERVICE_CHARGE']);
    expect(draft.alreadyInvoiced.map((cost) => cost.issue)).toEqual([
      'OTHER_CUSTOMER',
      'OTHER_CUSTOMER',
    ]);
    expect(draft.alreadyInvoiced[0]?.invoice.number).toBe(invoice.number);
    await issue(order.id, draft.lines.map(toRequest), admin, otherCustomerId).expect(201);
  });
});

describe('reversing an invoiced expense', () => {
  it('is refused until the invoice is cancelled', async () => {
    const order = await createOrder();
    const expense = await postExpense(order.id);
    const invoice = await issueAll(order.id);
    const shown = dataOf<Entry>(await admin.get(`/api/v1/finance/ledger/${expense.id}`));
    expect(shown).toMatchObject({ reversible: false });
    expect(shown.notReversibleReason).toContain(invoice.number);
    expect(errorOf(await reverse(expense).expect(409)).message).toContain(invoice.number);
    await cancel(invoice);
    await reverse(expense).expect(200);
  });

  it('lets only one of an invoice and a reversal through at once', async () => {
    for (let round = 0; round < 6; round += 1) {
      const order = await createOrder();
      const expense = await postExpense(order.id);
      const lines = (await draftOf(order.id)).lines.slice(2).map(toRequest);
      const [issued, reversed] = await Promise.all([
        issue(order.id, lines),
        reverse(expense, second),
      ]);
      expect([
        [201, 409],
        [409, 200],
      ]).toContainEqual([issued.status, reversed.status]);
    }
  });
});

describe('database rules', () => {
  it('refuses lines at another amount or with two sources, and reversing an invoiced expense', async () => {
    const order = await createOrder();
    const operation = await postOperation(order.id);
    const expense = await postExpense(order.id);
    const { prisma } = container;
    const user = await prisma.user.findFirstOrThrow();
    const insert = (line: Record<string, unknown>) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`UPDATE "finance_counters" SET "last_sequence" = "last_sequence" + 1 WHERE "series" = 'INVOICE'`;
        const counter = await tx.financeCounter.findFirstOrThrow({ where: { series: 'INVOICE' } });
        await tx.invoice.create({
          data: {
            number: `INV-${String(counter.lastSequence).padStart(6, '0')}`,
            sequence: counter.lastSequence,
            customerId,
            orderId: order.id,
            issueDate: new Date(TX_DATE),
            totalUsd: '49.80',
            createdByUserId: user.id,
            lines: {
              create: [
                {
                  lineNumber: 1,
                  description: 'X',
                  quantity: 1,
                  unitPriceUsd: '49.80',
                  amountUsd: '49.80',
                  ...line,
                },
              ],
            },
          },
        });
      });
    await expect(insert({ operationId: operation.id })).rejects.toThrow(/at its amount/);
    await expect(
      insert({ operationId: operation.id, ledgerTransactionId: expense.id }),
    ).rejects.toThrow();
    // DJF details that are not the expense's.
    await expect(
      insert({ ledgerTransactionId: expense.id, costQuantity: 2, unitCostDjf: '4425' }),
    ).rejects.toThrow(/at its amount/);
    await insert({ ledgerTransactionId: expense.id, costQuantity: 1, unitCostDjf: '8850' });

    const entry = await prisma.ledgerTransaction.findUniqueOrThrow({ where: { id: expense.id } });
    const { id: _id, postedAt: _postedAt, ...copy } = entry;
    await expect(
      prisma.ledgerTransaction.create({
        data: {
          ...copy,
          number: 'FTX-000001',
          sequence: 1,
          kind: 'REVERSAL',
          direction: 'CREDIT',
          paymentMethod: null,
          reversesId: expense.id,
          reversalReason: 'OTHER',
          reversalExplanation: 'Directly',
        },
      }),
    ).rejects.toThrow(/invoice that is not cancelled/);
  });
});
