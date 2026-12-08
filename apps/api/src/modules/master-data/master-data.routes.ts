import {
  AgentListQuerySchema,
  BankAccountListQuerySchema,
  CreateAgentRequestSchema,
  CreateBankAccountRequestSchema,
  CreateCustomerRequestSchema,
  CreateEmployeeRequestSchema,
  CreateExchangeRateRequestSchema,
  CreateExpenseTypeRequestSchema,
  CreateOrderChargeRateRequestSchema,
  CustomerListQuerySchema,
  EmployeeListQuerySchema,
  ExchangeRateListQuerySchema,
  ExpenseTypeListQuerySchema,
  IdParamsSchema,
  OrderChargeRateListQuerySchema,
  type Page,
  type PermissionCode,
  SaveCompanyProfileRequestSchema,
  UpdateAgentRequestSchema,
  UpdateBankAccountRequestSchema,
  UpdateCustomerRequestSchema,
  UpdateEmployeeRequestSchema,
  UpdateExpenseTypeRequestSchema,
  VersionedActionSchema,
} from '@lcs/contracts';
import { Router } from 'express';
import type { z } from 'zod';

import { type CommandContext, commandContext } from '../../http/auth-context.js';
import { handle } from '../../http/handler.js';
import { requirePermission } from '../../http/middleware/require-auth.js';
import { sendData, sendPage } from '../../http/respond.js';
import type { AgentService } from './agents.service.js';
import type { CompanyService } from './company.service.js';
import type { CustomerService } from './customers.service.js';
import type { EmployeeService } from './employees.service.js';
import type { ExchangeRateService } from './exchange-rates.service.js';
import type { ExpenseTypeService } from './expense-types.service.js';
import type { OrderChargeRateService } from './order-charge-rates.service.js';

export interface MasterDataRouterDeps {
  readonly company: CompanyService;
  readonly customers: CustomerService;
  readonly employees: EmployeeService;
  readonly agents: AgentService;
  readonly expenseTypes: ExpenseTypeService;
  readonly exchangeRates: ExchangeRateService;
  readonly orderChargeRates: OrderChargeRateService;
}

/**
 * The common shape of an archivable master-data resource: list, read,
 * create, update, archive and restore, each behind its permission.
 */
interface ArchivableResource<
  T,
  ListQuery extends z.ZodType,
  CreateBody extends z.ZodType,
  UpdateBody extends z.ZodType,
> {
  readonly path: string;
  readonly view: PermissionCode;
  readonly manage: PermissionCode;
  readonly listQuery: ListQuery;
  readonly createBody: CreateBody;
  readonly updateBody: UpdateBody;
  list(query: z.output<ListQuery>, context: CommandContext): Promise<Page<T>>;
  get(id: string, context: CommandContext): Promise<T>;
  create(body: z.output<CreateBody>, context: CommandContext): Promise<T>;
  update(id: string, body: z.output<UpdateBody>, context: CommandContext): Promise<T>;
  archive(id: string, version: number, context: CommandContext): Promise<T>;
  restore(id: string, version: number, context: CommandContext): Promise<T>;
}

function mountArchivable<
  T,
  ListQuery extends z.ZodType,
  CreateBody extends z.ZodType,
  UpdateBody extends z.ZodType,
>(router: Router, resource: ArchivableResource<T, ListQuery, CreateBody, UpdateBody>): void {
  const { path, view, manage } = resource;

  router.get(
    path,
    requirePermission(view),
    handle({ query: resource.listQuery }, async ({ query }, req, res) => {
      sendPage(res, await resource.list(query, commandContext(req)));
    }),
  );
  router.get(
    `${path}/:id`,
    requirePermission(view),
    handle({ params: IdParamsSchema }, async ({ params }, req, res) => {
      sendData(res, 200, await resource.get(params.id, commandContext(req)));
    }),
  );
  router.post(
    path,
    requirePermission(manage),
    handle({ body: resource.createBody }, async ({ body }, req, res) => {
      sendData(res, 201, await resource.create(body, commandContext(req)));
    }),
  );
  router.patch(
    `${path}/:id`,
    requirePermission(manage),
    handle(
      { params: IdParamsSchema, body: resource.updateBody },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await resource.update(params.id, body, commandContext(req)));
      },
    ),
  );
  router.post(
    `${path}/:id/archive`,
    requirePermission(manage),
    handle(
      { params: IdParamsSchema, body: VersionedActionSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await resource.archive(params.id, body.version, commandContext(req)));
      },
    ),
  );
  router.post(
    `${path}/:id/restore`,
    requirePermission(manage),
    handle(
      { params: IdParamsSchema, body: VersionedActionSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await resource.restore(params.id, body.version, commandContext(req)));
      },
    ),
  );
}

