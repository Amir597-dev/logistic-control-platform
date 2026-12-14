import { fileURLToPath } from 'node:url';

import type { Config } from './config/env.js';
import { type Clock, systemClock } from './lib/clock.js';
import type { Logger } from './lib/logger.js';
import { createPrismaClient, type PrismaClient } from './lib/prisma.js';
import { AuditQueryService, AuditService } from './modules/audit/index.js';
import {
  FinanceLookupService,
  InvoiceService,
  LedgerAttachmentStore,
  LedgerPostingService,
  LedgerService,
  LedgerWriter,
  PrismaBalanceReader,
} from './modules/finance/index.js';
import { HealthService } from './modules/health/index.js';
import {
  AuthService,
  DepartmentService,
  LoginThrottleService,
  PasswordHasher,
  SessionService,
  UserService,
} from './modules/identity/index.js';
import {
  AgentService,
  CompanyService,
  CustomerInitials,
  CustomerService,
  EmployeeService,
  ExchangeRateService,
  ExpenseTypeService,
  OrderChargeRateService,
  PrismaEmployeeDirectory,
} from './modules/master-data/index.js';
import {
  OperationDocumentStore,
  OperationLookupService,
  OperationService,
} from './modules/operations/index.js';
import {
  OrderChargeCalculator,
  OrderLookupService,
  OrderProgress,
  OrderService,
  PrismaOpenOrderReader,
} from './modules/orders/index.js';
import {
  DashboardService,
  ReportExportService,
  ReportService,
  ReportWorker,
} from './modules/reporting/index.js';
import {
  PrismaShipmentReader,
  WaybillLookupService,
  WaybillService,
} from './modules/waybills/index.js';
import { IdempotencyStore } from './platform/idempotency.js';
import { createStorageProvider, type StorageProvider } from './platform/storage/index.js';

/** Ended sessions are kept this long for investigation before housekeeping deletes them. */
export const SESSION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface Container {
  readonly config: Config;
  readonly logger: Logger;
  readonly clock: Clock;
  readonly prisma: PrismaClient;
  readonly storage: StorageProvider;
  readonly audit: AuditService;
  readonly auditQuery: AuditQueryService;
  readonly hasher: PasswordHasher;
  readonly sessions: SessionService;
  readonly throttle: LoginThrottleService;
  readonly auth: AuthService;
  readonly departments: DepartmentService;
  readonly users: UserService;
  readonly company: CompanyService;
  readonly customers: CustomerService;
  readonly employees: EmployeeService;
  readonly agents: AgentService;
  readonly expenseTypes: ExpenseTypeService;
  readonly exchangeRates: ExchangeRateService;
  readonly orderChargeRates: OrderChargeRateService;
  readonly orders: OrderService;
  readonly orderLookups: OrderLookupService;
  readonly operations: OperationService;
  readonly operationLookups: OperationLookupService;
  readonly waybills: WaybillService;
  readonly waybillLookups: WaybillLookupService;
  readonly ledger: LedgerService;
  readonly financeLookups: FinanceLookupService;
  readonly invoices: InvoiceService;
  readonly reports: ReportService;
  readonly reportExports: ReportExportService;
  readonly reportWorker: ReportWorker;
  readonly dashboards: DashboardService;
  readonly idempotency: IdempotencyStore;
  readonly health: HealthService;
  dispose(): Promise<void>;
}

export interface ContainerOverrides {
  readonly clock?: Clock;
  readonly prisma?: PrismaClient;
  readonly storage?: StorageProvider;
}

/**
 * Composition root (spec section 9.3): every service receives its
 * dependencies explicitly, so tests can replace the clock, database client or
 * storage provider.
 */
