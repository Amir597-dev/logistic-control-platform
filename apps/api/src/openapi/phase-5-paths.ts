import {
  CORRECTION_FORM_FIELD,
  CorrectionPreviewQuerySchema,
  CorrectionPreviewSchema,
  CorrectOperationRequestSchema,
  CreateOperationRequestSchema,
  DOCUMENT_CATEGORY_LABELS,
  DOCUMENT_UPLOAD_FIELDS,
  DocumentContentQuerySchema,
  HEADERS,
  OPERATION_FORM_FIELD,
  OperationConversionQuerySchema,
  OperationConversionSchema,
  OperationDetailSchema,
  OperationEmployeeOptionsQuerySchema,
  OperationEmployeeRefSchema,
  OperationExpenseTypeOptionSchema,
  OperationFormDefaultsSchema,
  OperationListQuerySchema,
  OperationOrderOptionsQuerySchema,
  OperationOrderMatchSchema,
  OperationOrderSchema,
  OperationSummarySchema,
  PaidToSuggestionsQuerySchema,
  ReferenceMatchesQuerySchema,
  ReferenceMatchesSchema,
  REQUIRED_DOCUMENT_CATEGORY,
} from '@lcs/contracts';
import { z } from 'zod';

import { errorResponse, type JsonSchema, operation, schema, VALIDATION } from './builders.js';

const TAG = 'Operations';

const UPLOAD_ERRORS = {
  '409':
    'CONFLICT (a Completed order, a document already uploaded, an Idempotency-Key reused ' +
    'with different content) or VERSION_CONFLICT',
  '413': 'PAYLOAD_TOO_LARGE (too many parts)',
  '415': 'UNSUPPORTED_MEDIA_TYPE (not multipart/form-data)',
  '422':
    'VALIDATION_ERROR: body fields, and document fields such as `invoiceAttachment` (not a ' +
    'PDF, empty, above the size limit, missing Invoice Attachment), missing DJF rate, Free ' +
    'Time rules, archived expense type or employee',
  '429': 'RATE_LIMITED (upload limit)',
} as const;

/** The multipart body: a JSON field plus one optional PDF per document category. */
function multipartBody(
  jsonField: string | undefined,
  body: z.ZodType | undefined,
  requireInvoice: boolean,
) {
  const files = Object.fromEntries(
    Object.entries(DOCUMENT_UPLOAD_FIELDS).map(([category, field]) => [
      field,
      {
        type: 'string',
        format: 'binary',
        description: `${DOCUMENT_CATEGORY_LABELS[category as keyof typeof DOCUMENT_CATEGORY_LABELS]} (PDF)`,
      },
    ]),
  );
  const required = [
    ...(jsonField ? [jsonField] : []),
    ...(requireInvoice ? [DOCUMENT_UPLOAD_FIELDS[REQUIRED_DOCUMENT_CATEGORY]] : []),
  ];
  return {
    required: true,
    content: {
      'multipart/form-data': {
        schema: {
          type: 'object',
          ...(required.length > 0 ? { required } : {}),
          properties: {
            ...(jsonField && body
              ? {
                  [jsonField]: {
                    type: 'string',
                    contentMediaType: 'application/json',
                    contentSchema: schema(body, 'input'),
                    description: 'The request body as JSON',
                  },
                }
              : {}),
            ...files,
          },
        },
        encoding: Object.fromEntries(
          Object.values(DOCUMENT_UPLOAD_FIELDS).map((field) => [
            field,
            { contentType: 'application/pdf' },
          ]),
        ),
      },
    },
  };
}

function withMultipart(
  spec: JsonSchema,
  body: ReturnType<typeof multipartBody>,
  extraParameters: JsonSchema[] = [],
) {
  const parameters = [...((spec.parameters as JsonSchema[] | undefined) ?? []), ...extraParameters];
  return { ...spec, requestBody: body, ...(parameters.length > 0 ? { parameters } : {}) };
}

