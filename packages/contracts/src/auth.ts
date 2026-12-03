import { z } from 'zod';

import { ModuleIdSchema } from './modules.js';
import { PermissionCodeSchema } from './permissions.js';

/**
 * Password baseline from spec section 4.3. Length is the main rule (NIST
 * SP 800-63B style); there are no composition rules. The upper bound protects
 * the password hasher from oversized input.
 */
export const PASSWORD_POLICY = {
  minLength: 12,
  maxLength: 128,
} as const;

/** Login identifiers are case-insensitive and stored normalised (trimmed, lowercase). */
export const USERNAME_POLICY = {
  minLength: 3,
  maxLength: 64,
  pattern: /^[a-z0-9._-]+$/,
} as const;

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * The login request deliberately does not apply the username pattern: any
 * malformed identifier must produce the same generic failure as a wrong
 * password so the response does not reveal which accounts exist.
 */
export const LoginRequestSchema = z.strictObject({
  username: z.string().trim().min(1).max(USERNAME_POLICY.maxLength),
  password: z.string().min(1).max(PASSWORD_POLICY.maxLength),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const ChangePasswordRequestSchema = z.strictObject({
  currentPassword: z.string().min(1).max(PASSWORD_POLICY.maxLength),
  newPassword: z.string().min(PASSWORD_POLICY.minLength).max(PASSWORD_POLICY.maxLength),
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

export const AuthenticatedUserSchema = z.object({
  id: z.uuid(),
  username: z.string(),
  displayName: z.string(),
  department: z.object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
  }),
  mustChangePassword: z.boolean(),
});
export type AuthenticatedUser = z.infer<typeof AuthenticatedUserSchema>;

export const SessionInfoSchema = z.object({
  idleExpiresAt: z.iso.datetime(),
  absoluteExpiresAt: z.iso.datetime(),
});

/**
 * Returned by `POST /auth/login`, `GET /auth/me` and
 * `POST /auth/change-password`. `permissions` are already filtered to enabled
 * modules; the UI uses them to hide navigation and actions, while the API
 * enforces them independently on every request.
 */
export const AuthSessionSchema = z.object({
  user: AuthenticatedUserSchema,
  permissions: z.array(PermissionCodeSchema),
  modules: z.array(ModuleIdSchema),
  csrfToken: z.string(),
  session: SessionInfoSchema,
});
export type AuthSession = z.infer<typeof AuthSessionSchema>;
