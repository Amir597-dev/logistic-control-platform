import 'server-only';

import type { AuthSession, ModuleId, PermissionCode } from '@lcs/contracts';
import { notFound, redirect } from 'next/navigation';

import { firstPermittedTab, type SectionTab } from '../../components/records/section-tab-model';
import { getServerSession } from '../api/server';

/**
 * Server-side guard for a section page: the module must be switched on (else
 * 404, as the API answers) and the user must hold one of the permissions.
 * The API checks again on every request; this only avoids rendering a page
 * whose data the user cannot load.
 */
export async function requireSection(options: {
  readonly module?: ModuleId;
  readonly anyOf: readonly PermissionCode[];
}): Promise<AuthSession> {
  const session = await getServerSession();
  if (!session) redirect('/login');
  if (options.module && !session.modules.includes(options.module)) notFound();
  if (!options.anyOf.some((code) => session.permissions.includes(code))) {
    redirect('/forbidden');
  }
  return session;
}

/**
 * Guard for a tabbed section (layout and index page): the user must be able to
 * open at least one of its tabs, counting module switches. Returns that tab.
 */
export async function requireAnyTab(
  tabs: readonly SectionTab[],
): Promise<{ readonly session: AuthSession; readonly first: SectionTab }> {
  const session = await getServerSession();
  if (!session) redirect('/login');
  const first = firstPermittedTab(tabs, session);
  if (!first) {
    // Every tab of a module-only section is hidden because the module is off: 404 like the API.
    if (tabs.every((tab) => tab.module && !session.modules.includes(tab.module))) notFound();
    redirect('/forbidden');
  }
  return { session, first };
}
