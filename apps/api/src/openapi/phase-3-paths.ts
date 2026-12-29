import {
  AgentListQuerySchema,
  AgentSchema,
  AuditEventListQuerySchema,
  AuditEventSchema,
  BankAccountListQuerySchema,
  BankAccountSchema,
  CompanyProfileSchema,
  CreateAgentRequestSchema,
  CreateBankAccountRequestSchema,
  CreateCustomerRequestSchema,
  CreateDepartmentRequestSchema,
  CreateEmployeeRequestSchema,
  CreateExchangeRateRequestSchema,
  CreateExpenseTypeRequestSchema,
  CreateUserRequestSchema,
  CurrentExchangeRatesSchema,
  CustomerListQuerySchema,
  CustomerSchema,
  DepartmentListQuerySchema,
  DepartmentPermissionsSchema,
  DepartmentSchema,
  EmployeeListQuerySchema,
  EmployeeSchema,
  ExchangeRateListQuerySchema,
  ExchangeRateSchema,
  ExpenseTypeListQuerySchema,
  ExpenseTypeSchema,
  ForceSignOutResultSchema,
  LinkableEmployeeQuerySchema,
  LinkableEmployeeSchema,
  type PermissionCode,
  PermissionCodeParamsSchema,
  PermissionMatrixSchema,
  ReplaceDepartmentPermissionsRequestSchema,
  ResetUserPasswordRequestSchema,
  SaveCompanyProfileRequestSchema,
  SetUserStatusRequestSchema,
  UpdateAgentRequestSchema,
  UpdateBankAccountRequestSchema,
  UpdateCustomerRequestSchema,
  UpdateDepartmentRequestSchema,
  UpdateEmployeeRequestSchema,
  UpdateExpenseTypeRequestSchema,
  UpdatePermissionDepartmentsRequestSchema,
  UpdateUserRequestSchema,
  UserAccountSchema,
  UserListQuerySchema,
  VersionedActionSchema,
  CreateOrderChargeRateRequestSchema,
  CurrentOrderChargeRatesSchema,
  OrderChargeRateListQuerySchema,
  OrderChargeRateSchema,
} from '@lcs/contracts';
import { z } from 'zod';

import { type JsonSchema, operation, VALIDATION, WRITE_ERRORS } from './builders.js';

const ARCHIVE_ERRORS = {
  '409': 'CONFLICT (already archived or a rule blocks it) or VERSION_CONFLICT',
  '422': 'VALIDATION_ERROR',
} as const;

interface ArchivableDocs {
  readonly tag: string;
  readonly noun: string;
  readonly view: PermissionCode;
  readonly manage: PermissionCode;
  readonly item: z.ZodType;
  readonly listQuery: z.ZodType;
  readonly createBody: z.ZodType;
  readonly updateBody: z.ZodType;
  readonly notes?: string;
}

/** The six operations every archivable master-data resource offers. */
function archivablePaths(path: string, docs: ArchivableDocs): Record<string, JsonSchema> {
  const { tag, noun, view, manage, item } = docs;
  return {
    [path]: {
      get: operation({
        tag,
        summary: `List ${noun}s (search, filter, sort, paginate)`,
        description: 'Active records by default; `status=archived` or `status=all` for others.',
        permissions: [view],
        query: docs.listQuery,
        response: item,
        page: true,
        errors: VALIDATION,
      }),
      post: operation({
        tag,
        summary: `Create a ${noun}`,
        description: docs.notes,
        permissions: [manage],
        mutation: true,
        body: docs.createBody,
        response: item,
        status: '201',
        errors: WRITE_ERRORS,
      }),
    },
    [`${path}/{id}`]: {
      get: operation({
        tag,
        summary: `Read a ${noun}`,
        permissions: [view],
        withId: true,
        response: item,
      }),
      patch: operation({
        tag,
        summary: `Update a ${noun}`,
        description: 'Send the `version` that was read; omitted fields are unchanged.',
        permissions: [manage],
        mutation: true,
        withId: true,
        body: docs.updateBody,
        response: item,
        errors: WRITE_ERRORS,
      }),
    },
    [`${path}/{id}/archive`]: {
      post: operation({
        tag,
        summary: `Archive a ${noun}`,
        description: 'Archived records leave selection lists but keep their history.',
        permissions: [manage],
        mutation: true,
        withId: true,
        body: VersionedActionSchema,
        response: item,
        errors: ARCHIVE_ERRORS,
      }),
    },
    [`${path}/{id}/restore`]: {
      post: operation({
        tag,
        summary: `Restore an archived ${noun}`,
        permissions: [manage],
        mutation: true,
        withId: true,
        body: VersionedActionSchema,
        response: item,
        errors: ARCHIVE_ERRORS,
      }),
    },
  };
}

