import { describe, expect, it } from 'vitest';

import {
  acceptsOperations,
  CorrectOperationRequestSchema,
  CreateOperationRequestSchema,
  DOCUMENT_CATEGORIES,
  DOCUMENT_UPLOAD_FIELDS,
  documentCategoryForField,
  FILE_NUMBER_PATTERN,
  formatFileNumber,
  OperationListQuerySchema,
  operationStatusPath,
} from './operations.js';
import { PERMISSION_CATALOGUE } from './permissions.js';

const ORDER_ID = '0b9f2c3e-6a39-4d55-9a54-1d0f0e5f2a11';
const TYPE_ID = '6c1b6f4e-3d2b-4c87-8c11-2a7c9a1d5b22';
const EMPLOYEE_ID = '9d7f5a2b-1c3e-4f60-8a9b-0c1d2e3f4a5b';

const valid = {
  orderId: ORDER_ID,
  operationType: 'DIRECT_SHIPMENT',
  operationDate: '2026-12-09',
  expenseTypeId: TYPE_ID,
  paidByEmployeeId: EMPLOYEE_ID,
  supplierReference: '  INV  2026-14 ',
  paidTo: '',
  quantity: '3',
  unitCostDjf: '88,500',
  remarks: '  Port delivery order fee  ',
};

describe('File Numbers', () => {
  it('are the customer initials and a six-digit sequence', () => {
    expect(formatFileNumber('BB', 1)).toBe('BB-000001');
    expect(formatFileNumber('EDL', 242)).toBe('EDL-000242');
    expect(FILE_NUMBER_PATTERN.test('BB-000001')).toBe(true);
    expect(FILE_NUMBER_PATTERN.test('B-000001')).toBe(false);
    expect(FILE_NUMBER_PATTERN.test('BB-00001')).toBe(false);
  });
});

describe('CreateOperationRequestSchema', () => {
  it('normalises the cost details and remarks', () => {
    const parsed = CreateOperationRequestSchema.parse(valid);
    expect(parsed).toMatchObject({
      supplierReference: 'INV 2026-14',
      paidTo: null,
      quantity: '3',
      unitCostDjf: '88500',
    });
    expect(parsed.remarks).toBe('Port delivery order fee');
  });

  it('accepts unit costs with at most 2 decimals and quantities with 4, above zero', () => {
    const accepts = (change: Record<string, unknown>) =>
      CreateOperationRequestSchema.safeParse({ ...valid, ...change }).success;
    expect(accepts({ unitCostDjf: '88500.25', quantity: '2.0625' })).toBe(true);
    for (const unitCostDjf of ['0', '-5', '1.234', 'abc', '']) {
      expect(accepts({ unitCostDjf })).toBe(false);
    }
    for (const quantity of ['0', '-1', '1.23456', 'two', '']) {
      expect(accepts({ quantity })).toBe(false);
    }
  });

  it('requires the supplier reference and refuses a calculated amount', () => {
    for (const supplierReference of [undefined, null, '   ', 'x'.repeat(101)]) {
      expect(CreateOperationRequestSchema.safeParse({ ...valid, supplierReference }).success).toBe(
        false,
      );
    }
    expect(CreateOperationRequestSchema.safeParse({ ...valid, amountDjf: '1' }).success).toBe(
      false,
    );
  });

  it('accepts Free Time as whole days from 1 to 365', () => {
    expect(CreateOperationRequestSchema.safeParse({ ...valid, freeTimeDays: 7 }).success).toBe(
      true,
    );
    for (const freeTimeDays of [0, 366, 1.5, '7']) {
      expect(CreateOperationRequestSchema.safeParse({ ...valid, freeTimeDays }).success).toBe(
        false,
      );
    }
  });

  it('refuses fields the API generates and unknown operation types', () => {
    expect(
      CreateOperationRequestSchema.safeParse({ ...valid, fileNumber: 'BB-000001' }).success,
    ).toBe(false);
    expect(CreateOperationRequestSchema.safeParse({ ...valid, currency: 'USD' }).success).toBe(
      false,
    );
    expect(
      CreateOperationRequestSchema.safeParse({ ...valid, operationType: 'TRANSIT' }).success,
    ).toBe(false);
  });
});

describe('CorrectOperationRequestSchema', () => {
  it('requires the version and a reason, and changes only amount fields', () => {
    expect(
      CorrectOperationRequestSchema.safeParse({
        version: 1,
        reason: 'Fix',
        quantity: '1',
        unitCostDjf: '23010',
      }).success,
    ).toBe(true);
    expect(
      CorrectOperationRequestSchema.safeParse({ version: 1, quantity: '1', unitCostDjf: '1' })
        .success,
    ).toBe(false);
    expect(
      CorrectOperationRequestSchema.safeParse({
        version: 1,
        reason: 'Fix',
        quantity: '1',
        unitCostDjf: '1',
        expenseTypeId: TYPE_ID,
      }).success,
    ).toBe(false);
  });
});

describe('document fields', () => {
  it('map each category to one multipart field and back', () => {
    for (const category of DOCUMENT_CATEGORIES) {
      expect(documentCategoryForField(DOCUMENT_UPLOAD_FIELDS[category])).toBe(category);
    }
    expect(documentCategoryForField('operation')).toBeUndefined();
  });
});

describe('status effect (spec OPS 07)', () => {
  it('follows the order state machine', () => {
    expect(operationStatusPath('PENDING', false)).toEqual(['PROCESSING']);
    expect(operationStatusPath('PENDING', true)).toEqual(['PROCESSING', 'GOODS_IN_FREEZONE']);
    expect(operationStatusPath('PROCESSING', true)).toEqual(['GOODS_IN_FREEZONE']);
    expect(operationStatusPath('PARTIALLY_SHIPPED', true)).toEqual([]);
    expect(acceptsOperations('PARTIALLY_SHIPPED')).toBe(true);
    expect(acceptsOperations('COMPLETED')).toBe(false);
  });
});

describe('OperationListQuerySchema', () => {
  it('defaults to newest operation date first and checks the date range', () => {
    expect(OperationListQuerySchema.parse({})).toMatchObject({
      sort: 'operationDate',
      order: 'desc',
      page: 1,
      expenseTypeId: [],
    });
    expect(
      OperationListQuerySchema.safeParse({ from: '2026-12-10', to: '2026-12-01' }).success,
    ).toBe(false);
  });
});

describe('permissions', () => {
  it('belong to the operations module', () => {
    for (const code of ['operations.view', 'operations.manage', 'operations.correct'] as const) {
      expect(PERMISSION_CATALOGUE[code].module).toBe('operations');
    }
  });
});
