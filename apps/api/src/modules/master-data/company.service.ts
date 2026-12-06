import type {
  BankAccount,
  CompanyProfile,
  CreateBankAccountRequest,
  RecordStatusFilter,
  SaveCompanyProfileRequest,
  UpdateBankAccountRequest,
} from '@lcs/contracts';

import type { CommandContext } from '../../http/auth-context.js';
import type { Clock } from '../../lib/clock.js';
import { errors } from '../../lib/errors.js';
import {
  archiveStatusWhere,
  assertVersion,
  isUniqueViolation,
  mapUniqueViolation,
  updateVersioned,
} from '../../lib/persistence.js';
import type { DbClient, Prisma, PrismaClient } from '../../lib/prisma.js';
import { type AuditService, diffFields } from '../audit/index.js';
import { isoOrNull } from './shared.js';

interface CompanyServiceDeps {
  readonly prisma: PrismaClient;
  readonly audit: AuditService;
  readonly clock: Clock;
}

type ProfileRow = Prisma.CompanyProfileGetPayload<object>;
type BankAccountRow = Prisma.CompanyBankAccountGetPayload<object>;

const PROFILE_FIELDS = ['name', 'telephone', 'email', 'tin', 'address'] as const;
const BANK_FIELDS = [
  'bankName',
  'accountName',
  'accountNumber',
  'currency',
  'swiftCode',
  'isPrimary',
] as const;
const ACCOUNT_NUMBER_TAKEN = {
  accountNumber: 'An active bank account with this number already exists',
} as const;

/**
 * Company profile (singleton) and company bank accounts (client
 * "Setup > Company Detail"; spec MDM 01). The profile is the system owner's
 * company; File Number initials belong to customers.
 */
export class CompanyService {
  constructor(private readonly deps: CompanyServiceDeps) {}

  /** Null until the company profile is first saved. */
  async getProfile(): Promise<CompanyProfile | null> {
    const row = await this.deps.prisma.companyProfile.findUnique({ where: { singleton: true } });
    return row ? toProfile(row) : null;
  }

  /** Creates the profile (`version: null`) or updates it. */
  async saveProfile(
    input: SaveCompanyProfileRequest,
    context: CommandContext,
  ): Promise<CompanyProfile> {
    const { prisma, audit } = this.deps;
    const data = {
      name: input.name,
      telephone: input.telephone ?? null,
      email: input.email ?? null,
      tin: input.tin ?? null,
      address: input.address ?? null,
    };
    const saved = await createRaceIsVersionConflict(() =>
      prisma.$transaction(async (tx) => {
        const current = await tx.companyProfile.findUnique({ where: { singleton: true } });
        if (current === null) {
          if (input.version !== null) throw errors.versionConflict();
          const row = await tx.companyProfile.create({ data: { singleton: true, ...data } });
          await audit.record(
            {
              action: 'company.created',
              entityType: 'company',
              entityId: row.id,
              actor: context.actor,
              request: context.request,
              changes: diffFields<Record<string, unknown>>(emptyProfile(), row, [
                ...PROFILE_FIELDS,
              ]),
            },
            tx,
          );
          return row;
        }

        // A null version while a profile exists: someone else created it meanwhile.
        if (input.version === null) throw errors.versionConflict();
        assertVersion(current.version, input.version);
        const version = input.version;
        const row = await updateVersioned(() =>
          tx.companyProfile.update({
            where: { id: current.id, version },
            data: { ...data, version: { increment: 1 } },
          }),
        );
        const changes = diffFields(current, row, [...PROFILE_FIELDS]);
        if (Object.keys(changes).length > 0) {
          await audit.record(
            {
              action: 'company.updated',
              entityType: 'company',
              entityId: row.id,
              actor: context.actor,
              request: context.request,
              changes,
            },
            tx,
          );
        }
        return row;
      }),
    );
    return toProfile(saved);
  }

  // ------------------------------------------------------------- bank accounts