export function administrationPaths(): Record<string, JsonSchema> {
  return {
    '/departments': {
      get: operation({
        tag: 'Departments',
        summary: 'List departments with active user and employee counts',
        permissions: ['departments.view', 'employees.view', 'employees.manage'],
        query: DepartmentListQuerySchema,
        response: z.array(DepartmentSchema),
        errors: VALIDATION,
      }),
      post: operation({
        tag: 'Departments',
        summary: 'Create a department (its code is derived from the name)',
        permissions: ['departments.manage'],
        mutation: true,
        body: CreateDepartmentRequestSchema,
        response: DepartmentSchema,
        status: '201',
        errors: WRITE_ERRORS,
      }),
    },
    '/departments/{id}': {
      get: operation({
        tag: 'Departments',
        summary: 'Read a department',
        permissions: ['departments.view'],
        withId: true,
        response: DepartmentSchema,
      }),
      patch: operation({
        tag: 'Departments',
        summary: 'Rename a department',
        permissions: ['departments.manage'],
        mutation: true,
        withId: true,
        body: UpdateDepartmentRequestSchema,
        response: DepartmentSchema,
        errors: WRITE_ERRORS,
      }),
    },
    '/departments/{id}/archive': {
      post: operation({
        tag: 'Departments',
        summary: 'Archive a department',
        description:
          'Refused for Admin, Operation and Finance, for departments with active users or ' +
          'employees, and when no administrator would remain.',
        permissions: ['departments.manage'],
        mutation: true,
        withId: true,
        body: VersionedActionSchema,
        response: DepartmentSchema,
        errors: ARCHIVE_ERRORS,
      }),
    },
    '/departments/{id}/restore': {
      post: operation({
        tag: 'Departments',
        summary: 'Restore an archived department',
        permissions: ['departments.manage'],
        mutation: true,
        withId: true,
        body: VersionedActionSchema,
        response: DepartmentSchema,
        errors: ARCHIVE_ERRORS,
      }),
    },
    '/department-permissions': {
      get: operation({
        tag: 'User Role',
        summary: 'Permission catalogue and the grants of every active department',
        permissions: ['department-permissions.manage', 'departments.view'],
        response: PermissionMatrixSchema,
      }),
    },
    '/departments/{id}/permissions': {
      put: operation({
        tag: 'User Role',
        summary: "Replace a department's permissions",
        description:
          'Takes effect on the next request of every user in the department. Refused when no ' +
          'active user could still manage users and permissions.',
        permissions: ['department-permissions.manage'],
        mutation: true,
        withId: true,
        body: ReplaceDepartmentPermissionsRequestSchema,
        response: DepartmentPermissionsSchema,
        errors: WRITE_ERRORS,
      }),
    },
    '/permissions/{code}/departments': {
      put: operation({
        tag: 'User Role',
        summary: 'Grant or withdraw one permission for several departments',
        description:
          'Lists only the departments whose grant changes, each with the version that was read. ' +
          'All changes are saved together or none is; refused when no active user could still ' +
          'manage users and permissions.',
        permissions: ['department-permissions.manage'],
        mutation: true,
        params: PermissionCodeParamsSchema,
        body: UpdatePermissionDepartmentsRequestSchema,
        response: z.array(DepartmentPermissionsSchema),
        errors: { ...WRITE_ERRORS, '404': 'NOT_FOUND (a listed department does not exist)' },
      }),
    },
    '/users': {
      get: operation({
        tag: 'Users',
        summary: 'List user accounts',
        description:
          '`status` and `departmentId` accept several comma-separated values ' +
          '(`status=ACTIVE,DISABLED`); missing means all.',
        permissions: ['users.view'],
        query: UserListQuerySchema,
        response: UserAccountSchema,
        page: true,
        errors: VALIDATION,
      }),
      post: operation({
        tag: 'Users',
        summary: 'Create an account for an employee',
        description:
          "The account takes the employee's department. The temporary password must meet the " +
          'password policy and is replaced by the user at the first sign-in.',
        permissions: ['users.manage'],
        mutation: true,
        body: CreateUserRequestSchema,
        response: UserAccountSchema,
        status: '201',
        errors: { ...WRITE_ERRORS, '422': 'VALIDATION_ERROR or PASSWORD_POLICY_VIOLATION' },
      }),
    },
    '/users/linkable-employees': {
      get: operation({
        tag: 'Users',
        summary: 'Active employees without an account (up to 50)',
        permissions: ['users.manage'],
        query: LinkableEmployeeQuerySchema,
        response: z.array(LinkableEmployeeSchema),
        errors: VALIDATION,
      }),
    },
    '/users/{id}': {
      get: operation({
        tag: 'Users',
        summary: 'Read a user account',
        permissions: ['users.view'],
        withId: true,
        response: UserAccountSchema,
      }),
      patch: operation({
        tag: 'Users',
        summary: 'Change the display name or linked employee',
        permissions: ['users.manage'],
        mutation: true,
        withId: true,
        body: UpdateUserRequestSchema,
        response: UserAccountSchema,
        errors: WRITE_ERRORS,
      }),
    },
    '/users/{id}/status': {
      post: operation({
        tag: 'Users',
        summary: 'Disable (ending every session) or enable an account',
        permissions: ['users.manage'],
        mutation: true,
        withId: true,
        body: SetUserStatusRequestSchema,
        response: UserAccountSchema,
        errors: WRITE_ERRORS,
      }),
    },
    '/users/{id}/reset-password': {
      post: operation({
        tag: 'Users',
        summary: 'Set a temporary password, end every session and clear the lockout',
        permissions: ['users.manage'],
        mutation: true,
        withId: true,
        body: ResetUserPasswordRequestSchema,
        response: UserAccountSchema,
        errors: { ...WRITE_ERRORS, '422': 'VALIDATION_ERROR or PASSWORD_POLICY_VIOLATION' },
      }),
    },
    '/users/{id}/sign-out': {
      post: operation({
        tag: 'Users',
        summary: 'End every session of the user',
        permissions: ['users.manage'],
        mutation: true,
        withId: true,
        response: ForceSignOutResultSchema,
      }),
    },
    '/audit-events': {
      get: operation({
        tag: 'Audit',
        summary: 'Search the audit trail, newest first',
        description:
          '`search` finds text in the username, action, record type or record id. ' +
          '`actor`, `action` and `entityType` take comma-separated lists; an action matches ' +
          'as a prefix (for example `user.`). `from` is inclusive and `to` ' +
          'exclusive, as whole days in Africa/Addis_Ababa.',
        permissions: ['audit.view'],
        query: AuditEventListQuerySchema,
        response: AuditEventSchema,
        page: true,
        errors: VALIDATION,
      }),
    },
    '/audit-events/usernames': {
      get: operation({
        tag: 'Audit',
        summary: 'Usernames that appear in the audit trail, to filter by',
        permissions: ['audit.view'],
        response: z.array(z.string()),
      }),
    },
  };
}

