import type { ModuleId } from '@lcs/contracts';
import type { RequestHandler } from 'express';

import { errors } from '../lib/errors.js';

/**
 * Module feature flags (implementation plan, Phase 2). A module that is not
 * listed in ENABLED_MODULES is hidden: its routes answer 404 as if they did
 * not exist, and its permissions are removed from every user's effective
 * permission set. Each phase's router is mounted behind `requireModule`.
 */
export function requireModule(
  enabledModules: readonly ModuleId[],
  moduleId: ModuleId,
): RequestHandler {
  const enabled = enabledModules.includes(moduleId);
  return (_req, _res, next) => {
    if (!enabled) throw errors.notFound();
    next();
  };
}
