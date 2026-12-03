import { existsSync } from 'node:fs';

/**
 * Loads `.env` from the working directory for local development. Deployed
 * environments inject variables directly and have no `.env` file. Variables
 * already present in the environment take precedence over the file.
 */
export function loadEnvFileIfPresent(file = '.env'): void {
  if (existsSync(file)) process.loadEnvFile(file);
}
