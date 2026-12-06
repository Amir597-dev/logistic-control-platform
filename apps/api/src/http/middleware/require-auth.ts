import type { PermissionCode } from '@lcs/contracts';
import type { RequestHandler } from 'express';

import { errors } from '../../lib/errors.js';
import { getAuth } from '../auth-context.js';

interface RequireAuthOptions {
  /**
   * Allow the request while the user still has to replace a temporary
   * password. Only the session endpoints (me, logout, change-password) use this.
   */
  readonly allowPendingPasswordChange?: boolean;
}

/** 401 without a valid session; 403 while a password change is pending. */
export function requireAuth(options: RequireAuthOptions = {}): RequestHandler {
  return (req, _res, next) => {
    const auth = getAuth(req);
    if (auth.user.mustChangePassword && options.allowPendingPasswordChange !== true) {
      throw errors.passwordChangeRequired();
    }
    next();
  };
}

/**
 * Server-side permission enforcement (IAM 03 / IAM 08). Every listed
 * permission is required. The UI hides actions the user cannot perform, but
 * this check is what protects the data.
 */
export function requirePermission(
  first: PermissionCode,
  ...rest: readonly PermissionCode[]
): RequestHandler {
  const required = [first, ...rest];
  return (req, _res, next) => {
    const auth = getAuth(req);
    if (auth.user.mustChangePassword) throw errors.passwordChangeRequired();
    if (!required.every((code) => auth.permissions.has(code))) throw errors.forbidden();
    next();
  };
}

/**
 * Allows the request when the user holds at least one of the listed
 * permissions. Used for reference lists that several screens need, for
 * example the department list on both the Department and Employee pages.
 */
export function requireAnyPermission(
  first: PermissionCode,
  ...rest: readonly PermissionCode[]
): RequestHandler {
  const accepted = [first, ...rest];
  return (req, _res, next) => {
    const auth = getAuth(req);
    if (auth.user.mustChangePassword) throw errors.passwordChangeRequired();
    if (!accepted.some((code) => auth.permissions.has(code))) throw errors.forbidden();
    next();
  };
}
