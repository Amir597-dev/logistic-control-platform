'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type CompanyProfile,
  CompanyProfileSchema,
  SaveCompanyProfileRequestSchema,
} from '@lcs/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';

import { TextAreaField, TextField } from '../../../../components/records/fields';
import { Notice } from '../../../../components/records/notice';
import {
  clearErrorToasts,
  showInvalidFormToast,
  showToast,
} from '../../../../components/toast/toast-store';
import styles from '../../../../components/records/records.module.css';
import { apiRequest } from '../../../../lib/api/client';
import { ApiError } from '../../../../lib/api/errors';
import { applyFieldErrors, describeApiError } from '../../../../lib/api/form-errors';
import { formatDateTime } from '../../../../lib/format';

const PROFILE_KEY = ['/company'] as const;
const ProfileFormSchema = SaveCompanyProfileRequestSchema.omit({ version: true });
type FormIn = z.input<typeof ProfileFormSchema>;
type FormOut = z.output<typeof ProfileFormSchema>;
const FIELDS = ['name', 'telephone', 'email', 'tin', 'address'] as const;

function toFormValues(profile: CompanyProfile | null): FormIn {
  return {
    name: profile?.name ?? '',
    telephone: profile?.telephone ?? '',
    email: profile?.email ?? '',
    tin: profile?.tin ?? '',
    address: profile?.address ?? '',
  };
}

/**
 * Client "Setup > Company Detail": the system owner's company, shown on
 * invoices and reports. The first save creates the profile; later saves carry
 * the version that was read.
 */
export function CompanyProfilePanel({ canManage }: { readonly canManage: boolean }) {
  const queryClient = useQueryClient();

  const profile = useQuery({
    queryKey: PROFILE_KEY,
    queryFn: ({ signal }) =>
      apiRequest('/company', { schema: CompanyProfileSchema.nullable(), signal }),
    // A background refetch would reset the form and lose edits in progress; conflicts are caught on save.
    refetchOnWindowFocus: false,
  });

  const form = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(ProfileFormSchema),
    defaultValues: toFormValues(null),
  });

  // Read during every render so react-hook-form tracks it.
  const { isDirty } = form.formState;

  // Load the saved profile into the form whenever a new version arrives.
  const loaded = profile.data;
  const { reset } = form;
  useEffect(() => {
    if (loaded !== undefined) reset(toFormValues(loaded));
  }, [loaded, reset]);

  const save = useMutation({
    mutationFn: (values: FormOut) =>
      apiRequest('/company', {
        method: 'PUT',
        body: { ...values, version: loaded?.version ?? null },
        schema: CompanyProfileSchema,
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(PROFILE_KEY, saved);
      reset(toFormValues(saved));
      showToast({ tone: 'success', text: 'Company details saved.' });
    },
    onError: (error) => {
      applyFieldErrors(error, form.setError, FIELDS);
      showToast({ tone: 'error', text: describeApiError(error) });
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
        void queryClient.invalidateQueries({ queryKey: PROFILE_KEY });
      }
    },
  });

  if (profile.isPending) return <p className="helper-text">Loading company details…</p>;
  if (profile.isError) {
    return (
      <Notice
        message={{
          tone: 'error',
          text: describeApiError(profile.error, 'The company details could not be loaded'),
        }}
      />
    );
  }

  const disabled = !canManage || save.isPending;

  return (
    <section className={`panel ${styles.formPanel}`} aria-labelledby="company-title">
      <div className={styles.formHeader}>
        <h2 id="company-title" className={styles.formTitle}>
          Company details
        </h2>
        <span className={styles.formMeta}>
          {loaded ? `Last saved ${formatDateTime(loaded.updatedAt)}` : 'Not set up yet'}
        </span>
      </div>
      {!loaded && canManage ? (
        <div style={{ marginBottom: 'var(--space-4)' }}>
          <Notice
            message={{
              tone: 'info',
              text: 'Enter your company’s details. They appear on invoices and reports.',
            }}
          />
        </div>
      ) : null}
      <form
        noValidate
        onSubmit={(event) => {
          clearErrorToasts();
          void form.handleSubmit((values) => {
            save.mutate(values);
          }, showInvalidFormToast)(event);
        }}
      >
        <div className={styles.formGrid}>
          <TextField
            form={form}
            name="name"
            label="Company name"
            required
            maxLength={150}
            disabled={disabled}
          />
          <TextField form={form} name="tin" label="TIN" maxLength={30} disabled={disabled} />
          <TextField
            form={form}
            name="telephone"
            label="Telephone"
            type="tel"
            inputMode="tel"
            maxLength={25}
            disabled={disabled}
          />
          <TextField
            form={form}
            name="email"
            label="Email"
            type="email"
            inputMode="email"
            maxLength={254}
            disabled={disabled}
          />
          <TextAreaField
            form={form}
            name="address"
            label="Address"
            maxLength={300}
            wide
            disabled={disabled}
          />
        </div>
        {canManage ? (
          <div className={styles.actions}>
            {isDirty ? (
              <button
                type="button"
                className="button button-secondary"
                disabled={save.isPending}
                onClick={() => {
                  form.reset(toFormValues(loaded ?? null));
                }}
              >
                Discard changes
              </button>
            ) : null}
            <button
              type="submit"
              className="button button-primary"
              disabled={disabled}
              aria-busy={save.isPending}
            >
              {save.isPending ? 'Saving…' : loaded ? 'Update' : 'Save'}
            </button>
          </div>
        ) : null}
      </form>
    </section>
  );
}
