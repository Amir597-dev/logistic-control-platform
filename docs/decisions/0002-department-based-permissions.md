# ADR 0002 – Permissions are granted to departments

- Status: accepted (confirmed with the project lead on 2026-12-02)
- Date: 2026-12-02

## Context

The client's initial document describes a "User Role" screen showing every department and
every sub-menu with check boxes: administrators activate sub-menus per department, and each
user receives the role of their department. The technical specification describes roles
(Administrator, Operations, Finance, Reporting auditor) assigned to users with the department
as a scope. The two models had to be reconciled before the identity schema was created.

## Decision

Permissions are assigned to departments (`department_permissions`). A user belongs to exactly
one department and receives that department's permissions. There is no separate role entity.

To satisfy the specification's security rules:

- permissions are explicit codes from a catalogue in `@lcs/contracts` (for example
  `users.manage`); administration and finance privileges never depend on a department's name;
- the API checks permissions on every protected route (`requirePermission`);
- every grant change is audited (Phase 3);
- new permission codes are granted automatically to the Admin department only.

The specification's "Reporting auditor" profile is created, if needed, as a department with
read-only permissions.

## Consequences

- Matches the screen the client expects; one place to manage access.
- Users needing different access from their colleagues must move to another department. If
  per-user exceptions become necessary, a later change can add user-level grants without
  altering existing data.
- Phase 3 must prevent an administrator from removing the last department that can manage
  users and permissions (lock-out protection). Implemented in
  `apps/api/src/modules/identity/access-control.ts`: an advisory lock serialises every change
  that can reduce administrative access, then at least one active user in an active department
  must hold both `users.manage` and `department-permissions.manage`. See ADR 0005 for how a
  user's department follows their employee.
- The seeded Admin, Operation and Finance departments are system departments and can never
  be archived or deleted, and their codes cannot change (client confirmation 2026-12-02).
  Enforced by the database (migration `20261202180000_protect_seeded_departments`) and by
  `assertDepartmentCanBeArchived` in the identity module. Their display names may be edited.
