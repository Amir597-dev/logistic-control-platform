import { randomInt, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { businessToday } from '../../src/lib/dates.js';
import {
  type ApiClient,
  apiAs,
  createDepartmentWith,
  createTestContext,
  createUser,
  WITH_MASTER_DATA,
} from './helpers.js';

const { app, container } = createTestContext(WITH_MASTER_DATA);
let admin: ApiClient;
let today: string;

beforeAll(async () => {
  admin = await apiAs(app, await createUser(container));
  today = businessToday(container.clock);
});

afterAll(async () => {
  await container.dispose();
});

const unique = (label: string) => `${label} ${randomUUID().slice(0, 8)}`;
/** Five random letters: customer initials are unique across the whole test database. */
const uniqueInitials = () =>
  Array.from({ length: 5 }, () => String.fromCharCode(65 + randomInt(26))).join('');

interface Envelope<T> {
  data: T;
  meta: { requestId: string; page?: number; pageSize?: number; total?: number };
}
interface ErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}
interface RecordDto {
  id: string;
  code: string;
  version: number;
  archivedAt: string | null;
}

function nextDay(date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

describe('module flag', () => {
  it('answers 404 for master-data routes while the module is switched off', async () => {
    const disabled = createTestContext();
    try {
      const client = await apiAs(disabled.app, await createUser(disabled.container));
      await client.get('/api/v1/customers').expect(404);
      await client.get('/api/v1/exchange-rates/current').expect(404);
      // Identity administration stays available.
      await client.get('/api/v1/departments').expect(200);
    } finally {
      await disabled.container.dispose();
    }
  });
});

describe('customers (MDM 02)', () => {
  const customer = (companyName: string, initials = uniqueInitials()) => ({
    customerName: 'Abebe Kebede',
    companyName,
    initials,
    telephone: '+251 911 000000',
    registrationDate: today,
  });
  interface CustomerDto extends RecordDto {
    initials: string;
    initialsLocked: boolean;
  }

  it('creates a customer with a generated code and a zero USD balance, and audits it', async () => {
    const companyName = unique('Selam Trading');
    const response = await admin.post('/api/v1/customers', customer(companyName)).expect(201);
    const body = response.body as Envelope<RecordDto & { balanceUsd: string; companyName: string }>;
    expect(body.data.code).toMatch(/^CUS-\d{5}$/);
    expect(body.data.balanceUsd).toBe('0.0000');
    expect(body.data.companyName).toBe(companyName);

    const event = await container.prisma.auditEvent.findFirst({
      where: { action: 'customer.created', entityId: body.data.id },
    });
    expect(event?.changes).toMatchObject({ companyName: { from: null, to: companyName } });
  });

  it('rejects a duplicate active company name ignoring case and spacing', async () => {
    const companyName = unique('Blue  Nile Import');
    await admin.post('/api/v1/customers', customer(companyName)).expect(201);
    const response = await admin
      .post('/api/v1/customers', customer(`  ${companyName.toUpperCase().replace('  ', '   ')} `))
      .expect(409);
    const body = response.body as ErrorBody;
    expect(body.error.code).toBe('CONFLICT');
    expect(body.error.fields?.companyName).toBeDefined();
  });

  it('allows the name again after archiving, and then refuses to restore the duplicate', async () => {
    const companyName = unique('Awash Freight');
    const first = (
      (await admin.post('/api/v1/customers', customer(companyName)).expect(201))
        .body as Envelope<RecordDto>
    ).data;
    const archived = (
      (
        await admin
          .post(`/api/v1/customers/${first.id}/archive`, { version: first.version })
          .expect(200)
      ).body as Envelope<RecordDto>
    ).data;
    expect(archived.archivedAt).not.toBeNull();

    await admin.post('/api/v1/customers', customer(companyName)).expect(201);
    await admin
      .post(`/api/v1/customers/${first.id}/restore`, { version: archived.version })
      .expect(409);
  });

  it('keeps File Number initials unique across all customers, archived ones included', async () => {
    const initials = uniqueInitials();
    const first = (
      (
        await admin
          .post('/api/v1/customers', customer(unique('Selam Trading'), initials.toLowerCase()))
          .expect(201)
      ).body as Envelope<CustomerDto>
    ).data;
    expect(first.initials).toBe(initials);
    expect(first.initialsLocked).toBe(false);
    const event = await container.prisma.auditEvent.findFirst({
      where: { action: 'customer.created', entityId: first.id },
    });
    expect(event?.changes).toMatchObject({ initials: { from: null, to: initials } });

    const duplicate = await admin
      .post('/api/v1/customers', customer(unique('Sun Tech'), initials))
      .expect(409);
    expect((duplicate.body as ErrorBody).error.fields?.initials).toBeDefined();
    expect((duplicate.body as ErrorBody).error.message).toContain(first.code);

    // Archiving does not free the initials: old File Numbers keep them.
    await admin
      .post(`/api/v1/customers/${first.id}/archive`, { version: first.version })
      .expect(200);
    await admin.post('/api/v1/customers', customer(unique('Sun Tech'), initials)).expect(409);

    // Another customer cannot take them by renaming either.
    const second = (
      (await admin.post('/api/v1/customers', customer(unique('Other Co'))).expect(201))
        .body as Envelope<CustomerDto>
    ).data;
    const renamed = await admin
      .patch(`/api/v1/customers/${second.id}`, { version: second.version, initials })
      .expect(409);
    expect((renamed.body as ErrorBody).error.fields?.initials).toBeDefined();
  });

  it('locks the initials once a File Number has been issued', async () => {
    const created = (
      (await admin.post('/api/v1/customers', customer(unique('Locked Co'))).expect(201))
        .body as Envelope<CustomerDto>
    ).data;
    const changed = (
      (
        await admin
          .patch(`/api/v1/customers/${created.id}`, {
            version: created.version,
            initials: uniqueInitials(),
          })
          .expect(200)
      ).body as Envelope<CustomerDto>
    ).data;

    // Phase 5 sets the lock when it issues the first File Number.
    await container.prisma.customer.update({
      where: { id: created.id },
      data: { initialsLockedAt: new Date() },
    });
    const current = (
      (await admin.get(`/api/v1/customers/${created.id}`).expect(200)).body as Envelope<CustomerDto>
    ).data;
    expect(current.initialsLocked).toBe(true);

    const refused = await admin
      .patch(`/api/v1/customers/${created.id}`, {
        version: current.version,
        initials: uniqueInitials(),
      })
      .expect(409);
    expect((refused.body as ErrorBody).error.fields?.initials).toBeDefined();

    // Other fields stay editable, also when the form sends the unchanged initials.
    await admin
      .patch(`/api/v1/customers/${created.id}`, {
        version: current.version,
        initials: changed.initials,
        remarks: 'Still editable',
      })
      .expect(200);

    // The database enforces the lock for any writer.
    await expect(
      container.prisma.customer.update({
        where: { id: created.id },
        data: { initials: uniqueInitials() },
      }),
    ).rejects.toThrow();
    await expect(
      container.prisma.customer.update({
        where: { id: created.id },
        data: { initialsLockedAt: null },
      }),
    ).rejects.toThrow();
  });

  it('refuses a stale version with VERSION_CONFLICT', async () => {
    const created = (
      (await admin.post('/api/v1/customers', customer(unique('Tana Logistics'))).expect(201))
        .body as Envelope<RecordDto>
    ).data;
    await admin
      .patch(`/api/v1/customers/${created.id}`, { version: created.version, remarks: 'First' })
      .expect(200);
    const response = await admin
      .patch(`/api/v1/customers/${created.id}`, { version: created.version, remarks: 'Second' })
      .expect(409);
    expect((response.body as ErrorBody).error.code).toBe('VERSION_CONFLICT');
  });

  it('rejects a registration date in the future and unknown fields', async () => {
    const future = await admin
      .post('/api/v1/customers', {
        ...customer(unique('Future Co')),
        registrationDate: nextDay(today),
      })
      .expect(422);
    expect((future.body as ErrorBody).error.fields?.registrationDate).toBeDefined();

    await admin
      .post('/api/v1/customers', { ...customer(unique('Sneaky Co')), code: 'CUS-99999' })
      .expect(422);
  });

  it('searches, paginates, and treats % and _ in the search text literally', async () => {
    const marker = randomUUID().slice(0, 8);
    for (const suffix of ['one', 'two', 'three']) {
      await admin.post('/api/v1/customers', customer(`Search ${marker} ${suffix}`)).expect(201);
    }
    const page = (
      await admin.get(`/api/v1/customers?search=${marker}&pageSize=2&page=1`).expect(200)
    ).body as Envelope<unknown[]>;
    expect(page.data).toHaveLength(2);
    expect(page.meta).toMatchObject({ page: 1, pageSize: 2, total: 3 });

    const wildcard = (await admin.get('/api/v1/customers?search=%25&status=all').expect(200))
      .body as Envelope<unknown[]>;
    expect(wildcard.meta.total).toBe(0);
    const underscore = (await admin.get('/api/v1/customers?search=_&status=all').expect(200))
      .body as Envelope<unknown[]>;
    expect(underscore.meta.total).toBe(0);
  });

  it('enforces view and manage permissions on the server', async () => {
    const viewer = await apiAs(
      app,
      await createUser(container, {
        departmentCode: await createDepartmentWith(container, ['customers.view']),
      }),
    );
    await viewer.get('/api/v1/customers').expect(200);
    await viewer.post('/api/v1/customers', customer(unique('Not Allowed'))).expect(403);

    const outsider = await apiAs(
      app,
      await createUser(container, { departmentCode: await createDepartmentWith(container, []) }),
    );
    await outsider.get('/api/v1/customers').expect(403);
  });
});

describe('employees', () => {
  async function departmentId(code: string): Promise<string> {
    return (await container.prisma.department.findFirstOrThrow({ where: { code } })).id;
  }

  it('filters by one or more departments', async () => {
    const name = unique('Filtered');
    const departments = [
      await departmentId('OPERATION'),
      await departmentId('FINANCE'),
      await departmentId('ADMIN'),
    ] as const;
    for (const id of departments) {
      await admin
        .post('/api/v1/employees', { fullName: name, hiredDate: today, departmentId: id })
        .expect(201);
    }
    const count = async (ids: readonly string[]) =>
      (
        (
          await admin
            .get(
              `/api/v1/employees?search=${encodeURIComponent(name)}&departmentId=${ids.join(',')}`,
            )
            .expect(200)
        ).body as Envelope<RecordDto[]>
      ).data.length;
    expect(await count([])).toBe(3);
    expect(await count(departments.slice(0, 1))).toBe(1);
    expect(await count(departments.slice(0, 2))).toBe(2);
    await admin.get('/api/v1/employees?departmentId=not-a-uuid').expect(422);
  });

  it('shows and accepts the salary only with employees.salary, and redacts it in the audit trail', async () => {
    const created = (
      (
        await admin
          .post('/api/v1/employees', {
            fullName: unique('Hana Tesfaye'),
            hiredDate: today,
            departmentId: await departmentId('OPERATION'),
            salary: { amount: '25000.50', currency: 'ETB' },
          })
          .expect(201)
      ).body as Envelope<RecordDto & { salary: unknown; salaryHidden: boolean }>
    ).data;
    expect(created.code).toMatch(/^EMP-\d{5}$/);
    expect(created.salary).toEqual({ amount: '25000.5000', currency: 'ETB' });
    expect(created.salaryHidden).toBe(false);

    const event = await container.prisma.auditEvent.findFirst({
      where: { action: 'employee.created', entityId: created.id },
    });
    expect(event?.changes).toMatchObject({ salary: { from: '[REDACTED]', to: '[REDACTED]' } });

    const manager = await apiAs(
      app,
      await createUser(container, {
        departmentCode: await createDepartmentWith(container, [
          'employees.view',
          'employees.manage',
        ]),
      }),
    );
    const seen = (await manager.get(`/api/v1/employees/${created.id}`).expect(200))
      .body as Envelope<{
      salary: unknown;
      salaryHidden: boolean;
    }>;
    expect(seen.data.salary).toBeNull();
    expect(seen.data.salaryHidden).toBe(true);

    await manager
      .patch(`/api/v1/employees/${created.id}`, {
        version: created.version,
        salary: { amount: '1', currency: 'USD' },
      })
      .expect(403);
    // Other fields remain editable without the salary permission, and the salary is kept.
    await manager
      .patch(`/api/v1/employees/${created.id}`, {
        version: created.version,
        telephone: '0911223344',
      })
      .expect(200);
    const stored = await container.prisma.employee.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.salaryAmount?.toFixed(4)).toBe('25000.5000');
  });

  it('rejects an archived or unknown department', async () => {
    const response = await admin
      .post('/api/v1/employees', {
        fullName: unique('Nobody'),
        hiredDate: today,
        departmentId: randomUUID(),
      })
      .expect(422);
    expect((response.body as ErrorBody).error.fields?.departmentId).toBeDefined();
  });
});

