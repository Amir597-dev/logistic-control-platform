import type { Request, RequestHandler, Response } from 'express';
import type { z } from 'zod';

import { errors } from '../lib/errors.js';

/**
 * Request validation boundary (spec sections 7.4 and 9.2).
 *
 * Path parameters, query string and body are validated against Zod schemas
 * from @lcs/contracts before the controller runs. The controller receives the
 * parsed, typed values and never reads `req.body`/`req.query` directly.
 */
interface Schemas {
  readonly body?: z.ZodType;
  readonly query?: z.ZodType;
  readonly params?: z.ZodType;
}

type Parsed<S, K extends keyof Schemas> = S extends { readonly [P in K]: infer T extends z.ZodType }
  ? z.output<T>
  : undefined;

export interface HandlerInput<S extends Schemas> {
  readonly body: Parsed<S, 'body'>;
  readonly query: Parsed<S, 'query'>;
  readonly params: Parsed<S, 'params'>;
}

export function handle<S extends Schemas>(
  schemas: S,
  controller: (input: HandlerInput<S>, req: Request, res: Response) => Promise<void> | void,
): RequestHandler {
  return async (req, res) => {
    const fields: Record<string, string> = {};
    const params = parsePart(schemas.params, req.params, 'params', fields);
    const query = parsePart(schemas.query, req.query, 'query', fields);
    const body = parsePart(schemas.body, req.body, 'body', fields);

    if (Object.keys(fields).length > 0) {
      throw errors.validation(fields);
    }

    await controller({ body, query, params } as HandlerInput<S>, req, res);
  };
}

function parsePart(
  schema: z.ZodType | undefined,
  value: unknown,
  part: string,
  fields: Record<string, string>,
): unknown {
  if (!schema) return undefined;
  const result = schema.safeParse(value);
  if (result.success) return result.data;

  for (const issue of result.error.issues) {
    const key = issue.path.length > 0 ? issue.path.map(String).join('.') : part;
    fields[key] ??= issue.message;
  }
  return undefined;
}
