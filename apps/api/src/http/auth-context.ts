import type { PermissionCode } from '@lcs/contracts';
import type { Request } from 'express';

import { errors } from '../lib/errors.js';

/** The authenticated principal attached to a request by the session middleware. */
export interface AuthContext {
  readonly sessionId: string;
  readonly user: {
    readonly id: string;
    readonly username: string;
    readonly displayName: string;
    readonly mustChangePassword: boolean;
    readonly department: { readonly id: string; readonly code: string; readonly name: string };
  };
  /** Department permissions filtered to the enabled modules. */
  readonly permissions: ReadonlySet<PermissionCode>;
  readonly session: { readonly idleExpiresAt: Date; readonly absoluteExpiresAt: Date };
}

/** Request facts recorded with audit events and sessions. */
export interface RequestMeta {
  readonly requestId: string;
  readonly ipAddress: string | undefined;
  readonly userAgent: string | undefined;
}

const MAX_USER_AGENT_LENGTH = 512;

export function requestMeta(req: Request): RequestMeta {
  const userAgent = req.get('user-agent');
  return {
    requestId: req.requestId,
    ipAddress: req.ip,
    userAgent: userAgent?.slice(0, MAX_USER_AGENT_LENGTH),
  };
}

/**
 * Who performs a business command and from which request: passed from
 * controllers to services so every change is audited with its actor.
 */
export interface CommandContext {
  readonly actor: { readonly id: string; readonly username: string };
  readonly request: RequestMeta;
  readonly permissions: ReadonlySet<PermissionCode>;
}

export function commandContext(req: Request): CommandContext {
  const auth = getAuth(req);
  return {
    actor: { id: auth.user.id, username: auth.user.username },
    request: requestMeta(req),
    permissions: auth.permissions,
  };
}

/** Returns the authenticated principal or fails with 401. */
export function getAuth(req: Request): AuthContext {
  if (!req.auth) {
    throw req.authFailure === 'SESSION_EXPIRED'
      ? errors.sessionExpired()
      : errors.unauthenticated();
  }
  return req.auth;
}