const IDEMPOTENCY_PARAMETER = {
  name: 'Idempotency-Key',
  in: 'header',
  required: false,
  description:
    'Optional duplicate-submission key (8-200 letters, digits, `-`, `_`, `.` or `:`). A repeat ' +
    'with the same key and content returns the operation already created, with the response ' +
    `header \`${HEADERS.idempotentReplayed}: true\`; the same key with other content answers 409.`,
  schema: { type: 'string' },
};

/** Phase 5 operation endpoints (spec section 7.3 "Operations", section 7.6 "File transfer"). */
export function operationsPaths(): Record<string, JsonSchema> {
  const download = operation({
    tag: TAG,
    summary: 'Download a document of an operation (current or replaced)',
    description:
      'Streams the stored PDF after a fresh permission check. `disposition=inline` opens it ' +
      'in the browser viewer instead of downloading it.',
    permissions: ['operations.view'],
    withId: true,
    query: DocumentContentQuerySchema,
    response: z.unknown(),
  });
  return {
    '/operations': {
      get: operation({
        tag: TAG,
        summary: 'List operations (usually of one order)',
        description:
          'Filters combine: `orderId`, `operationType`, `expenseTypeId` and the operation date ' +
          'from `from` (inclusive) to `to` (exclusive). The search matches the File Number, ' +
          'supplier reference, expense type, order number, container numbers, customer and remarks.',
        permissions: ['operations.view'],
        query: OperationListQuerySchema,
        response: OperationSummarySchema,
        page: true,
        errors: VALIDATION,
      }),
      post: withMultipart(
        operation({
          tag: TAG,
          summary: 'Create and post an operation with its documents',
          description:
            `\`multipart/form-data\`: the \`${OPERATION_FORM_FIELD}\` field holds the JSON body; ` +
            'files go in `invoiceAttachment` (required), `commercialInvoice`, `packingList` and ' +
            '`certificateOfOrigin`, PDF only, within the configured size limit. Allocates the ' +
            "customer's next File Number, calculates the DJF amount (`quantity` × `unitCostDjf`, " +
            'rounded to cents), converts it with the rate in force on the ' +
            'operation date, and moves the order status (Pending to Processing; No9 Approved to ' +
            'Goods in Freezone) in the same transaction. Completed orders take no operations.',
          permissions: ['operations.manage'],
          mutation: true,
          response: OperationDetailSchema,
          status: '201',
          errors: UPLOAD_ERRORS,
        }),
        multipartBody(OPERATION_FORM_FIELD, CreateOperationRequestSchema, true),
        [IDEMPOTENCY_PARAMETER],
      ),
    },
    '/operations/order-options': {
      get: operation({
        tag: TAG,
        summary: 'Orders to pick on the operation screens (at most 50)',
        description:
          '`scope=open` (default) leaves out Completed orders. `search` also matches container numbers, ' +
          'with or without spaces and dashes; `matchedContainer` is the one that matched.',
        permissions: ['operations.view', 'operations.manage'],
        query: OperationOrderOptionsQuerySchema,
        response: z.array(OperationOrderMatchSchema),
        errors: VALIDATION,
      }),
    },
    '/operations/order-options/{id}': {
      get: operation({
        tag: TAG,
        summary: 'One order as the operation screens show it',
        permissions: ['operations.view', 'operations.manage'],
        withId: true,
        response: OperationOrderSchema,
      }),
    },
    '/operations/expense-type-options': {
      get: operation({
        tag: TAG,
        summary: 'Active expense types',
        permissions: ['operations.manage'],
        response: z.array(OperationExpenseTypeOptionSchema),
      }),
    },
    '/operations/employee-options': {
      get: operation({
        tag: TAG,
        summary: 'Active employees to choose as Paid by (at most 50)',
        permissions: ['operations.manage'],
        query: OperationEmployeeOptionsQuerySchema,
        response: z.array(OperationEmployeeRefSchema),
        errors: VALIDATION,
      }),
    },
    '/operations/form-defaults': {
      get: operation({
        tag: TAG,
        summary: "The signed-in user's employee (default Paid by) and the upload size limit",
        permissions: ['operations.manage', 'operations.correct'],
        response: OperationFormDefaultsSchema,
      }),
    },
    '/operations/paid-to-suggestions': {
      get: operation({
        tag: TAG,
        summary: 'Names used before as Paid to, most used first (at most 20)',
        permissions: ['operations.manage', 'operations.correct'],
        query: PaidToSuggestionsQuerySchema,
        response: z.array(z.string()),
        errors: VALIDATION,
      }),
    },
    '/operations/reference-matches': {
      get: operation({
        tag: TAG,
        summary: 'Operations that already carry a supplier reference',
        description:
          'Ignores letter case. The forms warn with the newest 5; the reference may still be saved.',
        permissions: ['operations.manage', 'operations.correct'],
        query: ReferenceMatchesQuerySchema,
        response: ReferenceMatchesSchema,
        errors: VALIDATION,
      }),
    },
    '/operations/conversion': {
      get: operation({
        tag: TAG,
        summary: 'DJF rate in force on a date, and the DJF and USD amounts of a cost',
        description: 'The amounts need both `quantity` and `unitCostDjf`.',
        permissions: ['operations.manage', 'operations.correct'],
        query: OperationConversionQuerySchema,
        response: OperationConversionSchema,
        errors: VALIDATION,
      }),
    },
    '/operations/{id}': {
      get: operation({
        tag: TAG,
        summary: 'Read an operation with its order, versions, documents and status effect',
        permissions: ['operations.view'],
        withId: true,
        response: OperationDetailSchema,
      }),
    },
    '/operations/{id}/correction-preview': {
      get: operation({
        tag: TAG,
        summary: 'USD value and change from the current version of a corrected cost',
        description: 'Uses the DJF rate saved with the operation, as the correction will.',
        permissions: ['operations.correct'],
        withId: true,
        query: CorrectionPreviewQuerySchema,
        response: CorrectionPreviewSchema,
        errors: VALIDATION,
      }),
    },
    '/operations/{id}/documents': {
      post: withMultipart(
        operation({
          tag: TAG,
          summary: 'Upload documents that are still missing',
          description:
            'One or more of `commercialInvoice`, `packingList` and `certificateOfOrigin` (PDF). ' +
            'A category that already has a document answers 409: replace it through a correction.',
          permissions: ['operations.manage'],
          mutation: true,
          withId: true,
          response: OperationDetailSchema,
          errors: UPLOAD_ERRORS,
        }),
        multipartBody(undefined, undefined, false),
      ),
    },
    '/operations/{id}/corrections': {
      post: withMultipart(
        operation({
          tag: TAG,
          summary: 'Correct a posted operation (new version)',
          description:
            `\`multipart/form-data\`: the \`${CORRECTION_FORM_FIELD}\` field holds the JSON body ` +
            'with the `version` that was read and a reason; replacement PDFs are optional. Only ' +
            'the supplier reference, Paid to, quantity, unit cost, Free Time and remarks change, and ' +
            'the body states all of them: an optional value left out is saved as empty. The USD ' +
            'amount uses the saved rate; the ledger receives only the difference. The ' +
            'previous version and replaced documents stay in history.',
          permissions: ['operations.correct'],
          mutation: true,
          withId: true,
          response: OperationDetailSchema,
          errors: UPLOAD_ERRORS,
        }),
        multipartBody(CORRECTION_FORM_FIELD, CorrectOperationRequestSchema, false),
      ),
    },
    '/operations/{id}/documents/{documentId}/content': {
      get: {
        ...download,
        parameters: [
          ...((download.parameters as JsonSchema[] | undefined) ?? []),
          {
            name: 'documentId',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          ...(download.responses as JsonSchema),
          '200': {
            description: 'The PDF',
            content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
          },
          '404': errorResponse('NOT_FOUND (operation or document)'),
        },
      },
    },
  };
}