  async listBankAccounts(
    status: RecordStatusFilter,
    context: Pick<CommandContext, 'permissions'>,
  ): Promise<BankAccount[]> {
    const rows = await this.deps.prisma.companyBankAccount.findMany({
      where: archiveStatusWhere(status),
      orderBy: [{ isPrimary: 'desc' }, { bankName: 'asc' }, { createdAt: 'asc' }],
    });
    const reveal = context.permissions.has('company.manage');
    return rows.map((row) => toBankAccount(row, reveal));
  }

  async createBankAccount(
    input: CreateBankAccountRequest,
    context: CommandContext,
  ): Promise<BankAccount> {
    const { prisma, audit } = this.deps;
    const created = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          await this.assertAccountNumberAvailable(tx, input.accountNumber, undefined);
          const isPrimary = input.isPrimary ?? false;
          if (isPrimary) await this.clearPrimary(tx);
          const row = await tx.companyBankAccount.create({
            data: {
              bankName: input.bankName,
              accountName: input.accountName,
              accountNumber: input.accountNumber,
              currency: input.currency,
              swiftCode: input.swiftCode ?? null,
              isPrimary,
            },
          });
          await audit.record(
            {
              action: 'bank-account.created',
              entityType: 'bank-account',
              entityId: row.id,
              actor: context.actor,
              request: context.request,
              changes: diffFields<Record<string, unknown>>(
                emptyBankAccount(),
                row,
                [...BANK_FIELDS],
                {
                  redact: ['accountNumber'],
                },
              ),
            },
            tx,
          );
          return row;
        }),
      ACCOUNT_NUMBER_TAKEN.accountNumber,
      ACCOUNT_NUMBER_TAKEN,
    );
    return toBankAccount(created, true);
  }

  async updateBankAccount(
    id: string,
    input: UpdateBankAccountRequest,
    context: CommandContext,
  ): Promise<BankAccount> {
    const { prisma, audit } = this.deps;
    const updated = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          const current = await loadBankAccount(tx, id);
          assertVersion(current.version, input.version);
          if (current.archivedAt !== null) {
            throw errors.conflict('Restore the bank account before changing it');
          }
          if (input.accountNumber !== undefined) {
            await this.assertAccountNumberAvailable(tx, input.accountNumber, id);
          }
          if (input.isPrimary === true && !current.isPrimary) await this.clearPrimary(tx);

          const data: Prisma.CompanyBankAccountUpdateInput = { version: { increment: 1 } };
          if (input.bankName !== undefined) data.bankName = input.bankName;
          if (input.accountName !== undefined) data.accountName = input.accountName;
          if (input.accountNumber !== undefined) data.accountNumber = input.accountNumber;
          if (input.currency !== undefined) data.currency = input.currency;
          if (input.swiftCode !== undefined) data.swiftCode = input.swiftCode;
          if (input.isPrimary !== undefined) data.isPrimary = input.isPrimary;

          const row = await updateVersioned(() =>
            tx.companyBankAccount.update({ where: { id, version: input.version }, data }),
          );
          const changes = diffFields(current, row, [...BANK_FIELDS], {
            redact: ['accountNumber'],
          });
          if (Object.keys(changes).length > 0) {
            await audit.record(
              {
                action: 'bank-account.updated',
                entityType: 'bank-account',
                entityId: id,
                actor: context.actor,
                request: context.request,
                changes,
              },
              tx,
            );
          }
          return row;
        }),
      ACCOUNT_NUMBER_TAKEN.accountNumber,
      ACCOUNT_NUMBER_TAKEN,
    );
    return toBankAccount(updated, true);
  }

  /** Archiving the primary account leaves the company without a primary account. */
  async archiveBankAccount(
    id: string,
    version: number,
    context: CommandContext,
  ): Promise<BankAccount> {
    const { prisma, audit, clock } = this.deps;
    const archived = await prisma.$transaction(async (tx) => {
      const current = await loadBankAccount(tx, id);
      assertVersion(current.version, version);
      if (current.archivedAt !== null)
        throw errors.conflict('The bank account is already archived');
      const row = await updateVersioned(() =>
        tx.companyBankAccount.update({
          where: { id, version },
          data: { archivedAt: clock.now(), isPrimary: false, version: { increment: 1 } },
        }),
      );
      await audit.record(
        {
          action: 'bank-account.archived',
          entityType: 'bank-account',
          entityId: id,
          actor: context.actor,
          request: context.request,
          changes: diffFields(current, row, ['archivedAt', 'isPrimary']),
        },
        tx,
      );
      return row;
    });
    return toBankAccount(archived, true);
  }

  async restoreBankAccount(
    id: string,
    version: number,
    context: CommandContext,
  ): Promise<BankAccount> {
    const { prisma, audit } = this.deps;
    const restored = await mapUniqueViolation(
      () =>
        prisma.$transaction(async (tx) => {
          const current = await loadBankAccount(tx, id);
          assertVersion(current.version, version);
          if (current.archivedAt === null)
            throw errors.conflict('The bank account is not archived');
          await this.assertAccountNumberAvailable(tx, current.accountNumber, id);
          const row = await updateVersioned(() =>
            tx.companyBankAccount.update({
              where: { id, version },
              data: { archivedAt: null, version: { increment: 1 } },
            }),
          );
          await audit.record(
            {
              action: 'bank-account.restored',
              entityType: 'bank-account',
              entityId: id,
              actor: context.actor,
              request: context.request,
              changes: diffFields(current, row, ['archivedAt']),
            },
            tx,
          );
          return row;
        }),
      ACCOUNT_NUMBER_TAKEN.accountNumber,
      ACCOUNT_NUMBER_TAKEN,
    );
    return toBankAccount(restored, true);
  }

  private async assertAccountNumberAvailable(
    tx: DbClient,
    accountNumber: string,
    exceptId: string | undefined,
  ): Promise<void> {
    const taken = await tx.companyBankAccount.findFirst({
      where: { accountNumber, archivedAt: null, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
      select: { id: true },
    });
    if (taken) throw errors.conflict(ACCOUNT_NUMBER_TAKEN.accountNumber, ACCOUNT_NUMBER_TAKEN);
  }

  /** A new primary account replaces the previous one (at most one primary, enforced by an index). */
  private async clearPrimary(tx: DbClient): Promise<void> {
    await tx.companyBankAccount.updateMany({
      where: { isPrimary: true, archivedAt: null },
      data: { isPrimary: false, version: { increment: 1 } },
    });
  }
}

