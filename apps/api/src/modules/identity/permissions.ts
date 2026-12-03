import {
  isPermissionCode,
  type ModuleId,
  type PermissionCode,
  permissionModule,
} from '@lcs/contracts';

/**
 * Effective permissions = department grants that exist in the catalogue and
 * belong to an enabled module. Unknown codes and codes of disabled modules
 * are dropped, so the system fails closed.
 */
export function effectivePermissions(
  grantedCodes: Iterable<string>,
  enabledModules: readonly ModuleId[],
): Set<PermissionCode> {
  const enabled = new Set(enabledModules);
  const result = new Set<PermissionCode>();
  for (const code of grantedCodes) {
    if (isPermissionCode(code) && enabled.has(permissionModule(code))) result.add(code);
  }
  return result;
}
