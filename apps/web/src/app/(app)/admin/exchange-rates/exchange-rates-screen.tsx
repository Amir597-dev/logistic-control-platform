'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  CreateExchangeRateRequestSchema,
  CURRENCY_LABELS,
  CurrentExchangeRatesSchema,
  ExchangeRateSchema,
  RATE_CURRENCIES,
} from '@lcs/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';

import { CloseIcon } from '../../../../components/icons';
import { ConfirmDialog } from '../../../../components/records/confirm-dialog';
import { SelectField, TextAreaField, TextField } from '../../../../components/records/fields';
import { Notice } from '../../../../components/records/notice';
import {
  clearErrorToasts,
  showInvalidFormToast,
  showToast,
} from '../../../../components/toast/toast-store';
import { DiscardDialog } from '../../../../components/records/record-workspace';
import styles from '../../../../components/records/records.module.css';
import { useSectionAddHandler } from '../../../../components/records/section-frame';
import { useInlineForm } from '../../../../components/records/use-inline-form';
import { apiRequest } from '../../../../lib/api/client';
import { applyFieldErrors, describeApiError } from '../../../../lib/api/form-errors';
import { businessToday, formatDate, rateText } from '../../../../lib/format';
import { useHasPermission } from '../../../../lib/session/session-provider';
import rateStyles from './exchange-rates.module.css';
import { EXCHANGE_RATES_PATH, RateHistory } from './rate-history';

type FormIn = z.input<typeof CreateExchangeRateRequestSchema>;
type FormOut = z.output<typeof CreateExchangeRateRequestSchema>;
const FIELDS = ['currency', 'unitsPerUsd', 'effectiveDate', 'note'] as const;

const emptyValues = (): FormIn => ({
  currency: 'ETB',
  unitsPerUsd: '',
  effectiveDate: businessToday(),
  note: '',
});

/**
 * Client "Setup > Rate". Rates are entered as the client states them,
 * 1 USD = X units, and are append-only: a correction is a new rate. The rate
 * in force on a date is the latest one effective on or before it.
 */