export function createContainer(
  config: Config,
  logger: Logger,
  overrides: ContainerOverrides = {},
): Container {
  const clock = overrides.clock ?? systemClock;
  const prisma = overrides.prisma ?? createPrismaClient(config.database);
  const storage = overrides.storage ?? createStorageProvider(config.storage);

  const audit = new AuditService(prisma);
  const auditQuery = new AuditQueryService(prisma);
  const hasher = new PasswordHasher(config.passwordHashing);
  const sessions = new SessionService(prisma, config.session, config.modules.enabled, clock);
  const throttle = new LoginThrottleService(prisma, config.loginThrottle, clock);
  const auth = new AuthService({ prisma, hasher, sessions, throttle, audit, clock });

  // Identity needs to read employees, which belong to master data: master
  // data supplies the port so identity never imports it (one-way dependency).
  const employeeDirectory = new PrismaEmployeeDirectory();
  const departments = new DepartmentService({
    prisma,
    audit,
    clock,
    employees: employeeDirectory,
    enabledModules: config.modules.enabled,
  });
  const users = new UserService({
    prisma,
    audit,
    clock,
    hasher,
    sessions,
    throttle,
    employees: employeeDirectory,
  });

  // Balances are summed from the ledger (Phase 7); master data reads them
  // through the BalanceReader port that finance implements.
  const balances = new PrismaBalanceReader(prisma);
  // Orders own the orders tables; master data asks them through this port
  // before archiving a customer or agent (one-way dependency).
  const openOrders = new PrismaOpenOrderReader();
  const company = new CompanyService({ prisma, audit, clock });
  const customers = new CustomerService({ prisma, audit, clock, balances, openOrders });
  const employees = new EmployeeService({ prisma, audit, clock, balances, departments, users });
  const agents = new AgentService({ prisma, audit, clock, openOrders });
  const expenseTypes = new ExpenseTypeService({ prisma, audit, clock });
  const exchangeRates = new ExchangeRateService({ prisma, audit, clock });
  const orderChargeRates = new OrderChargeRateService({ prisma, audit, clock });

  const orderCharges = new OrderChargeCalculator(orderChargeRates);
  // Waybills own the shipment tables; orders read shipped totals and the
  // waybill of each container through this port (one-way dependency).
  const shipments = new PrismaShipmentReader();
  // Order charges and operations post to the ledger through ports they
  // declare (OrderChargeLedger, OperationLedger); finance implements them, so
  // neither orders nor operations depend on finance.
  const ledgerWriter = new LedgerWriter(audit);
  const ledgerPostings = new LedgerPostingService({ clock, writer: ledgerWriter });
  const orders = new OrderService({
    prisma,
    audit,
    clock,
    charges: orderCharges,
    shipments,
    ledger: ledgerPostings,
  });
  const orderLookups = new OrderLookupService({ prisma, charges: orderCharges });

  // Operations post through the orders module (status effect) and master data
  // (customer initials, DJF rate); neither of them depends on operations.
  const idempotency = new IdempotencyStore(prisma, clock);
  const maxUploadBytes = config.storage.maxUploadBytes;
  const orderProgress = new OrderProgress({ audit });
  const operations = new OperationService({
    prisma,
    audit,
    clock,
    documents: new OperationDocumentStore(storage, clock, logger),
    idempotency,
    orders: orderProgress,
    customerInitials: new CustomerInitials({ audit, clock }),
    exchangeRates,
    ledger: ledgerPostings,
    maxUploadBytes,
  });
  const operationLookups = new OperationLookupService({ prisma, exchangeRates, maxUploadBytes });

  // Waybills post through the orders module (status effect); orders depend
  // on waybills only through the ShipmentReader port above.
  const waybills = new WaybillService({ prisma, audit, clock, idempotency, orders: orderProgress });
  const waybillLookups = new WaybillLookupService({ prisma });

  // Finance (Phase 7): the ledger, its attachments and internal invoices.
  const attachments = new LedgerAttachmentStore(storage, clock, logger);
  const financeDeps = {
    prisma,
    audit,
    clock,
    writer: ledgerWriter,
    attachments,
    idempotency,
    exchangeRates,
    maxUploadBytes,
  };
  const ledger = new LedgerService(financeDeps);
  const invoices = new InvoiceService(financeDeps);
  const financeLookups = new FinanceLookupService({ prisma, exchangeRates });

  const health = new HealthService({
    prisma,
    storage,
    logger,
    release: config.release,
    migrationsDirectory: fileURLToPath(new URL('../prisma/migrations/', import.meta.url)),
  });

  // Reports and dashboards (Phase 8): read models over the committed records,
  // PDF export jobs and the worker that renders them in this process.
  const reportWorker = new ReportWorker({
    prisma,
    storage,
    audit,
    clock,
    logger,
    enabledModules: config.modules.enabled,
  });
  const reportExports = new ReportExportService({
    prisma,
    audit,
    clock,
    storage,
    onQueued: () => {
      reportWorker.wake();
    },
  });
  const reports = new ReportService({ prisma, audit, clock, exports: reportExports });
  const dashboards = new DashboardService({ prisma, clock, health, throttle, exchangeRates });

  return {
    config,
    logger,
    clock,
    prisma,
    storage,
    audit,
    auditQuery,
    hasher,
    sessions,
    throttle,
    auth,
    departments,
    users,
    company,
    customers,
    employees,
    agents,
    expenseTypes,
    exchangeRates,
    orderChargeRates,
    orders,
    orderLookups,
    operations,
    operationLookups,
    waybills,
    waybillLookups,
    ledger,
    financeLookups,
    invoices,
    reports,
    reportExports,
    reportWorker,
    dashboards,
    idempotency,
    health,
    dispose: async () => {
      await reportWorker.stop();
      storage.close?.();
      await prisma.$disconnect();
    },
  };
}