/** Master data under /api/v1 (Phase 3), mounted behind the `master-data` module flag. */
export function createMasterDataRouter(deps: MasterDataRouterDeps): Router {
  const { company, customers, employees, agents, expenseTypes, exchangeRates, orderChargeRates } =
    deps;
  const router = Router();

  // ------------------------------------------------------------------ company

  router.get(
    '/company',
    requirePermission('company.view'),
    handle({}, async (_input, _req, res) => {
      sendData(res, 200, await company.getProfile());
    }),
  );

  router.put(
    '/company',
    requirePermission('company.manage'),
    handle({ body: SaveCompanyProfileRequestSchema }, async ({ body }, req, res) => {
      sendData(res, 200, await company.saveProfile(body, commandContext(req)));
    }),
  );

  router.get(
    '/company/bank-accounts',
    requirePermission('company.view'),
    handle({ query: BankAccountListQuerySchema }, async ({ query }, req, res) => {
      sendData(res, 200, await company.listBankAccounts(query.status, commandContext(req)));
    }),
  );

  router.post(
    '/company/bank-accounts',
    requirePermission('company.manage'),
    handle({ body: CreateBankAccountRequestSchema }, async ({ body }, req, res) => {
      sendData(res, 201, await company.createBankAccount(body, commandContext(req)));
    }),
  );

  router.patch(
    '/company/bank-accounts/:id',
    requirePermission('company.manage'),
    handle(
      { params: IdParamsSchema, body: UpdateBankAccountRequestSchema },
      async ({ params, body }, req, res) => {
        sendData(res, 200, await company.updateBankAccount(params.id, body, commandContext(req)));
      },
    ),
  );

  router.post(
    '/company/bank-accounts/:id/archive',
    requirePermission('company.manage'),
    handle(
      { params: IdParamsSchema, body: VersionedActionSchema },
      async ({ params, body }, req, res) => {
        sendData(
          res,
          200,
          await company.archiveBankAccount(params.id, body.version, commandContext(req)),
        );
      },
    ),
  );

  router.post(
    '/company/bank-accounts/:id/restore',
    requirePermission('company.manage'),
    handle(
      { params: IdParamsSchema, body: VersionedActionSchema },
      async ({ params, body }, req, res) => {
        sendData(
          res,
          200,
          await company.restoreBankAccount(params.id, body.version, commandContext(req)),
        );
      },
    ),
  );

  // ------------------------------------------------------- archivable records

  mountArchivable(router, {
    path: '/customers',
    view: 'customers.view',
    manage: 'customers.manage',
    listQuery: CustomerListQuerySchema,
    createBody: CreateCustomerRequestSchema,
    updateBody: UpdateCustomerRequestSchema,
    list: (query) => customers.list(query),
    get: (id) => customers.get(id),
    create: (body, context) => customers.create(body, context),
    update: (id, body, context) => customers.update(id, body, context),
    archive: (id, version, context) => customers.archive(id, version, context),
    restore: (id, version, context) => customers.restore(id, version, context),
  });

  mountArchivable(router, {
    path: '/employees',
    view: 'employees.view',
    manage: 'employees.manage',
    listQuery: EmployeeListQuerySchema,
    createBody: CreateEmployeeRequestSchema,
    updateBody: UpdateEmployeeRequestSchema,
    list: (query, context) => employees.list(query, context),
    get: (id, context) => employees.get(id, context),
    create: (body, context) => employees.create(body, context),
    update: (id, body, context) => employees.update(id, body, context),
    archive: (id, version, context) => employees.archive(id, version, context),
    restore: (id, version, context) => employees.restore(id, version, context),
  });

  mountArchivable(router, {
    path: '/agents',
    view: 'agents.view',
    manage: 'agents.manage',
    listQuery: AgentListQuerySchema,
    createBody: CreateAgentRequestSchema,
    updateBody: UpdateAgentRequestSchema,
    list: (query) => agents.list(query),
    get: (id) => agents.get(id),
    create: (body, context) => agents.create(body, context),
    update: (id, body, context) => agents.update(id, body, context),
    archive: (id, version, context) => agents.archive(id, version, context),
    restore: (id, version, context) => agents.restore(id, version, context),
  });

  mountArchivable(router, {
    path: '/expense-types',
    view: 'expense-types.view',
    manage: 'expense-types.manage',
    listQuery: ExpenseTypeListQuerySchema,
    createBody: CreateExpenseTypeRequestSchema,
    updateBody: UpdateExpenseTypeRequestSchema,
    list: (query) => expenseTypes.list(query),
    get: (id) => expenseTypes.get(id),
    create: (body, context) => expenseTypes.create(body, context),
    update: (id, body, context) => expenseTypes.update(id, body, context),
    archive: (id, version, context) => expenseTypes.archive(id, version, context),
    restore: (id, version, context) => expenseTypes.restore(id, version, context),
  });

  // ----------------------------------------------------------- exchange rates

  router.get(
    '/exchange-rates/current',
    requirePermission('exchange-rates.view'),
    handle({}, async (_input, _req, res) => {
      sendData(res, 200, await exchangeRates.current());
    }),
  );

  router.get(
    '/exchange-rates',
    requirePermission('exchange-rates.view'),
    handle({ query: ExchangeRateListQuerySchema }, async ({ query }, _req, res) => {
      sendPage(res, await exchangeRates.list(query));
    }),
  );

  router.post(
    '/exchange-rates',
    requirePermission('exchange-rates.manage'),
    handle({ body: CreateExchangeRateRequestSchema }, async ({ body }, req, res) => {
      sendData(res, 201, await exchangeRates.record(body, commandContext(req)));
    }),
  );

  // ------------------------------------------------------- order charge rates

  router.get(
    '/order-charge-rates/current',
    requirePermission('charge-rates.view'),
    handle({}, async (_input, _req, res) => {
      sendData(res, 200, await orderChargeRates.current());
    }),
  );

  router.get(
    '/order-charge-rates',
    requirePermission('charge-rates.view'),
    handle({ query: OrderChargeRateListQuerySchema }, async ({ query }, _req, res) => {
      sendPage(res, await orderChargeRates.list(query));
    }),
  );

  router.post(
    '/order-charge-rates',
    requirePermission('charge-rates.manage'),
    handle({ body: CreateOrderChargeRateRequestSchema }, async ({ body }, req, res) => {
      sendData(res, 201, await orderChargeRates.record(body, commandContext(req)));
    }),
  );

  return router;
}
