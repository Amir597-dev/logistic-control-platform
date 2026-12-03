import 'server-only';

import { z } from 'zod';

/** Server-only configuration. Nothing here is exposed to the browser bundle. */
export const serverEnv = z
  .object({
    API_INTERNAL_URL: z.url().default('http://127.0.0.1:4000'),
  })
  .parse(process.env);
