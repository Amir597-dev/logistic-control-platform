import { z } from 'zod';

/**
 * Business modules of the modular monolith (implementation plan, section
 * "Standard cycle"). Each permission belongs to exactly one module, and a
 * module can be switched off per environment so unfinished work stays hidden
 * from users until its phase is accepted.
 */
export const MODULES = [
  'identity',
  'master-data',
  'orders',
  'operations',
  'waybills',
  'finance',
  'reports',
] as const;

export type ModuleId = (typeof MODULES)[number];
export const ModuleIdSchema = z.enum(MODULES);

/** Modules that cannot be disabled because the application cannot run without them. */
export const ALWAYS_ENABLED_MODULES: readonly ModuleId[] = ['identity'];

export function isModuleId(value: string): value is ModuleId {
  return (MODULES as readonly string[]).includes(value);
}
