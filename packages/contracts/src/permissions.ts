import { z } from 'zod';

import type { ModuleId } from './modules.js';

interface PermissionDefinition {
  readonly module: ModuleId;
  /** Short name on the User Role screen, e.g. "Manage users". */
  readonly label: string;
  readonly description: string;
}

/**
 * Permission catalogue.
 *
 * Permissions are assigned to departments (client "User Role" screen); a user
 * receives the permissions of their department. Codes are explicit, so
 * administration and finance privileges never depend on a department's name.
 *
 * Each implementation phase adds the codes for the module it delivers. Codes
 * are synchronised into the `permissions` table on every deployment; codes
 * that are new in a release are granted to the Admin department only, and
 * administrators grant them to other departments on the User Role screen.
 *
 * Code format: lowercase dotted `resource.action`, enforced by a database
 * check constraint.
 */
export const PERMISSION_CATALOGUE = {
  'users.view': {
    label: 'View users',
    module: 'identity',
    description: 'View internal user accounts',
  },
  'users.manage': {
    label: 'Manage users',
    module: 'identity',
    description: 'Create, update and disable users, reset credentials and force sign-out',
  },
  'departments.view': {
    label: 'View departments',
    module: 'identity',
    description: 'View departments',
  },
  'departments.manage': {
    label: 'Manage departments',
    module: 'identity',
    description: 'Create, rename and archive departments',
  },
  'department-permissions.manage': {
    label: 'Manage user roles',
    module: 'identity',
    description: 'Assign permissions to departments (User Role)',
  },
  'audit.view': {
    label: 'View audit log',
    module: 'identity',
    description: 'Search audit events',
  },

  // Phase 3 - master data (client "New" and "Setup" menus).
  'company.view': {
    label: 'View company profile',
    module: 'master-data',
    description: 'View the company profile and bank accounts (account numbers masked)',
  },
  'company.manage': {
    label: 'Manage company profile',
    module: 'master-data',
    description: 'Edit the company profile and bank accounts',
  },
  'customers.view': {
    label: 'View customers',
    module: 'master-data',
    description: 'View customers',
  },
  'customers.manage': {
    label: 'Manage customers',
    module: 'master-data',
    description: 'Create, update, archive and restore customers',
  },
  'employees.view': {
    label: 'View employees',
    module: 'master-data',
    description: 'View employees (salary hidden)',
  },
  'employees.manage': {
    label: 'Manage employees',
    module: 'master-data',
    description: 'Create, update, archive and restore employees',
  },
  'employees.salary': {
    label: 'Manage employee salaries',
    module: 'master-data',
    description: 'View and change employee salaries',
  },
  'agents.view': {
    label: 'View agents',
    module: 'master-data',
    description: 'View agents',
  },
  'agents.manage': {
    label: 'Manage agents',
    module: 'master-data',
    description: 'Create, update, archive and restore agents',
  },
  'expense-types.view': {
    label: 'View expense types',
    module: 'master-data',
    description: 'View expense types',
  },
  'expense-types.manage': {
    label: 'Manage expense types',
    module: 'master-data',
    description: 'Create, update, archive and restore expense types',
  },
  'exchange-rates.view': {
    label: 'View exchange rates',
    module: 'master-data',
    description: 'View exchange rates and their history',
  },
  'exchange-rates.manage': {
    label: 'Record exchange rates',
    module: 'master-data',
    description: 'Record new ETB and DJF exchange rates',
  },
  'charge-rates.view': {
    label: 'View charge rates',
    module: 'master-data',
    description: 'View the File Cost and Service Charge rates and their history',
  },
  'charge-rates.manage': {
    label: 'Record charge rates',
    module: 'master-data',
    description: 'Record new File Cost and Service Charge rates',
  },

  // Phase 4 - orders (client "New > Order").
  'orders.view': {
    label: 'View orders',
    module: 'orders',
    description: 'View orders, their containers, automatic charges and status history',
  },
  'orders.manage': {
    label: 'Manage orders',
    module: 'orders',
    description: 'Create orders and update open orders and their containers',
  },

  // Phase 5 - operations and documents (client "Management > Operation").
  'operations.view': {
    label: 'View operations',
    module: 'operations',
    description: 'View operations, their versions and document packages; download documents',
  },
  'operations.manage': {
    label: 'Post operations',
    module: 'operations',
    description: 'Create (post) operations with their documents and upload missing documents',
  },
  'operations.correct': {
    label: 'Correct operations',
    module: 'operations',
    description: 'Correct posted operations: new amount version and replacement documents',
  },

  // Phase 6 - waybills (client "Management > Waybill").
  'waybills.view': {
    label: 'View waybills',
    module: 'waybills',
    description:
      'View waybills, their revisions and history; print or download PDF copies (reprints need a reason)',
  },
  'waybills.manage': {
    label: 'Create waybills',
    module: 'waybills',
    description: 'Create (commit) waybills that allocate containers or bulk quantity of orders',
  },
  'waybills.correct': {
    label: 'Correct waybills',
    module: 'waybills',
    description: 'Correct committed waybills: a new revision of the details with a reason',
  },
  'waybills.reverse': {
    label: 'Reverse waybills',
    module: 'waybills',
    description:
      'Reverse committed waybills (elevated): releases the allocation and recalculates the order status',
  },

  // Phase 7 - financial workflows (client "Deposit" menu, "Customer / Employee
  // Expense" and "Invoicing and Payment"; ADR 0009).
  'finance.view': {
    label: 'View finance',
    module: 'finance',
    description:
      'View the ledger, customer and employee balances and transactions; download their documents',
  },
  'finance.post': {
    label: 'Post deposits and expenses',
    module: 'finance',
    description: 'Post customer and employee deposits and expenses',
  },
  'finance.reverse': {
    label: 'Reverse financial entries',
    module: 'finance',
    description:
      'Reverse posted deposits, expenses and invoice payments (elevated): a linked reversal entry',
  },
  'invoices.view': {
    label: 'View invoices',
    module: 'finance',
    description: 'View internal invoices and their payments; print or download invoice PDFs',
  },
  'invoices.manage': {
    label: 'Manage invoices',
    module: 'finance',
    description: 'Issue internal invoices and cancel invoices without payments',
  },
  'invoices.pay': {
    label: 'Record invoice payments',
    module: 'finance',
    description: 'Record payments against internal invoices (credits the customer balance)',
  },

  // Phase 8 - reports and dashboards (client "Report" menu; ADR 0010). One
  // code per report: viewing a report allows printing it and exporting it as
  // a PDF; downloads of generated reports check the code again.
  'reports.order-dashboard': {
    label: 'Order dashboard report',
    module: 'reports',
    description:
      'Order dashboard: incomplete and completed orders, status counts; print and export',
  },
  'reports.customer-transactions': {
    label: 'Customer transaction report',
    module: 'reports',
    description:
      'Customer transaction report: deposits, payments, order-related and other expenses with balances',
  },
  'reports.employee-transactions': {
    label: 'Employee transaction report',
    module: 'reports',
    description:
      'Employee transaction report: deposits, order-related and other expenses with balances',
  },
  'reports.operation-expenses': {
    label: 'Operation expense report',
    module: 'reports',
    description: 'Operation expense report: operations with their amounts, employees and documents',
  },
  'reports.expenses-by-order': {
    label: 'Expenses by order report',
    module: 'reports',
    description: 'Expenses by order: every amount charged to the customer for each order',
  },
  'reports.customer-operation': {
    label: 'Customer operation report',
    module: 'reports',
    description: 'Customer operation report: invoice-style report of one order and its expenses',
  },
  'dashboard.operations': {
    label: 'Operations dashboard',
    module: 'reports',
    description: 'Operations dashboard on the home page (panels also need their view permissions)',
  },
  'dashboard.finance': {
    label: 'Finance dashboard',
    module: 'reports',
    description: 'Finance dashboard on the home page (panels also need their view permissions)',
  },
  'dashboard.admin': {
    label: 'Admin dashboard',
    module: 'reports',
    description: 'Admin dashboard on the home page (panels also need their view permissions)',
  },
} as const satisfies Record<string, PermissionDefinition>;

export type PermissionCode = keyof typeof PERMISSION_CATALOGUE;

export const PERMISSION_CODES = Object.keys(PERMISSION_CATALOGUE) as [
  PermissionCode,
  ...PermissionCode[],
];

export const PermissionCodeSchema = z.enum(PERMISSION_CODES);

/** Database check constraint mirrors this pattern (see the foundation migration). */
export const PERMISSION_CODE_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;

export function isPermissionCode(value: string): value is PermissionCode {
  return Object.prototype.hasOwnProperty.call(PERMISSION_CATALOGUE, value);
}

export function permissionModule(code: PermissionCode): ModuleId {
  return PERMISSION_CATALOGUE[code].module;
}
