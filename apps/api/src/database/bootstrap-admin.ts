import { normalizeUsername, USERNAME_POLICY } from '@lcs/contracts';

import type { PrismaClient } from '../lib/prisma.js';
import type { AuditService } from '../modules/audit/index.js';
import { checkPasswordPolicy, type PasswordHasher } from '../modules/identity/index.js';
import { ADMIN_DEPARTMENT_CODE } from './reference-data.js';
import { OPERATOR_TRANSACTION_OPTIONS } from './transaction-options.js';

export interface BootstrapAdminInput {
  readonly username: string;
  readonly password: string;
  readonly displayName: string;
}

export type BootstrapAdminResult =
  | { readonly status: 'created'; readonly userId: string }
  | { readonly status: 'skipped'; readonly reason: string };

/**
 * Creates the first administrator in an empty system. There is no public
 * registration (IAM 01), so this is the only way to obtain the first account.
 * The command refuses to run once any user exists, and the account must
 * replace its temporary password at first sign-in.
 */
export async function bootstrapAdmin(
  deps: {
    readonly prisma: PrismaClient;
    readonly hasher: PasswordHasher;
    readonly audit: AuditService;
  },
  input: BootstrapAdminInput,
): Promise<BootstrapAdminResult> {
  const username = normalizeUsername(input.username);
  const displayName = input.displayName.trim();

  if (
    username.length < USERNAME_POLICY.minLength ||
    username.length > USERNAME_POLICY.maxLength ||
    !USERNAME_POLICY.pattern.test(username)
  ) {
    throw new Error(
      `Username must be ${USERNAME_POLICY.minLength}-${USERNAME_POLICY.maxLength} characters: letters, digits, dot, dash or underscore`,
    );
  }
  if (displayName.length === 0 || displayName.length > 100) {
    throw new Error('Display name must be 1-100 characters');
  }
  const violations = checkPasswordPolicy(input.password, { username, displayName });
  if (violations.length > 0) {
    throw new Error(`Password rejected: ${violations.join('; ')}`);
  }

  if ((await deps.prisma.user.count()) > 0) {
    return {
      status: 'skipped',
      reason: 'Users already exist; create further users in the application',
    };
  }

  const passwordHash = await deps.hasher.hash(input.password);

  return deps.prisma.$transaction(async (tx) => {
    const admin = await tx.department.findFirst({
      where: { code: ADMIN_DEPARTMENT_CODE, archivedAt: null },
    });
    if (!admin) throw new Error('Run "db:sync" first: the Admin department does not exist');

    const user = await tx.user.create({
      data: {
        username,
        usernameNormalized: username,
        displayName,
        passwordHash,
        departmentId: admin.id,
        mustChangePassword: true,
      },
      select: { id: true },
    });

    await deps.audit.record(
      {
        action: 'user.bootstrap-admin.created',
        entityType: 'user',
        entityId: user.id,
        actor: null,
        metadata: { username, department: ADMIN_DEPARTMENT_CODE },
      },
      tx,
    );
    return { status: 'created', userId: user.id } as const;
  }, OPERATOR_TRANSACTION_OPTIONS);
}
