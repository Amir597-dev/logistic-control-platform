import { describe, expect, it } from 'vitest';

import {
  CreateDepositRequestSchema,
  CreateExpenseRequestSchema,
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
} from './finance.js';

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

  it('rounds invoice line amounts half up to 4 decimals, as the database does', () => {
    expect(lineAmount('2', '250')).toBe('500.0000');
    expect(lineAmount('2.5', '33.333')).toBe('83.3325');
    expect(lineAmount('0.3333', '0.0005')).toBe('0.0002');
    expect(lineAmount('1.5', '0.0001')).toBe('0.0002');
  });

  it('settles invoices at cent precision: a sub-cent remainder neither keeps them open nor is credit', () => {
    // INV-000001: an operation converted from ETB made the total 535.6148, paid 535.61.
    expect(invoiceRemainder('535.6148', '535.61')).toBe('0.0000');
    expect(invoiceStatusFor('535.6148', '535.61')).toBe('PAID');
    expect(invoiceRemainder('535.615', '535.61')).toBe('0.0050');
    expect(invoiceStatusFor('535.615', '535.61')).toBe('PARTIALLY_PAID');
    expect(invoiceRemainder('100', '100.0049')).toBe('0.0000');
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
