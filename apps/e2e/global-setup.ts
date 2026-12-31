import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { type FullConfig, request } from '@playwright/test';

import { SEED_FILE, type SeedData } from './tests/support/seed-data.js';

/**
 * Names of the reusable sample records. Clearly marked as test data, so they
 * are never mistaken for, or reused as, real records on staging.
 */
const SAMPLE = {
  companyName: 'E2E Sample Imports PLC',
  noTelephoneCompanyName: 'E2E Sample Without Telephone PLC',
  agent: 'E2E Sample Shipping Agency',
  employee: 'E2E Sample Clerk',
  expenseType: 'E2E Port Clearance',
} as const;

/**
 * Prepares the data of the browser tests (ADR 0011). Locally it first resets
 * the `_test` database and creates the three accounts
 * (apps/api/test/e2e/seed.ts); against staging (E2E_BASE_URL) the accounts
 * come from E2E_SEED_FILE and nothing is reset.
 *
 * Sample records are then prepared through the public API, so it can run any
 * number of times on the same database:
 *  - reference records (two customers, an agent, an employee, an expense type)
 *    are found by their E2E names and reused, and created only when missing;
 *  - ETB and DJF rates are added only when the currency has no rate yet, and
 *    the rates and order charge rates in force are recorded for the tests;
 *  - each run adds its own uniquely numbered orders, operations, a waybill
 *    and a deposit.
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL ?? 'http://localhost:3100';
  if (!process.env.E2E_BASE_URL) {
    // The output path travels in the environment: it may contain spaces, and
    // Windows runs pnpm through a shell.
    execFileSync('pnpm exec tsx test/e2e/seed.ts', {
      cwd: path.resolve(import.meta.dirname, '../api'),
      stdio: 'inherit',
      shell: true,
      env: { ...process.env, E2E_SEED_FILE: SEED_FILE },
    });
  }
  const seed = JSON.parse(readFileSync(process.env.E2E_SEED_FILE ?? SEED_FILE, 'utf8')) as SeedData;

  // The API compares Origin with WEB_ORIGINS exactly: send the bare origin, so
  // a trailing slash or path in E2E_BASE_URL does not make it refuse sign-in.
  const origin = new URL(baseURL).origin;
  const api = await request.newContext({ baseURL: origin, extraHTTPHeaders: { Origin: origin } });
  const login = await api.post('/api/v1/auth/login', {
    data: { username: seed.accounts.admin.username, password: seed.accounts.admin.password },
  });
  if (!login.ok()) {
    const body = (await login.text()).slice(0, 300);
    const hint =
      login.status() === 401
        ? 'check the admin user name and password in the accounts file'
        : body.includes('ORIGIN_NOT_ALLOWED')
          ? `add ${origin} to the API's WEB_ORIGINS on that environment, or fix E2E_BASE_URL`
          : body.trimStart().startsWith('{')
            ? 'see the API answer above'
            : 'the answer is not from the API: a proxy, firewall or bot protection may block automated requests';
    throw new Error(
      `Admin sign-in at ${origin} failed: ${String(login.status())} ${body}\nHint: ${hint}`,
    );
  }
  const csrf = ((await login.json()) as { data: { csrfToken: string } }).data.csrfToken;
  const headers = { 'X-CSRF-Token': csrf };

  async function post<T>(url: string, data: object): Promise<T> {
    const response = await api.post(`/api/v1${url}`, { data, headers });
    if (!response.ok()) {
      throw new Error(`POST ${url} → ${String(response.status())} ${await response.text()}`);
    }
    return ((await response.json()) as { data: T }).data;
  }
  async function get<T>(url: string): Promise<T> {
    const response = await api.get(`/api/v1${url}`);
    if (!response.ok()) {
      throw new Error(`GET ${url} → ${String(response.status())} ${await response.text()}`);
    }
    return ((await response.json()) as { data: T }).data;
  }
  /** The active record of `list` whose `key` equals `value`, or a new one from `create`. */
  async function findOrCreate<T extends { id: string }>(
    list: string,
    key: keyof T,
    value: string,
    create: () => Promise<T>,
  ): Promise<T> {
    const rows = await get<T[]>(
      `${list}?${new URLSearchParams({ search: value, pageSize: '100' }).toString()}`,
    );
    return rows.find((row) => row[key] === value) ?? (await create());
  }
  async function multipart<T>(url: string, field: string, body: object, file?: string): Promise<T> {
    const response = await api.post(`/api/v1${url}`, {
      headers,
      multipart: {
        [field]: JSON.stringify(body),
        ...(file
          ? {
              [file]: {
                name: 'invoice.pdf',
                mimeType: 'application/pdf',
                buffer: Buffer.from('%PDF-1.7\n% seed\n%%EOF\n'),
              },
            }
          : {}),
      },
    });
    if (!response.ok()) {
      throw new Error(`POST ${url} → ${String(response.status())} ${await response.text()}`);
    }
    return ((await response.json()) as { data: T }).data;
  }

  const today = new Date().toISOString().slice(0, 10);
  const run = Date.now().toString(36).toUpperCase();
  const department = (
    (await (await api.get('/api/v1/departments')).json()) as {
      data: { id: string; code: string }[];
    }
  ).data.find((entry) => entry.code === 'OPERATION');

  // Rates: add the sample rates only where the currency has none (a staging
  // database keeps its own), then record the rates in force today.
  const current = await get<{
    rates: Record<'ETB' | 'DJF', { unitsPerUsd: string } | null>;
  }>('/exchange-rates/current');
  for (const [currency, unitsPerUsd] of [
    ['ETB', '150'],
    ['DJF', '177'],
  ] as const) {
    if (!current.rates[currency]) {
      await post('/exchange-rates', { currency, unitsPerUsd, effectiveDate: '2020-01-01' });
    }
  }
  const rates = (await get<typeof current>('/exchange-rates/current')).rates;
  const chargeRates = await get<{
    rates: { kind: string; current: { amountUsd: string } | null }[];
  }>('/order-charge-rates/current');
  const chargeRate = (kind: string) =>
    chargeRates.rates.find((rate) => rate.kind === kind)?.current?.amountUsd ?? '0';

  const customer = await findOrCreate<{
    id: string;
    code: string;
    companyName: string;
    initials: string;
    telephone: string | null;
  }>('/customers', 'companyName', SAMPLE.companyName, () =>
    post('/customers', {
      customerName: 'Hana Bekele',
      companyName: SAMPLE.companyName,
      registrationDate: '2020-01-01',
      telephone: '+251911000000',
    }),
  );
  const agent = await findOrCreate<{ id: string; name: string }>(
    '/agents',
    'name',
    SAMPLE.agent,
    () => post('/agents', { name: SAMPLE.agent }),
  );
  const employee = await findOrCreate<{ id: string; fullName: string }>(
    '/employees',
    'fullName',
    SAMPLE.employee,
    () =>
      post('/employees', {
        fullName: SAMPLE.employee,
        hiredDate: '2020-01-01',
        departmentId: department?.id,
      }),
  );
  const expenseType = await findOrCreate<{ id: string; name: string }>(
    '/expense-types',
    'name',
    SAMPLE.expenseType,
    () => post('/expense-types', { name: SAMPLE.expenseType }),
  );

  const bulk = await post<{ id: string; orderNumber: string }>('/orders', {
    orderNumber: `BL-SEED-BULK-${run}`,
    orderDate: today,
    customerId: customer.id,
    agentId: agent.id,
    goodsDescription: 'Bulk wheat',
    category: 'IMPORT',
    shipmentType: 'BULK',
    bulk: { quantity: '500', quantityUnit: 'MT', weightTons: '500' },
  });
  await multipart(
    '/operations',
    'operation',
    {
      orderId: bulk.id,
      operationType: 'DIRECT_SHIPMENT',
      operationDate: today,
      expenseTypeId: expenseType.id,
      paidByEmployeeId: employee.id,
      supplierReference: `SEED-${run}`,
      paidTo: 'Doraleh Port',
      quantity: '1',
      unitCostDjf: '17700',
    },
    'invoiceAttachment',
  );
  const waybill = await post<{ id: string; waybillNumber: string }>('/waybills', {
    orderId: bulk.id,
    shipmentType: 'BULK',
    quantity: '200',
    driverName: 'Abdi Hassan',
    vehiclePlate: 'DJ-4587',
    waybillDate: today,
    checkpoint: 'PK12 Gate',
    finalDestination: 'Addis Ababa',
    inspectionLocation: 'GALAFI',
    weightKg: '200000',
    tariffDestinationUsd: '420',
    goodsDescription: 'Bulk wheat',
  });
  const noTelephone = await findOrCreate<{ id: string; companyName: string }>(
    '/customers',
    'companyName',
    SAMPLE.noTelephoneCompanyName,
    () =>
      post('/customers', {
        customerName: 'Hana Bekele',
        companyName: SAMPLE.noTelephoneCompanyName,
        registrationDate: '2020-01-01',
      }),
  );
  const noTelephoneOrder = await post<{ id: string; orderNumber: string }>('/orders', {
    orderNumber: `BL-SEED-NOTEL-${run}`,
    orderDate: today,
    customerId: noTelephone.id,
    agentId: agent.id,
    goodsDescription: 'Bulk cement',
    category: 'IMPORT',
    shipmentType: 'BULK',
    bulk: { quantity: '100', quantityUnit: 'MT', weightTons: '100' },
  });
  await multipart(
    '/operations',
    'operation',
    {
      orderId: noTelephoneOrder.id,
      operationType: 'DIRECT_SHIPMENT',
      operationDate: today,
      expenseTypeId: expenseType.id,
      paidByEmployeeId: employee.id,
      supplierReference: `SEED-${run}`,
      paidTo: 'Doraleh Port',
      quantity: '1',
      unitCostDjf: '17700',
    },
    'invoiceAttachment',
  );
  // Written with dashes, so the tests can search it without them.
  const containerNumber = `MSCU-${run.slice(-7, -1).padStart(6, '0')}-${run.slice(-1)}`;
  const containerOrder = await post<{ id: string; orderNumber: string }>('/orders', {
    orderNumber: `BL-SEED-CTR-${run}`,
    orderDate: today,
    customerId: customer.id,
    agentId: agent.id,
    goodsDescription: 'Fertilizer',
    category: 'IMPORT',
    shipmentType: 'CONTAINER',
    containerPlan: { planned20ft: 1, planned40ft: 0 },
    containers: [
      {
        containerNumber,
        sealNumber: 'S-1',
        size: 'FT20',
        weightKg: '19600',
      },
    ],
  });
  await multipart('/finance/deposits', 'deposit', {
    accountType: 'CUSTOMER',
    accountId: customer.id,
    transactionDate: today,
    paymentMethod: 'BANK',
    currency: 'ETB',
    amount: '150000',
    bankReference: `TRX-${run}`,
    remarks: 'Advance for clearing',
  });

  const data: SeedData = {
    ...seed,
    today,
    customer: {
      id: customer.id,
      code: customer.code,
      companyName: customer.companyName,
      initials: customer.initials,
      telephone: customer.telephone ?? '—',
    },
    agent: { id: agent.id, name: agent.name },
    employee: { id: employee.id, fullName: employee.fullName },
    expenseType: { id: expenseType.id, name: expenseType.name },
    rates: { ETB: rates.ETB?.unitsPerUsd ?? '150', DJF: rates.DJF?.unitsPerUsd ?? '177' },
    chargeRates: {
      fileCost: chargeRate('FILE_COST'),
      bulkPerTon: chargeRate('SERVICE_CHARGE_BULK_TON'),
    },
    bulkOrder: bulk,
    waybill: { id: waybill.id, waybillNumber: waybill.waybillNumber },
    noTelephoneOrder: {
      id: noTelephoneOrder.id,
      orderNumber: noTelephoneOrder.orderNumber,
      companyName: noTelephone.companyName,
    },
    containerOrder: { ...containerOrder, containerNumber },
  };
  mkdirSync(path.dirname(SEED_FILE), { recursive: true });
  // Results always go to the git-ignored seed file: an E2E_SEED_FILE given for
  // staging is only read, never rewritten.
  writeFileSync(SEED_FILE, JSON.stringify(data, null, 2), {
    mode: 0o600,
  });
  await api.dispose();
}
