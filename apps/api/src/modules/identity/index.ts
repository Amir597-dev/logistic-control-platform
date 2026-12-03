// Public interface of the identity module. Other modules import only from here.
export { createAuthRouter } from './auth.routes.js';
export { AuthService, type SignedInSession } from './auth.service.js';
export { authenticate } from './authenticate.middleware.js';
export {
  assertDepartmentCanBeArchived,
  SEEDED_DEPARTMENT_ARCHIVE_MESSAGE,
} from './department-rules.js';
export { LoginThrottleService } from './login-throttle.service.js';
export { PasswordHasher } from './password-hasher.js';
export { checkPasswordPolicy } from './password-policy.js';
export { effectivePermissions } from './permissions.js';
export { type SessionRevocationReason, SessionService } from './session.service.js';
