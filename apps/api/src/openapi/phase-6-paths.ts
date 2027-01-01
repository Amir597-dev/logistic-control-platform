import {
  CorrectWaybillRequestSchema,
  CreateWaybillRequestSchema,
  HEADERS,
  ReverseWaybillRequestSchema,
  WaybillAllocationSchema,
  WaybillDetailSchema,
  WaybillListQuerySchema,
  WaybillOrderOptionsQuerySchema,
  WaybillOrderMatchSchema,
  WaybillOutputRequestSchema,
  WaybillPlaceSuggestionsQuerySchema,
  WaybillReversalPreviewSchema,
  WaybillSummarySchema,
} from '@lcs/contracts';
import { z } from 'zod';

import { errorResponse, type JsonSchema, operation, VALIDATION } from './builders.js';

const TAG = 'Waybills';

const IDEMPOTENCY_PARAMETER = {
  name: 'Idempotency-Key',
  in: 'header',
  required: false,
  description:
    'Optional duplicate-submission key (8-200 letters, digits, `-`, `_`, `.` or `:`). A repeat ' +
    'with the same key and content returns the waybill already committed, with the response ' +
    `header \`${HEADERS.idempotentReplayed}: true\`; the same key with other content answers 409.`,
  schema: { type: 'string' },
};

/** Phase 6 waybill endpoints (spec section 7.3 "Waybills", section 5.2). */
export function waybillsPaths(): Record<string, JsonSchema> {
  const create = operation({
    tag: TAG,
    summary: 'Commit a waybill',
    description:
      'No drafts: creating a waybill commits it. A container waybill lists the order containers ' +
      'it carries (active, not on another committed waybill); a bulk waybill the quantity in the ' +
      "order's unit, at most what remains. In one transaction the next WB- number is allocated " +
      'and the order moves to Partially Shipped or Completed. Orders from Processing to ' +
      'Partially Shipped take waybills.',
    permissions: ['waybills.manage'],
    mutation: true,
    body: CreateWaybillRequestSchema,
    response: WaybillDetailSchema,
    status: '201',
    errors: {
      '409':
        'CONFLICT (order not taking waybills, container already on a waybill, more than remains, ' +
        'Idempotency-Key reused with different content)',
      '422': 'VALIDATION_ERROR (fields, future date, return tariff rules)',
    },
  });
  const output = operation({
    tag: TAG,
    summary: 'Record a PDF copy of a revision and return it',
    description:
      'The first copy of a revision is its issue; every later copy is a reprint and requires a ' +
      '`reason`. `PRINT` answers `inline`, `DOWNLOAD` as an attachment. Copies of a superseded ' +
      'revision or a reversed waybill are marked across the page. The copy number is in the ' +
      '`x-waybill-copy` response header.',
    permissions: ['waybills.view'],
    mutation: true,
    withId: true,
    body: WaybillOutputRequestSchema,
    response: z.unknown(),
    errors: { '422': 'VALIDATION_ERROR (unknown revision, reprint without a reason)' },
  });
  return {
    '/waybills': {
      get: operation({
        tag: TAG,
        summary: 'List waybills',
        description:
          'Filters combine: `orderId`, `status`, `shipmentType` and the waybill date from `from` ' +
          '(inclusive) to `to` (exclusive). The search matches the waybill number, order number, ' +
          'customer, driver, vehicle and container numbers.',
        permissions: ['waybills.view'],
        query: WaybillListQuerySchema,
        response: WaybillSummarySchema,
        page: true,
        errors: VALIDATION,
      }),
      post: {
        ...create,
        parameters: [
          ...((create.parameters as JsonSchema[] | undefined) ?? []),
          IDEMPOTENCY_PARAMETER,
        ],
      },
    },
    '/waybills/order-options': {
      get: operation({
        tag: TAG,
        summary: 'Orders to pick on the new-waybill screen (at most 50)',
        description:
          '`scope=open` (default) keeps Processing, Goods in Freezone and Partially Shipped orders. ' +
          '`search` also matches container numbers, with or without spaces and dashes; ' +
          '`matchedContainer` is the one that matched.',
        permissions: ['waybills.view', 'waybills.manage'],
        query: WaybillOrderOptionsQuerySchema,
        response: z.array(WaybillOrderMatchSchema),
        errors: VALIDATION,
      }),
    },
    '/waybills/order-options/{id}': {
      get: operation({
        tag: TAG,
        summary: 'The allocation step of an order: progress and containers with their waybills',
        permissions: ['waybills.view', 'waybills.manage'],
        withId: true,
        response: WaybillAllocationSchema,
      }),
    },
    '/waybills/place-suggestions': {
      get: operation({
        tag: TAG,
        summary: 'Checkpoints or final destinations used on earlier waybills (at most 20)',
        permissions: ['waybills.manage', 'waybills.correct'],
        query: WaybillPlaceSuggestionsQuerySchema,
        response: z.array(z.string()),
        errors: VALIDATION,
      }),
    },
    '/waybills/{id}': {
      get: operation({
        tag: TAG,
        summary: 'Read a waybill with its order, lines, revisions, copies and status effects',
        permissions: ['waybills.view'],
        withId: true,
        response: WaybillDetailSchema,
      }),
    },
    '/waybills/{id}/corrections': {
      post: operation({
        tag: TAG,
        summary: 'Correct a committed waybill (new revision)',
        description:
          'Carries the `version` that was read and a reason. Every detail may change, never the ' +
          'allocation; the order status does not move. The previous revision stays printable.',
        permissions: ['waybills.correct'],
        mutation: true,
        withId: true,
        body: CorrectWaybillRequestSchema,
        response: WaybillDetailSchema,
        errors: {
          '409': 'CONFLICT (reversed waybill) or VERSION_CONFLICT',
          '422': 'VALIDATION_ERROR (no change, return tariff rules, future date)',
        },
      }),
    },
    '/waybills/{id}/reversal-preview': {
      get: operation({
        tag: TAG,
        summary: 'What reversing the waybill now would do',
        permissions: ['waybills.reverse'],
        withId: true,
        response: WaybillReversalPreviewSchema,
        errors: { '409': 'CONFLICT (already reversed)' },
      }),
    },
    '/waybills/{id}/reversal': {
      post: operation({
        tag: TAG,
        summary: 'Reverse a committed waybill (cannot be undone)',
        description:
          'Needs a reason and the waybill number typed again as `confirmation`. Releases the ' +
          'allocation and moves the order to what its remaining waybills call for (back to ' +
          'Processing or Goods in Freezone when nothing remains shipped).',
        permissions: ['waybills.reverse'],
        mutation: true,
        withId: true,
        body: ReverseWaybillRequestSchema,
        response: WaybillDetailSchema,
        errors: {
          '409':
            'CONFLICT (already reversed; a container of the Completed order is now on another ' +
            'open order) or VERSION_CONFLICT',
          '422': 'VALIDATION_ERROR (confirmation does not match)',
        },
      }),
    },
    '/waybills/{id}/outputs': {
      post: {
        ...output,
        responses: {
          ...(output.responses as JsonSchema),
          '200': {
            description: 'The PDF',
            content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
          },
          '404': errorResponse('NOT_FOUND'),
        },
      },
    },
  };
}
