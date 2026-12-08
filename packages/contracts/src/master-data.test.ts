import { describe, expect, it } from 'vitest';

import { CreateUserRequestSchema, UserListQuerySchema } from './administration.js';
import {
  CreateCustomerRequestSchema,
  CreateEmployeeRequestSchema,
  CreateExchangeRateRequestSchema,
  CreateExpenseTypeRequestSchema,
  CreateOrderChargeRateRequestSchema,
  CustomerListQuerySchema,
  INITIAL_ORDER_CHARGE_RATES,
  ORDER_CHARGE_KINDS,
  ORDER_CHARGE_LABELS,
  SaveCompanyProfileRequestSchema,
  suggestInitials,
  UpdateCustomerRequestSchema,
} from './master-data.js';

const customer = {
  customerName: '  Abebe   Kebede ',
  companyName: 'Selam Trading',
  initials: 'ST',
  registrationDate: '2026-12-03',
};

describe('customer requests', () => {
  it('normalises whitespace and treats empty optional text as "no value"', () => {
    const parsed = CreateCustomerRequestSchema.parse({ ...customer, tin: '', remarks: '  ' });
    expect(parsed.customerName).toBe('Abebe Kebede');
    expect(parsed.tin).toBeNull();
    expect(parsed.remarks).toBeNull();
    expect(parsed.address).toBeUndefined();
  });

  it('rejects unknown fields such as a client-chosen code', () => {
    expect(CreateCustomerRequestSchema.safeParse({ ...customer, code: 'CUS-1' }).success).toBe(
      false,
    );
  });

  it('requires a version on update and leaves omitted fields unchanged', () => {
    expect(UpdateCustomerRequestSchema.safeParse({ remarks: 'x' }).success).toBe(false);
    const parsed = UpdateCustomerRequestSchema.parse({ version: 2, telephone: null });
    expect(parsed.telephone).toBeNull();
    expect(parsed.customerName).toBeUndefined();
  });

  it('validates telephone numbers and dates', () => {
    expect(
      CreateCustomerRequestSchema.safeParse({ ...customer, telephone: 'call me' }).success,
    ).toBe(false);
    expect(
      CreateCustomerRequestSchema.safeParse({ ...customer, registrationDate: '03/12/2026' })
        .success,
    ).toBe(false);
  });
});

describe('list queries', () => {
  it('applies defaults and bounds the page size', () => {
    const parsed = CustomerListQuerySchema.parse({ search: '  ' });
    expect(parsed).toMatchObject({ page: 1, status: 'active', sort: 'code', order: 'asc' });
    expect(parsed.search).toBeUndefined();
    expect(CustomerListQuerySchema.safeParse({ sort: 'balance' }).success).toBe(false);
  });
});

describe('money and rates', () => {
  it('accepts decimal strings with at most four places for money', () => {
    const base = { fullName: 'Hana', hiredDate: '2026-01-01', departmentId: crypto.randomUUID() };
    expect(
      CreateEmployeeRequestSchema.safeParse({
        ...base,
        salary: { amount: '1250.5', currency: 'ETB' },
      }).success,
    ).toBe(true);
    expect(
      CreateEmployeeRequestSchema.safeParse({
        ...base,
        salary: { amount: '1.23456', currency: 'ETB' },
      }).success,
    ).toBe(false);
    expect(
      CreateEmployeeRequestSchema.safeParse({ ...base, salary: { amount: -5, currency: 'ETB' } })
        .success,
    ).toBe(false);
  });

  it('treats an empty default value as none', () => {
    expect(CreateExpenseTypeRequestSchema.parse({ name: 'Storage', defaultValueUsd: '' })).toEqual({
      name: 'Storage',
      defaultValueUsd: null,
    });
  });

  it('accepts ETB and DJF rates greater than zero only', () => {
    const rate = { currency: 'ETB', unitsPerUsd: '155.25', effectiveDate: '2026-12-03' };
    expect(CreateExchangeRateRequestSchema.safeParse(rate).success).toBe(true);
    expect(CreateExchangeRateRequestSchema.safeParse({ ...rate, currency: 'USD' }).success).toBe(
      false,
    );
    expect(CreateExchangeRateRequestSchema.safeParse({ ...rate, unitsPerUsd: '0.0' }).success).toBe(
      false,
    );
    expect(
      CreateExchangeRateRequestSchema.safeParse({ ...rate, unitsPerUsd: '1.123456789' }).success,
    ).toBe(false);
  });
});

