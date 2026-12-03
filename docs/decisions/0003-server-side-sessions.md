# ADR 0003 – Server-side sessions with hashed tokens and synchroniser CSRF tokens

- Status: accepted (technical specification sections 4.2, 4.3, 10)
- Date: 2026-12-02

## Decision

- Sessions are rows in PostgreSQL. The browser holds an opaque random token in an HttpOnly,
  Secure, SameSite=Lax, `__Host-` cookie. The database stores `HMAC-SHA256(SESSION_SECRET, token)`,
  so database copies and backups contain no usable session tokens.
- Idle (default 8 h) and absolute (default 24 h) limits are enforced on every request.
  Activity extends the idle limit at most once per minute to limit writes.
- Logout, password change and (Phase 3) account disable or forced sign-out revoke sessions
  immediately, which stateless tokens (JWT) could not do.
- CSRF protection uses `HMAC-SHA256(CSRF_SECRET, sessionId)` sent in `X-CSRF-Token`, plus an
  Origin/Referer allow list. The token needs no storage and changes with every new session.

## Consequences

- One indexed lookup per request; acceptable for the expected load and cacheable later if
  measurements require it.
- Rotating `SESSION_SECRET` signs everybody out; rotating `CSRF_SECRET` requires a page reload.
