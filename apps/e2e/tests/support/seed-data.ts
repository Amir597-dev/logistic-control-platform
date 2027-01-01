import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Written by global-setup (git-ignored): accounts and sample records. Against
 * staging the accounts are read from E2E_SEED_FILE and copied here.
 */
export const SEED_FILE = path.resolve(import.meta.dirname, '../../.auth/seed.json');

export type Role = 'admin' | 'operations' | 'finance';

export interface Account {
  readonly username: string;
  readonly password: string;
  readonly displayName: string;
}

export interface SeedData {
  readonly accounts: Readonly<Record<Role, Account>>;
  readonly today: string;
  readonly customer: {
    readonly id: string;
    readonly code: string;
    readonly companyName: string;
    readonly initials: string;
    readonly telephone: string;
  };
  readonly agent: { readonly id: string; readonly name: string };
  readonly employee: { readonly id: string; readonly fullName: string };
  readonly expenseType: { readonly id: string; readonly name: string };
  /** Exchange rates in force when the run started (units per USD). */
  readonly rates: { readonly ETB: string; readonly DJF: string };
  /** Order charge rates in force when the run started (USD). */
  readonly chargeRates: { readonly fileCost: string; readonly bulkPerTon: string };
  readonly bulkOrder: { readonly id: string; readonly orderNumber: string };
  /** A committed waybill of the bulk order. */
  readonly waybill: { readonly id: string; readonly waybillNumber: string };
  /** An order that takes waybills, of a customer without a telephone number. */
  readonly noTelephoneOrder: {
    readonly id: string;
    readonly orderNumber: string;
    readonly companyName: string;
  };
  readonly containerOrder: {
    readonly id: string;
    readonly orderNumber: string;
    /** Written with dashes: "MSCU-123456-7". */
    readonly containerNumber: string;
  };
}

let cached: SeedData | undefined;

export function seedData(): SeedData {
  cached ??= JSON.parse(readFileSync(SEED_FILE, 'utf8')) as SeedData;
  return cached;
}
