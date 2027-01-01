'use client';

import {
  MAX_SUPPLIER_REFERENCE_LENGTH,
  OperationQuantitySchema,
  ReferenceMatchesSchema,
  UnitCostDjfSchema,
} from '@lcs/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { z } from 'zod';

import { AlertTriangleIcon } from '../../../components/icons';
import { apiRequest, queryString } from '../../../lib/api/client';
import { OPERATIONS_PATH } from './operation-display';
import styles from './operations.module.css';

/** Parts of the cost details shared by the new-operation form and the correction dialog (ADR 0014). */

const DEBOUNCE_MS = 350;

function useDebouncedText(value: string): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [value]);
  return debounced;
}

/** The quantity and unit cost as the API reads them, or null while either is not valid yet. */
export function costToCalculate(
  quantity: string,
  unitCostDjf: string,
): { readonly quantity: string; readonly unitCostDjf: string } | null {
  const parsedQuantity = OperationQuantitySchema.safeParse(quantity);
  const parsedUnitCost = UnitCostDjfSchema.safeParse(unitCostDjf);
  return parsedQuantity.success && parsedUnitCost.success
    ? { quantity: parsedQuantity.data, unitCostDjf: parsedUnitCost.data }
    : null;
}

/** Names used before as "Paid to", for the `list` of its input (free text). */
export function PaidToOptions({
  id,
  typed,
  enabled = true,
}: {
  readonly id: string;
  readonly typed: string;
  readonly enabled?: boolean;
}) {
  const search = useDebouncedText(typed.trim());
  const suggestions = useQuery({
    queryKey: [OPERATIONS_PATH, 'paid-to-suggestions', search],
    queryFn: ({ signal }) =>
      apiRequest(`${OPERATIONS_PATH}/paid-to-suggestions${queryString({ search })}`, {
        schema: z.array(z.string()),
        signal,
      }),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  return (
    <datalist id={id}>
      {(suggestions.data ?? []).map((value) => (
        <option key={value} value={value} />
      ))}
    </datalist>
  );
}

/**
 * Warns, without blocking, that the supplier reference is already on another
 * operation. The live region is always present, so the warning is announced.
 */
export function ReferenceWarning({
  reference,
  excludeId,
  enabled = true,
}: {
  readonly reference: string;
  /** The operation being corrected. */
  readonly excludeId?: string;
  readonly enabled?: boolean;
}) {
  const current = reference.trim();
  const search = useDebouncedText(current);
  const result = useQuery({
    queryKey: [OPERATIONS_PATH, 'reference-matches', search, excludeId ?? null],
    queryFn: ({ signal }) =>
      apiRequest(
        `${OPERATIONS_PATH}/reference-matches${queryString({ reference: search, excludeId })}`,
        { schema: ReferenceMatchesSchema, signal },
      ),
    enabled: enabled && search !== '' && search.length <= MAX_SUPPLIER_REFERENCE_LENGTH,
  });
  const found = search === current && result.data && result.data.total > 0 ? result.data : null;
  const more = found ? found.total - found.matches.length : 0;
  return (
    <div role="status">
      {found ? (
        <p className={styles.referenceWarning}>
          <AlertTriangleIcon size={20} />
          <span>
            This reference is already recorded on{' '}
            {found.matches
              .map(
                (match) =>
                  `${match.fileNumber} (order ${match.orderNumber}${match.paidTo ? `, paid to ${match.paidTo}` : ''})`,
              )
              .join('; ')}
            {more > 0 ? ` and ${String(more)} more` : ''}. Check that this cost is not entered
            twice. You can still save it.
          </span>
        </p>
      ) : null}
    </div>
  );
}