describe('agents', () => {
  it('rejects a duplicate active name ignoring case and spacing', async () => {
    const name = unique('Maersk Line');
    const created = (await admin.post('/api/v1/agents', { name }).expect(201))
      .body as Envelope<RecordDto>;
    expect(created.data.code).toMatch(/^AGT-\d{5}$/);
    await admin
      .post('/api/v1/agents', { name: name.toLowerCase().replace(' ', '   ') })
      .expect(409);
  });
});

describe('expense types', () => {
  interface ExpenseTypeDto extends RecordDto {
    name: string;
    systemKey: string | null;
    defaultValueUsd: string | null;
  }

  it('lists the seeded system types, which cannot be archived but can take a USD default', async () => {
    const list = (await admin.get('/api/v1/expense-types?pageSize=100').expect(200))
      .body as Envelope<ExpenseTypeDto[]>;
    const keys = list.data.map((type) => type.systemKey).filter((key) => key !== null);
    // File Cost and Service Charge are order charges, not expense types (2026-12-08).
    expect(keys.sort()).toEqual(['DELIVERY_ORDER', 'NO9_APPROVED']);

    const deliveryOrder = list.data.find((type) => type.systemKey === 'DELIVERY_ORDER');
    expect(deliveryOrder).toBeDefined();
    if (!deliveryOrder) return;
    await admin
      .post(`/api/v1/expense-types/${deliveryOrder.id}/archive`, {
        version: deliveryOrder.version,
      })
      .expect(409);
    const updated = (
      await admin
        .patch(`/api/v1/expense-types/${deliveryOrder.id}`, {
          version: deliveryOrder.version,
          defaultValueUsd: '1500',
        })
        .expect(200)
    ).body as Envelope<ExpenseTypeDto>;
    expect(updated.data.defaultValueUsd).toBe('1500.0000');

    // The database protects the key and the archive rule as well.
    await expect(
      container.prisma.expenseType.update({
        where: { id: deliveryOrder.id },
        data: { systemKey: 'NO9_APPROVED' },
      }),
    ).rejects.toThrow();
  });

  it('accepts only the remaining system keys', async () => {
    for (const systemKey of ['FILE_COST', 'SERVICE_CHARGE']) {
      await expect(
        container.prisma.expenseType.create({ data: { name: unique('Retired key'), systemKey } }),
      ).rejects.toThrow();
    }
  });

  it('creates, archives and restores an ordinary expense type', async () => {
    const created = (
      (await admin.post('/api/v1/expense-types', { name: unique('Storage') }).expect(201))
        .body as Envelope<ExpenseTypeDto>
    ).data;
    expect(created.code).toMatch(/^EXP-\d{5}$/);
    expect(created.defaultValueUsd).toBeNull();
    const archived = (
      (
        await admin
          .post(`/api/v1/expense-types/${created.id}/archive`, { version: created.version })
          .expect(200)
      ).body as Envelope<ExpenseTypeDto>
    ).data;
    await admin
      .post(`/api/v1/expense-types/${created.id}/restore`, { version: archived.version })
      .expect(200);
  });
});

