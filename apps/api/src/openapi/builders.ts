import { dataEnvelope, pageEnvelope, type PermissionCode } from '@lcs/contracts';
import { z } from 'zod';

export type JsonSchema = Record<string, unknown>;

export function schema(source: z.ZodType, io: 'input' | 'output' = 'output'): JsonSchema {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(source, { io, unrepresentable: 'any' });
  return rest;
}

export function json(source: z.ZodType, io: 'input' | 'output' = 'output') {
  return { 'application/json': { schema: schema(source, io) } };
}

export const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
});

export const authenticated = [{ sessionCookie: [] }];
export const authenticatedMutation = [{ sessionCookie: [], csrfToken: [] }];

/** Turns the properties of a query-string or path schema into OpenAPI parameters. */
function parametersOf(source: z.ZodType, where: 'query' | 'path'): JsonSchema[] {
  const object = schema(source, 'input') as {
    properties?: Record<string, JsonSchema>;
    required?: string[];
  };
  return Object.entries(object.properties ?? {}).map(([name, property]) => ({
    name,
    in: where,
    required: where === 'path' || (object.required?.includes(name) ?? false),
    schema: property,
  }));
}

const ID_PARAMETER = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};

interface OperationSpec {
  readonly tag: string;
  readonly summary: string;
  readonly description?: string;
  /** Permissions checked on the server; several mean "any of". */
  readonly permissions: readonly PermissionCode[];
  readonly mutation?: boolean;
  readonly withId?: boolean;
  /** Path parameters other than `id`, e.g. a permission code. */
  readonly params?: z.ZodType;
  readonly query?: z.ZodType;
  readonly body?: z.ZodType;
  /** Response item schema; `page` wraps a list in the paginated envelope. */
  readonly response: z.ZodType;
  readonly page?: boolean;
  readonly status?: '200' | '201';
  /** Expected errors besides 401/403/404 (for example 409 or 422). */
  readonly errors?: Readonly<Record<string, string>>;
}

/** One documented operation with the standard envelopes and error responses. */
export function operation(spec: OperationSpec): JsonSchema {
  const parameters = [
    ...(spec.withId ? [ID_PARAMETER] : []),
    ...(spec.params ? parametersOf(spec.params, 'path') : []),
    ...(spec.query ? parametersOf(spec.query, 'query') : []),
  ];
  const permissionText =
    spec.permissions.length === 1
      ? `Requires \`${spec.permissions[0]}\`.`
      : `Requires any of ${spec.permissions.map((code) => `\`${code}\``).join(', ')}.`;
  return {
    tags: [spec.tag],
    summary: spec.summary,
    description: [spec.description, permissionText].filter(Boolean).join('\n\n'),
    security: spec.mutation ? authenticatedMutation : authenticated,
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(spec.body ? { requestBody: { required: true, content: json(spec.body, 'input') } } : {}),
    responses: {
      [spec.status ?? '200']: {
        description: 'Success',
        content: json(spec.page ? pageEnvelope(spec.response) : dataEnvelope(spec.response)),
      },
      '401': errorResponse('UNAUTHENTICATED or SESSION_EXPIRED'),
      '403': errorResponse(
        spec.mutation
          ? 'FORBIDDEN, PASSWORD_CHANGE_REQUIRED or CSRF_TOKEN_INVALID'
          : 'FORBIDDEN or PASSWORD_CHANGE_REQUIRED',
      ),
      ...(spec.withId ? { '404': errorResponse('NOT_FOUND') } : {}),
      ...Object.fromEntries(
        Object.entries(spec.errors ?? {}).map(([status, text]) => [status, errorResponse(text)]),
      ),
    },
  };
}

export const VALIDATION = { '422': 'VALIDATION_ERROR' } as const;
export const WRITE_ERRORS = {
  '409': 'CONFLICT (field-level when a value is taken) or VERSION_CONFLICT',
  '422': 'VALIDATION_ERROR',
} as const;
