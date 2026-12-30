import { describe, expect, it } from 'vitest';

import {
  CreateDepositRequestSchema,
  CreateExpenseRequestSchema,
  costDetailText,
  CreateInvoiceRequestSchema,
  formatInvoiceNumber,
  formatLedgerNumber,
  formatMoneyUnits,
  formatPaymentNumber,
  invoiceRemainder,
  invoiceStatusFor,
  isManualEntryKind,
  lineAmount,
  moneyUnits,
  ReverseLedgerEntryRequestSchema,
  subtractMoney,
  sumMoney,
  UnitPriceUsdSchema,
} from './finance.js';
import { MONEY_PATTERN } from './fields.js';

const ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('finance numbers', () => {
  it('formats FTX-, INV- and PMT- numbers with six digits', () => {
    expect(formatLedgerNumber(417)).toBe('FTX-000417');
    expect(formatInvoiceNumber(128)).toBe('INV-000128');
    expect(formatPaymentNumber(72)).toBe('PMT-000072');
  });
});

describe('decimal arithmetic (FIN 04)', () => {
  it('converts decimal strings to ten-thousandths and back without floating point', () => {
    expect(moneyUnits('1,250.5')).toBe(12_505_000n);
    expect(moneyUnits('-0.0001')).toBe(-1n);
    expect(formatMoneyUnits(12_505_000n)).toBe('1250.5000');
    expect(formatMoneyUnits(-1n)).toBe('-0.0001');
  });

  it('sums and subtracts at database precision', () => {
    expect(sumMoney(['0.1', '0.2', '1000.0001'])).toBe('1000.3001');
    expect(subtractMoney('170', '498.03')).toBe('-328.0300');
  });

  it('rounds invoice line amounts half up to cents, as the database does (ADR 0013)', () => {
    expect(lineAmount('2', '250')).toBe('500.0000');
    expect(lineAmount('2.5', '33.33')).toBe('83.3300'); // 83.325 → 83.33
    expect(lineAmount('12.345', '6.25')).toBe('77.1600'); // 77.15625
    expect(lineAmount('0.3333', '0.01')).toBe('0.0000'); // 0.003333
    expect(lineAmount('1.5', '0.01')).toBe('0.0200'); // 0.015 half up
  });

  it('accepts prices and amounts in whole cents, with trailing zeros as the API writes them', () => {
    for (const valid of ['250', '250.5', '250.50', '250.5000', '5.6100']) {
      expect(UnitPriceUsdSchema.safeParse(valid).success).toBe(true);
      expect(MONEY_PATTERN.test(valid)).toBe(true);
    }
    for (const invalid of ['5.6148', '250.005', '250.50001']) {
      expect(UnitPriceUsdSchema.safeParse(invalid).success).toBe(false);
      expect(MONEY_PATTERN.test(invalid)).toBe(false);
    }
  });

  it('settles invoices in whole cents: paying the amount shown leaves exactly nothing', () => {
    // The customer shown USD 535.61 pays 535.61 (ADR 0013).
    expect(invoiceRemainder('535.6100', '535.61')).toBe('0.0000');
    expect(invoiceStatusFor('535.6100', '535.61')).toBe('PAID');
    expect(invoiceRemainder('535.62', '535.61')).toBe('0.0100');
    expect(invoiceStatusFor('535.62', '535.61')).toBe('PARTIALLY_PAID');
    expect(invoiceRemainder('100', '143.56')).toBe('-43.5600');
    expect(invoiceStatusFor('100', '143.56')).toBe('PAID');
    expect(invoiceStatusFor('100', '0')).toBe('ISSUED');
    expect(invoiceStatusFor('100', '99.99')).toBe('PARTIALLY_PAID');
    expect(invoiceStatusFor('100', '100')).toBe('PAID');
  });
});

describe('entry kinds (ADR 0009)', () => {
  it('treats deposits, expenses and payments as manual entries', () => {
    expect(isManualEntryKind('DEPOSIT')).toBe(true);
    expect(isManualEntryKind('INVOICE_PAYMENT')).toBe(true);
    expect(isManualEntryKind('ORDER_CHARGE')).toBe(false);
    expect(isManualEntryKind('OPERATION_EXPENSE')).toBe(false);
  });
});