describe('order charge rates (client decisions 2026-12-08)', () => {
  interface ChargeRateDto {
    id: string;
    kind: string;
    amountUsd: string;
    effectiveDate: string;
    recordedBy: { id: string; displayName: string } | null;
  }
  interface CurrentDto {
    asOf: string;
    rates: { kind: string; current: ChargeRateDto | null; next: ChargeRateDto | null }[];
  }
  const currentRates = async () =>
    (
      (await admin.get('/api/v1/order-charge-rates/current').expect(200))
        .body as Envelope<CurrentDto>
    ).data;

  it('seeds the client rates and records changes with history, including scheduled ones', async () => {
    const seeded = await currentRates();
    expect(seeded.asOf).toBe(today);
    const seededAmount = (kind: string) => seeded.rates.find((rate) => rate.kind === kind)?.current;
    expect(seededAmount('FILE_COST')).toMatchObject({
      amountUsd: '30.0000',
      effectiveDate: '2000-01-01',
      recordedBy: null,
    });
    expect(seededAmount('SERVICE_CHARGE_20FT')?.amountUsd).toBe('250.0000');
    expect(seededAmount('SERVICE_CHARGE_40FT')?.amountUsd).toBe('400.0000');
    expect(seededAmount('SERVICE_CHARGE_BULK_TON')?.amountUsd).toBe('6.0000');

    // A change from today replaces the rate in force; a scheduled one shows as next.
    const changed = (
      (
        await admin
          .post('/api/v1/order-charge-rates', {
            kind: 'SERVICE_CHARGE_20FT',
            amountUsd: '275.50',
            effectiveDate: today,
            note: 'New tariff',
          })
          .expect(201)
      ).body as Envelope<ChargeRateDto>
    ).data;
    const scheduled = (
      (
        await admin
          .post('/api/v1/order-charge-rates', {
            kind: 'SERVICE_CHARGE_20FT',
            amountUsd: '300',
            effectiveDate: nextDay(today),
          })
          .expect(201)
      ).body as Envelope<ChargeRateDto>
    ).data;
    const now = (await currentRates()).rates.find((rate) => rate.kind === 'SERVICE_CHARGE_20FT');
    expect(now?.current?.id).toBe(changed.id);
    expect(now?.current?.recordedBy?.id).toBeDefined();
    expect(now?.next?.id).toBe(scheduled.id);

    // Orders on an earlier date keep the rate in force then.
    expect(
      (
        await container.orderChargeRates.rateOn(
          container.prisma,
          'SERVICE_CHARGE_20FT',
          '2026-01-01',
        )
      )?.amountUsd,
    ).toBe('250.0000');
    expect(
      (
        await container.orderChargeRates.rateOn(
          container.prisma,
          'SERVICE_CHARGE_20FT',
          nextDay(today),
        )
      )?.amountUsd,
    ).toBe('300.0000');

    const history = (
      (await admin.get('/api/v1/order-charge-rates?kind=SERVICE_CHARGE_20FT').expect(200))
        .body as Envelope<ChargeRateDto[]>
    ).data;
    expect(history.map((rate) => rate.amountUsd)).toEqual(['300.0000', '275.5000', '250.0000']);

    await admin
      .post('/api/v1/order-charge-rates', {
        kind: 'SERVICE_CHARGE_40FT',
        amountUsd: '410',
        effectiveDate: today,
      })
      .expect(201);
    const both = (
      (
        await admin
          .get('/api/v1/order-charge-rates?kind=SERVICE_CHARGE_20FT,SERVICE_CHARGE_40FT')
          .expect(200)
      ).body as Envelope<{ kind: string }[]>
    ).data;
    expect(new Set(both.map((rate) => rate.kind))).toEqual(
      new Set(['SERVICE_CHARGE_20FT', 'SERVICE_CHARGE_40FT']),
    );
    await admin.get('/api/v1/order-charge-rates?kind=STORAGE').expect(422);

    const event = await container.prisma.auditEvent.findFirst({
      where: { action: 'order-charge-rate.recorded', entityId: changed.id },
    });
    expect(event?.metadata).toMatchObject({ kind: 'SERVICE_CHARGE_20FT', amountUsd: '275.5000' });
  });

  it('refuses zero, too many decimals, early dates and any change to history', async () => {
    const post = (body: object) => admin.post('/api/v1/order-charge-rates', body);
    await post({ kind: 'FILE_COST', amountUsd: '0', effectiveDate: today }).expect(422);
    await post({ kind: 'FILE_COST', amountUsd: '30.12345', effectiveDate: today }).expect(422);
    await post({ kind: 'FILE_COST', amountUsd: '30', effectiveDate: '1999-12-31' }).expect(422);
    await post({ kind: 'STORAGE', amountUsd: '30', effectiveDate: today }).expect(422);

    const rate = await container.prisma.orderChargeRate.findFirstOrThrow();
    await expect(
      container.prisma.orderChargeRate.update({ where: { id: rate.id }, data: { note: 'x' } }),
    ).rejects.toThrow();
    await expect(
      container.prisma.orderChargeRate.delete({ where: { id: rate.id } }),
    ).rejects.toThrow();
  });

  it('requires charge-rates.view to read and charge-rates.manage to record', async () => {
    const viewer = await apiAs(
      app,
      await createUser(container, {
        departmentCode: await createDepartmentWith(container, ['charge-rates.view']),
      }),
    );
    await viewer.get('/api/v1/order-charge-rates/current').expect(200);
    await viewer
      .post('/api/v1/order-charge-rates', {
        kind: 'FILE_COST',
        amountUsd: '35',
        effectiveDate: today,
      })
      .expect(403);

    const outsider = await apiAs(
      app,
      await createUser(container, { departmentCode: await createDepartmentWith(container, []) }),
    );
    await outsider.get('/api/v1/order-charge-rates').expect(403);
  });
});