export function masterDataPaths(): Record<string, JsonSchema> {
  return {
    '/company': {
      get: operation({
        tag: 'Company',
        summary: 'Company profile (null until first saved)',
        permissions: ['company.view'],
        response: CompanyProfileSchema.nullable(),
      }),
      put: operation({
        tag: 'Company',
        summary: 'Create (`version: null`) or update the company profile',
        description: 'The system owner’s company, shown on invoices and reports.',
        permissions: ['company.manage'],
        mutation: true,
        body: SaveCompanyProfileRequestSchema,
        response: CompanyProfileSchema,
        errors: WRITE_ERRORS,
      }),
    },
    '/company/bank-accounts': {
      get: operation({
        tag: 'Company',
        summary: 'Company bank accounts',
        description:
          'Account numbers are masked except the last four characters without `company.manage`.',
        permissions: ['company.view'],
        query: BankAccountListQuerySchema,
        response: z.array(BankAccountSchema),
        errors: VALIDATION,
      }),
      post: operation({
        tag: 'Company',
        summary: 'Add a bank account (a new primary account replaces the previous one)',
        permissions: ['company.manage'],
        mutation: true,
        body: CreateBankAccountRequestSchema,
        response: BankAccountSchema,
        status: '201',
        errors: WRITE_ERRORS,
      }),
    },
    '/company/bank-accounts/{id}': {
      patch: operation({
        tag: 'Company',
        summary: 'Update a bank account',
        permissions: ['company.manage'],
        mutation: true,
        withId: true,
        body: UpdateBankAccountRequestSchema,
        response: BankAccountSchema,
        errors: WRITE_ERRORS,
      }),
    },
    '/company/bank-accounts/{id}/archive': {
      post: operation({
        tag: 'Company',
        summary: 'Archive a bank account',
        permissions: ['company.manage'],
        mutation: true,
        withId: true,
        body: VersionedActionSchema,
        response: BankAccountSchema,
        errors: ARCHIVE_ERRORS,
      }),
    },
    '/company/bank-accounts/{id}/restore': {
      post: operation({
        tag: 'Company',
        summary: 'Restore a bank account',
        permissions: ['company.manage'],
        mutation: true,
        withId: true,
        body: VersionedActionSchema,
        response: BankAccountSchema,
        errors: ARCHIVE_ERRORS,
      }),
    },
    ...archivablePaths('/customers', {
      tag: 'Customers',
      noun: 'customer',
      view: 'customers.view',
      manage: 'customers.manage',
      item: CustomerSchema,
      listQuery: CustomerListQuerySchema,
      createBody: CreateCustomerRequestSchema,
      updateBody: UpdateCustomerRequestSchema,
      notes:
        'The company name must be unique among active customers, ignoring case and spacing. ' +
        'The initials (2 to 5 letters) prefix the customer’s operation File Numbers, e.g. ST-000001. ' +
        'The system generates them from the company name, unique across all customers, archived ' +
        'ones included, and again when the name changes, until the first File Number is issued.',
    }),
    ...archivablePaths('/employees', {
      tag: 'Employees',
      noun: 'employee',
      view: 'employees.view',
      manage: 'employees.manage',
      item: EmployeeSchema,
      listQuery: EmployeeListQuerySchema,
      createBody: CreateEmployeeRequestSchema,
      updateBody: UpdateEmployeeRequestSchema,
      notes:
        'Sending `salary` requires `employees.salary`. Changing the department moves the linked ' +
        'user account too.',
    }),
    ...archivablePaths('/agents', {
      tag: 'Agents',
      noun: 'agent',
      view: 'agents.view',
      manage: 'agents.manage',
      item: AgentSchema,
      listQuery: AgentListQuerySchema,
      createBody: CreateAgentRequestSchema,
      updateBody: UpdateAgentRequestSchema,
    }),
    ...archivablePaths('/expense-types', {
      tag: 'Expense types',
      noun: 'expense type',
      view: 'expense-types.view',
      manage: 'expense-types.manage',
      item: ExpenseTypeSchema,
      listQuery: ExpenseTypeListQuerySchema,
      createBody: CreateExpenseTypeRequestSchema,
      updateBody: UpdateExpenseTypeRequestSchema,
      notes: 'Default values are in US dollars. System types cannot be archived.',
    }),
    '/exchange-rates': {
      get: operation({
        tag: 'Exchange rates',
        summary: 'Rate history, newest effective date first',
        permissions: ['exchange-rates.view'],
        query: ExchangeRateListQuerySchema,
        response: ExchangeRateSchema,
        page: true,
        errors: VALIDATION,
      }),
      post: operation({
        tag: 'Exchange rates',
        summary: 'Record a rate as units of ETB or DJF per 1 USD',
        description: 'History is append-only. The effective date cannot be in the future.',
        permissions: ['exchange-rates.manage'],
        mutation: true,
        body: CreateExchangeRateRequestSchema,
        response: ExchangeRateSchema,
        status: '201',
        errors: VALIDATION,
      }),
    },
    '/exchange-rates/current': {
      get: operation({
        tag: 'Exchange rates',
        summary: 'Rates in force today (Africa/Addis_Ababa)',
        permissions: ['exchange-rates.view'],
        response: CurrentExchangeRatesSchema,
      }),
    },
    '/order-charge-rates': {
      get: operation({
        tag: 'Order charge rates',
        summary: 'File Cost and Service Charge rate history, newest effective date first',
        permissions: ['charge-rates.view'],
        query: OrderChargeRateListQuerySchema,
        response: OrderChargeRateSchema,
        page: true,
        errors: VALIDATION,
      }),
      post: operation({
        tag: 'Order charge rates',
        summary: 'Record a USD rate for File Cost or the Service Charge',
        description:
          'History is append-only: a change is a new rate. The effective date may be in the ' +
          'future to schedule a change. An order uses the rate in force on its order date.',
        permissions: ['charge-rates.manage'],
        mutation: true,
        body: CreateOrderChargeRateRequestSchema,
        response: OrderChargeRateSchema,
        status: '201',
        errors: VALIDATION,
      }),
    },
    '/order-charge-rates/current': {
      get: operation({
        tag: 'Order charge rates',
        summary: 'Rates in force today (Africa/Addis_Ababa) and the next scheduled change',
        permissions: ['charge-rates.view'],
        response: CurrentOrderChargeRatesSchema,
      }),
    },
  };
}