describe('customer initials', () => {
  it('upper-cases initials and allows only 2 to 5 letters', () => {
    expect(CreateCustomerRequestSchema.parse({ ...customer, initials: ' st ' }).initials).toBe(
      'ST',
    );
    for (const initials of ['S', 'S1', 'ABCDEF', '']) {
      expect(CreateCustomerRequestSchema.safeParse({ ...customer, initials }).success).toBe(false);
    }
    const { initials: _omitted, ...withoutInitials } = customer;
    expect(CreateCustomerRequestSchema.safeParse(withoutInitials).success).toBe(false);
  });

  it('suggests initials from the company name', () => {
    expect(suggestInitials('Selam Trading PLC')).toBe('STP');
    expect(suggestInitials('  selam   trading ')).toBe('ST');
    expect(suggestInitials('Bank of Abyssinia')).toBe('BA');
    expect(suggestInitials('ABC Import & Export')).toBe('AIE');
    expect(suggestInitials('Abyssinia')).toBe('ABY');
    expect(suggestInitials('Éthio Café Trading')).toBe('ECT');
    expect(suggestInitials("O'Brien Logistics")).toBe('OL');
    expect(suggestInitials('One Two Three Four Five Six')).toBe('OTTFF');
    expect(suggestInitials('The Company')).toBe('COM');
    // Nothing usable: the user types the initials themselves.
    expect(suggestInitials('X')).toBe('');
    expect(suggestInitials('ሰላም ትሬዲንግ')).toBe('');
    expect(suggestInitials('')).toBe('');
  });
});

describe('company profile', () => {
  it('no longer accepts initials (they belong to customers)', () => {
    const base = { version: null, name: 'Example PLC' };
    expect(SaveCompanyProfileRequestSchema.safeParse(base).success).toBe(true);
    expect(SaveCompanyProfileRequestSchema.safeParse({ ...base, initials: 'EXL' }).success).toBe(
      false,
    );
  });
});

describe('order charge rates', () => {
  const rate = { kind: 'SERVICE_CHARGE_BULK_TON', amountUsd: '6.25', effectiveDate: '2027-01-01' };

  it('accepts a positive USD amount with up to 4 decimals, from any date since 2000', () => {
    expect(CreateOrderChargeRateRequestSchema.parse(rate)).toEqual(rate);
    expect(
      CreateOrderChargeRateRequestSchema.safeParse({ ...rate, effectiveDate: '2000-01-01' })
        .success,
    ).toBe(true);
  });

  it('rejects zero, too many decimals, dates before 2000 and unknown charges', () => {
    for (const invalid of [
      { ...rate, amountUsd: '0.0000' },
      { ...rate, amountUsd: '6.12345' },
      { ...rate, amountUsd: '-6' },
      { ...rate, effectiveDate: '1999-12-31' },
      { ...rate, kind: 'SERVICE_CHARGE' },
      { ...rate, recordedByUserId: crypto.randomUUID() },
    ]) {
      expect(CreateOrderChargeRateRequestSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it('labels every charge and seeds the client rates', () => {
    for (const kind of ORDER_CHARGE_KINDS) {
      expect(ORDER_CHARGE_LABELS[kind].name).not.toBe('');
      expect(INITIAL_ORDER_CHARGE_RATES[kind]).toMatch(/^[1-9]\d*$/);
    }
    expect(INITIAL_ORDER_CHARGE_RATES).toEqual({
      FILE_COST: '30',
      SERVICE_CHARGE_20FT: '250',
      SERVICE_CHARGE_40FT: '400',
      SERVICE_CHARGE_BULK_TON: '6',
    });
  });
});

describe('multi-value list filters', () => {
  it('reads comma-separated values, dropping blanks and duplicates', () => {
    const id = crypto.randomUUID();
    const parsed = UserListQuerySchema.parse({
      status: 'ACTIVE, DISABLED,ACTIVE,',
      departmentId: `${id},${id}`,
    });
    expect(parsed.status).toEqual(['ACTIVE', 'DISABLED']);
    expect(parsed.departmentId).toEqual([id]);
  });

  it('treats a missing, empty or "all" value as no restriction', () => {
    expect(UserListQuerySchema.parse({}).status).toEqual([]);
    expect(UserListQuerySchema.parse({ status: '' }).status).toEqual([]);
    expect(UserListQuerySchema.parse({ status: 'all' }).status).toEqual([]);
  });

  it('rejects unknown values', () => {
    expect(UserListQuerySchema.safeParse({ status: 'LOCKED' }).success).toBe(false);
    expect(UserListQuerySchema.safeParse({ departmentId: 'admin' }).success).toBe(false);
  });
});

describe('user creation', () => {
  it('normalises the user name and requires an employee', () => {
    const parsed = CreateUserRequestSchema.parse({
      employeeId: crypto.randomUUID(),
      username: '  Hana.T ',
      temporaryPassword: 'Correct horse battery 9',
    });
    expect(parsed.username).toBe('hana.t');
    expect(
      CreateUserRequestSchema.safeParse({ username: 'hana', temporaryPassword: 'x'.repeat(12) })
        .success,
    ).toBe(false);
  });
});