describe('exchange rates (MDM 06, MDM 07)', () => {
  interface RateDto {
    id: string;
    currency: string;
    unitsPerUsd: string;
    effectiveDate: string;
  }

  it('records rates as units per USD and returns the one in force today', async () => {
    await admin
      .post('/api/v1/exchange-rates', {
        currency: 'ETB',
        unitsPerUsd: '150.5',
        effectiveDate: '2026-01-01',
      })
      .expect(201);
    const latest = (
      (
        await admin
          .post('/api/v1/exchange-rates', {
            currency: 'ETB',
            unitsPerUsd: '155.25',
            effectiveDate: today,
            note: 'Bank rate',
          })
          .expect(201)
      ).body as Envelope<RateDto>
    ).data;
    expect(latest.unitsPerUsd).toBe('155.25000000');

    const current = (await admin.get('/api/v1/exchange-rates/current').expect(200))
      .body as Envelope<{
      asOf: string;
      rates: { ETB: RateDto | null; DJF: RateDto | null };
    }>;
    expect(current.data.asOf).toBe(today);
    expect(current.data.rates.ETB?.id).toBe(latest.id);
  });

  it('refuses USD, zero, future dates and any change to recorded history', async () => {
    await admin
      .post('/api/v1/exchange-rates', { currency: 'USD', unitsPerUsd: '1', effectiveDate: today })
      .expect(422);
    await admin
      .post('/api/v1/exchange-rates', {
        currency: 'DJF',
        unitsPerUsd: '0.000',
        effectiveDate: today,
      })
      .expect(422);
    await admin
      .post('/api/v1/exchange-rates', {
        currency: 'DJF',
        unitsPerUsd: '177.7',
        effectiveDate: nextDay(today),
      })
      .expect(422);

    const rate = (
      (
        await admin
          .post('/api/v1/exchange-rates', {
            currency: 'DJF',
            unitsPerUsd: '177.7',
            effectiveDate: today,
          })
          .expect(201)
      ).body as Envelope<RateDto>
    ).data;
    await expect(
      container.prisma.exchangeRate.update({ where: { id: rate.id }, data: { note: 'changed' } }),
    ).rejects.toThrow();
    await expect(
      container.prisma.exchangeRate.delete({ where: { id: rate.id } }),
    ).rejects.toThrow();
  });
});