describe('request rules', () => {
  const deposit = {
    accountType: 'CUSTOMER',
    accountId: ID,
    transactionDate: '2026-12-10',
    paymentMethod: 'BANK',
    currency: 'ETB',
    amount: '154,250',
    bankReference: 'TRX-1',
    remarks: '  Advance   deposit ',
  };

  it('normalises a deposit and requires the bank reference for Bank', () => {
    const parsed = CreateDepositRequestSchema.parse(deposit);
    expect(parsed.amount).toBe('154250');
    expect(parsed.remarks).toBe('Advance deposit');
    const missing = CreateDepositRequestSchema.safeParse({ ...deposit, bankReference: '' });
    expect(missing.success).toBe(false);
    expect(
      CreateDepositRequestSchema.safeParse({
        ...deposit,
        paymentMethod: 'CASH',
        bankReference: null,
      }).success,
    ).toBe(true);
  });

  it('refuses amounts with more than 2 decimals or zero', () => {
    expect(CreateDepositRequestSchema.safeParse({ ...deposit, amount: '1.005' }).success).toBe(
      false,
    );
    expect(CreateDepositRequestSchema.safeParse({ ...deposit, amount: '0' }).success).toBe(false);
  });

  it('requires the order of an order-related expense and refuses it for Other', () => {
    const expense = {
      ...deposit,
      paymentMethod: 'CASH',
      expenseScope: 'ORDER',
      expenseTypeId: ID,
      reason: 'Port clearance',
    };
    delete (expense as Partial<typeof expense>).remarks;
    expect(CreateExpenseRequestSchema.safeParse(expense).success).toBe(false);
    expect(CreateExpenseRequestSchema.safeParse({ ...expense, orderId: ID }).success).toBe(true);
    expect(
      CreateExpenseRequestSchema.safeParse({ ...expense, expenseScope: 'OTHER', orderId: ID })
        .success,
    ).toBe(false);
  });

  it('upper-cases the reversal confirmation and refuses the automatic reason', () => {
    const body = {
      reason: 'WRONG_AMOUNT',
      explanation: 'Typo',
      reversalDate: '2026-12-12',
      confirmation: ' ftx-000417 ',
    };
    expect(ReverseLedgerEntryRequestSchema.parse(body).confirmation).toBe('FTX-000417');
    expect(
      ReverseLedgerEntryRequestSchema.safeParse({ ...body, reason: 'SOURCE_CORRECTED' }).success,
    ).toBe(false);
  });

  it('takes up to 200 lines, each billing at most one cost, and a cost only once', () => {
    const invoice = { customerId: ID, orderId: ID, issueDate: '2026-12-11' };
    const line = { description: 'Handling', quantity: '1', unitPriceUsd: '30' };
    const accepts = (lines: unknown[]) =>
      CreateInvoiceRequestSchema.safeParse({ ...invoice, lines }).success;
    expect(accepts(Array.from({ length: 200 }, () => line))).toBe(true);
    expect(accepts(Array.from({ length: 201 }, () => line))).toBe(false);
    expect(accepts([{ ...line, ledgerTransactionId: ID }])).toBe(true);
    expect(accepts([{ ...line, operationId: ID, ledgerTransactionId: ID }])).toBe(false);
    expect(accepts([1, 2].map(() => ({ ...line, operationId: ID })))).toBe(false);
  });

  it('describes how a cost was paid, or nothing for a charge', () => {
    const none = { supplierReference: null, costQuantity: null, unitCostDjf: null };
    expect(costDetailText(none)).toBeNull();
    expect(costDetailText({ ...none, costQuantity: '3.0000', unitCostDjf: '3000.0000' })).toBe(
      '3 × 3,000 DJF',
    );
    expect(
      costDetailText({
        supplierReference: 'INV-77',
        costQuantity: '1.2500',
        unitCostDjf: '1234567.5000',
      }),
    ).toBe('Supplier ref: INV-77 · 1.25 × 1,234,567.50 DJF');
  });

  it('needs at least one invoice line and the linked order for prefilled lines', () => {
    const invoice = { customerId: ID, issueDate: '2026-12-11', lines: [] };
    expect(CreateInvoiceRequestSchema.safeParse(invoice).success).toBe(false);
    const line = { description: 'File Cost', quantity: '1', unitPriceUsd: '30', orderChargeId: ID };
    expect(CreateInvoiceRequestSchema.safeParse({ ...invoice, lines: [line] }).success).toBe(false);
    expect(
      CreateInvoiceRequestSchema.safeParse({ ...invoice, orderId: ID, lines: [line] }).success,
    ).toBe(true);
  });
});