/** Two first-time saves at once: the singleton index lets only one win; the other must reload. */
async function createRaceIsVersionConflict<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (isUniqueViolation(error)) throw errors.versionConflict();
    throw error;
  }
}

async function loadBankAccount(tx: DbClient, id: string): Promise<BankAccountRow> {
  const row = await tx.companyBankAccount.findUnique({ where: { id } });
  if (!row) throw errors.notFound();
  return row;
}

/** Keeps the last four characters: "****1234". */
export function maskAccountNumber(accountNumber: string): string {
  const compact = accountNumber.replace(/[ -]/g, '');
  return `****${compact.slice(-4)}`;
}

function emptyProfile(): Record<(typeof PROFILE_FIELDS)[number], null> {
  return { name: null, telephone: null, email: null, tin: null, address: null };
}

function emptyBankAccount(): Record<(typeof BANK_FIELDS)[number], null> {
  return {
    bankName: null,
    accountName: null,
    accountNumber: null,
    currency: null,
    swiftCode: null,
    isPrimary: null,
  };
}

function toProfile(row: ProfileRow): CompanyProfile {
  return {
    name: row.name,
    telephone: row.telephone,
    email: row.email,
    tin: row.tin,
    address: row.address,
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  };
}

function toBankAccount(row: BankAccountRow, reveal: boolean): BankAccount {
  return {
    id: row.id,
    bankName: row.bankName,
    accountName: row.accountName,
    accountNumber: reveal ? row.accountNumber : maskAccountNumber(row.accountNumber),
    accountNumberMasked: !reveal,
    currency: row.currency,
    swiftCode: row.swiftCode,
    isPrimary: row.isPrimary,
    archivedAt: isoOrNull(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  };
}
