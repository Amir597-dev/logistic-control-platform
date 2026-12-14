import { z } from 'zod';

import type { ModuleId } from './modules.js';

interface PermissionDefinition {
  readonly module: ModuleId;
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
    module: 'identity',
    description: 'View internal user accounts',
  },
  'users.manage': {
    module: 'identity',
    description: 'Create, update and disable users, reset credentials and force sign-out',
  },
  'departments.view': {
    module: 'identity',
    description: 'View departments',
  },
  'departments.manage': {
    module: 'identity',
    description: 'Create, rename and archive departments',
  },
  'department-permissions.manage': {
    module: 'identity',
    description: 'Assign permissions to departments (User Role)',
  },
  'audit.view': {
    module: 'identity',
    description: 'Search audit events',
  },

  // Phase 3 - master data (client "New" and "Setup" menus).
  'company.view': {
    module: 'master-data',
    description: 'View the company profile and bank accounts (account numbers masked)',
  },
  'company.manage': {
    module: 'master-data',
    description: 'Edit the company profile and bank accounts',
  },
  'customers.view': {
    module: 'master-data',
    description: 'View customers',
  },
  'customers.manage': {
    module: 'master-data',
    description: 'Create, update, archive and restore customers',
  },
  'employees.view': {
    module: 'master-data',
    description: 'View employees (salary hidden)',
  },
  'employees.manage': {
    module: 'master-data',
    description: 'Create, update, archive and restore employees',
  },
  'employees.salary': {
    module: 'master-data',
    description: 'View and change employee salaries',
  },
  'agents.view': {
    module: 'master-data',
    description: 'View agents',
  },
  'agents.manage': {
    module: 'master-data',
    description: 'Create, update, archive and restore agents',
  },
  'expense-types.view': {
    module: 'master-data',
    description: 'View expense types',
  },
  'expense-types.manage': {
    module: 'master-data',
    description: 'Create, update, archive and restore expense types',
  },
  'exchange-rates.view': {
    module: 'master-data',
    description: 'View exchange rates and their history',
  },
  'exchange-rates.manage': {
    module: 'master-data',
    description: 'Record new ETB and DJF exchange rates',
  },
  'charge-rates.view': {
    module: 'master-data',
    description: 'View the File Cost and Service Charge rates and their history',
  },
  'charge-rates.manage': {
    module: 'master-data',
    description: 'Record new File Cost and Service Charge rates',
  },

  // Phase 4 - orders (client "New > Order").
  'orders.view': {
    module: 'orders',
    description: 'View orders, their containers, automatic charges and status history',
  },
  'orders.manage': {
    module: 'orders',
    description: 'Create orders and update open orders and their containers',
  },

  // Phase 5 - operations and documents (client "Management > Operation").
  'operations.view': {
    module: 'operations',
    description: 'View operations, their versions and document packages; download documents',
  },
  'operations.manage': {
    module: 'operations',
    description: 'Create (post) operations with their documents and upload missing documents',
  },
  'operations.correct': {
    module: 'operations',
    description: 'Correct posted operations: new amount version and replacement documents',
  },

  // Phase 6 - waybills (client "Management > Waybill").
  'waybills.view': {
    module: 'waybills',
    description:
      'View waybills, their revisions and history; print or download PDF copies (reprints need a reason)',
  },
  'waybills.manage': {
    module: 'waybills',
    description: 'Create (commit) waybills that allocate containers or bulk quantity of orders',
  },
  'waybills.correct': {
    module: 'waybills',
    description: 'Correct committed waybills: a new revision of the details with a reason',
  },
  'waybills.reverse': {
    module: 'waybills',
    description:
      'Reverse committed waybills (elevated): releases the allocation and recalculates the order status',
  },

  // Phase 7 - financial workflows (client "Deposit" menu, "Customer / Employee
  // Expense" and "Invoicing and Payment"; ADR 0009).
  'finance.view': {
    module: 'finance',
    description:
      'View the ledger, customer and employee balances and transactions; download their documents',
  },
  'finance.post': {
    module: 'finance',
    description: 'Post customer and employee deposits and expenses',
  },
  'finance.reverse': {
    module: 'finance',
    description:
      'Reverse posted deposits, expenses and invoice payments (elevated): a linked reversal entry',
  },
  'invoices.view': {
    module: 'finance',
    description: 'View internal invoices and their payments; print or download invoice PDFs',
  },
  'invoices.manage': {
    module: 'finance',
    description: 'Issue internal invoices and cancel invoices without payments',
  },
  'invoices.pay': {
    module: 'finance',
    description: 'Record payments against internal invoices (credits the customer balance)',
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
