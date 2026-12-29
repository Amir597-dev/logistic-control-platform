/**
 * Every record type an audit event can name (its `entityType`), with the name
 * shown in the log. Keep it complete: "View audit" links filter by these.
 */
export const AUDIT_RECORD_TYPE_LABELS = {
  agent: 'Agent',
  'bank-account': 'Bank account',
  company: 'Company',
  customer: 'Customer',
  department: 'Department',
  employee: 'Employee',
  'exchange-rate': 'Exchange rate',
  'expense-type': 'Expense type',
  invoice: 'Invoice',
  'ledger-transaction': 'Ledger transaction',
  operation: 'Operation',
  order: 'Order',
  'order-charge-rate': 'Charge rate',
  report: 'Report',
  'report-export': 'Report export',
  system: 'System',
  user: 'User',
  waybill: 'Waybill',
} as const;
