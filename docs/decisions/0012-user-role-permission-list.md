# ADR 0012 – User Role screen as a grouped permission list

- Status: accepted (decisions confirmed with the project lead on 2026-12-18)
- Date: 2026-12-18

## Context

The User Role screen (`/admin/user-roles`) showed a matrix: permissions down, departments across,
one checkbox per cell and a Save button per department column. The client asked for the layout of
their reference product's Permissions page instead: a searchable, filterable list of permissions
grouped by module, each row showing which departments ("positions" in the reference) hold it, with
an "Edit permission" dialog per row. Permissions stay granted to departments (ADR 0002).

## Decisions

| Topic             | Decision                                                                                                                                                                                                                                     | Where                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Name, description | **Read only.** They live in the code catalogue that access checks depend on; the edit dialog shows them but only the departments can change                                                                                                  | `packages/contracts/src/permissions.ts`                       |
| Short name        | Every permission gets a short **label** ("Manage users") in the catalogue, shown in the Name column; the long description stays in the Description column. Labels are unique (contract test)                                                 | `PERMISSION_CATALOGUE[*].label`, `PermissionDescriptor.label` |
| Saving            | New endpoint **`PUT /permissions/:code/departments`** with only the changed departments and the version read for each. One transaction under the access-control lock; all changes apply or none; the lock-out check sees the combined result | `DepartmentService.updatePermissionDepartments`               |
| Audit             | One `department.permissions.updated` event per changed department, same shape as the per-department endpoint (`added` / `removed`)                                                                                                           | audit log                                                     |
| Department count  | "No departments", the one name, or "N departments" with the names in a tooltip on hover and keyboard focus                                                                                                                                   | `user-roles-screen.tsx`                                       |
| Sorting           | **None.** Rows keep catalogue order inside each module group                                                                                                                                                                                 |                                                               |
| Groups            | **Start collapsed.** While a search or filter is applied, groups with matches open so results are visible; a group the user toggles stays as they left it                                                                                    |                                                               |
| Filters           | Module and Department (permissions held by any chosen department) in the existing Filters panel, kept in the URL                                                                                                                             |                                                               |
| Page name         | Stays **User roles** at `/admin/user-roles`                                                                                                                                                                                                  |                                                               |
| Old endpoint      | `PUT /departments/:id/permissions` is kept for scripts and the API; the screen no longer uses it                                                                                                                                             | `docs/api.md`                                                 |

## Consequences

- No database change: labels are read from the catalogue, like module and description.
- A stale version on any listed department refuses the whole save (409); the screen closes the
  dialog, reloads the grants and says so.
- The screen reuses the existing toolbar, Filters panel, row menu and dialog styles, so it keeps the
  current look rather than the reference product's.