describe('company profile and bank accounts (MDM 01)', () => {
  interface ProfileDto {
    name: string;
    version: number;
  }
  interface BankDto extends RecordDto {
    accountNumber: string;
    accountNumberMasked: boolean;
    isPrimary: boolean;
  }

  it('creates the profile once, then updates it with its version', async () => {
    expect(
      ((await admin.get('/api/v1/company').expect(200)).body as Envelope<null>).data,
    ).toBeNull();
    const profile = { name: 'Example Logistics PLC', email: 'info@example.com' };
    const created = (
      (await admin.put('/api/v1/company', { ...profile, version: null }).expect(200))
        .body as Envelope<ProfileDto>
    ).data;
    expect(created.name).toBe(profile.name);

    // A second "first save" lost the race and must reload.
    const raced = await admin.put('/api/v1/company', { ...profile, version: null }).expect(409);
    expect((raced.body as ErrorBody).error.code).toBe('VERSION_CONFLICT');

    const updated = (
      (
        await admin
          .put('/api/v1/company', {
            ...profile,
            name: 'Example Logistics Group',
            version: created.version,
          })
          .expect(200)
      ).body as Envelope<ProfileDto>
    ).data;
    expect(updated.name).toBe('Example Logistics Group');
    expect(updated.version).toBe(created.version + 1);

    // File Number initials belong to customers, not to the system owner's company.
    await admin
      .put('/api/v1/company', { ...profile, initials: 'EXL', version: updated.version })
      .expect(422);
  });

  it('keeps one primary account and masks account numbers without company.manage', async () => {
    const account = (number: string, isPrimary: boolean) => ({
      bankName: 'Commercial Bank of Ethiopia',
      accountName: 'Example Logistics PLC',
      accountNumber: number,
      currency: 'ETB',
      isPrimary,
    });
    const first = (
      (
        await admin
          .post('/api/v1/company/bank-accounts', account('1000123456789', true))
          .expect(201)
      ).body as Envelope<BankDto>
    ).data;
    const second = (
      (
        await admin
          .post('/api/v1/company/bank-accounts', account('1000987654321', true))
          .expect(201)
      ).body as Envelope<BankDto>
    ).data;
    expect(second.isPrimary).toBe(true);
    const reloaded = await container.prisma.companyBankAccount.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect(reloaded.isPrimary).toBe(false);

    await admin.post('/api/v1/company/bank-accounts', account('1000123456789', false)).expect(409);

    const viewer = await apiAs(
      app,
      await createUser(container, {
        departmentCode: await createDepartmentWith(container, ['company.view']),
      }),
    );
    const listed = (await viewer.get('/api/v1/company/bank-accounts').expect(200)).body as Envelope<
      BankDto[]
    >;
    expect(listed.data.every((row) => row.accountNumberMasked)).toBe(true);
    expect(listed.data.map((row) => row.accountNumber)).toContain('****4321');

    const event = await container.prisma.auditEvent.findFirst({
      where: { action: 'bank-account.created', entityId: second.id },
    });
    expect(event?.changes).toMatchObject({
      accountNumber: { from: '[REDACTED]', to: '[REDACTED]' },
    });
  });
});