export function ExchangeRatesScreen() {
  const canManage = useHasPermission('exchange-rates.manage');
  const queryClient = useQueryClient();
  const titleId = useId();
  const rowIdPrefix = useId();
  const [confirming, setConfirming] = useState<FormOut | null>(null);

  const form = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(CreateExchangeRateRequestSchema),
    defaultValues: emptyValues(),
  });
  const dirty = form.formState.isDirty;
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const inline = useInlineForm({ isDirty: () => dirtyRef.current, titleId, rowIdPrefix });
  // Rates are only ever added: the form opens for a new rate only.
  const open = canManage && inline.target?.kind === 'new';

  const { reset } = form;
  useEffect(() => {
    if (open) reset(emptyValues());
  }, [open, reset]);

  useSectionAddHandler(() => {
    inline.open({ kind: 'new' });
  });

  const current = useQuery({
    queryKey: [EXCHANGE_RATES_PATH, 'current'],
    queryFn: ({ signal }) =>
      apiRequest(`${EXCHANGE_RATES_PATH}/current`, { schema: CurrentExchangeRatesSchema, signal }),
  });

  const record = useMutation({
    mutationFn: (values: FormOut) =>
      apiRequest(EXCHANGE_RATES_PATH, { method: 'POST', body: values, schema: ExchangeRateSchema }),
    onSuccess: (rate) => {
      setConfirming(null);
      void queryClient.invalidateQueries({ queryKey: [EXCHANGE_RATES_PATH] });
      reset(emptyValues());
      dirtyRef.current = false;
      showToast({
        tone: 'success',
        text: `Recorded ${rateText(rate.currency, rate.unitsPerUsd)}, effective ${formatDate(rate.effectiveDate)}.`,
      });
      inline.closeNow();
    },
    onError: (error) => {
      setConfirming(null);
      applyFieldErrors(error, form.setError, FIELDS);
      showToast({ tone: 'error', text: describeApiError(error, 'The rate was not recorded') });
    },
  });

  return (
    <div className={styles.workspace}>
      {open ? (
        <section className={`panel ${styles.formPanel}`} aria-labelledby={titleId}>
          <div className={styles.formHeader}>
            <h2 id={titleId} className={styles.formTitle} tabIndex={-1}>
              Record a rate
            </h2>
            <span className={styles.formMeta}>
              Rates cannot be edited. To correct one, record a new rate.
            </span>
            <button
              type="button"
              className={styles.closeButton}
              aria-label="Close the form"
              disabled={record.isPending}
              onClick={() => {
                inline.close();
              }}
            >
              <CloseIcon size={20} />
            </button>
          </div>
          <form
            noValidate
            onSubmit={(event) => {
              clearErrorToasts();
              void form.handleSubmit((values) => {
                setConfirming(values);
              }, showInvalidFormToast)(event);
            }}
          >
            <div className={styles.formGrid}>
              <SelectField
                form={form}
                name="currency"
                label="Currency"
                required
                options={RATE_CURRENCIES.map((code) => ({
                  value: code,
                  label: `${code} (${CURRENCY_LABELS[code]})`,
                }))}
                disabled={record.isPending}
              />
              <TextField
                form={form}
                name="unitsPerUsd"
                label="Units per 1 USD"
                required
                inputMode="decimal"
                maxLength={20}
                hint="For example 155.25 means 1 USD = 155.25 ETB"
                disabled={record.isPending}
              />
              <TextField
                form={form}
                name="effectiveDate"
                label="Effective from"
                type="date"
                required
                hint="Cannot be in the future"
                disabled={record.isPending}
              />
              <TextAreaField
                form={form}
                name="note"
                label="Note"
                maxLength={300}
                wide
                disabled={record.isPending}
              />
            </div>
            <div className={styles.actions}>
              <button
                type="button"
                className="button button-secondary"
                disabled={record.isPending}
                onClick={() => {
                  inline.close();
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="button button-primary"
                disabled={record.isPending}
                aria-busy={record.isPending}
              >
                {record.isPending ? 'Recording…' : 'Record rate'}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className={`panel ${styles.formPanel}`} aria-labelledby="current-rates-title">
        <div className={styles.formHeader}>
          <h2 id="current-rates-title" className={styles.formTitle}>
            Rates in force
          </h2>
          {current.data ? (
            <span className={styles.formMeta}>As of {formatDate(current.data.asOf)}</span>
          ) : null}
        </div>
        {current.isError ? (
          <Notice
            message={{
              tone: 'error',
              text: describeApiError(current.error, 'The current rates could not be loaded'),
            }}
          />
        ) : null}
        <div className={rateStyles.cards}>
          {RATE_CURRENCIES.map((code) => {
            const rate = current.data?.rates[code];
            return (
              <div key={code} className={rateStyles.card}>
                <span className={rateStyles.cardLabel}>{CURRENCY_LABELS[code]}</span>
                {current.isPending ? (
                  <span className={styles.muted}>Loading…</span>
                ) : rate ? (
                  <>
                    <span className={rateStyles.cardValue}>{rateText(code, rate.unitsPerUsd)}</span>
                    <span className={styles.muted}>
                      Effective {formatDate(rate.effectiveDate)} · {rate.recordedBy.displayName}
                    </span>
                  </>
                ) : (
                  <span className={rateStyles.missing}>No rate recorded yet</span>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <RateHistory />

      <ConfirmDialog
        open={confirming !== null}
        title="Record this rate?"
        message={
          confirming
            ? `${rateText(confirming.currency, confirming.unitsPerUsd)}, effective ${formatDate(confirming.effectiveDate)}. Rates cannot be edited or deleted afterwards.`
            : ''
        }
        confirmLabel="Record rate"
        busy={record.isPending}
        onCancel={() => {
          setConfirming(null);
        }}
        onConfirm={() => {
          if (confirming) record.mutate(confirming);
        }}
      />
      <DiscardDialog {...inline.discardDialog} />
    </div>
  );
}
