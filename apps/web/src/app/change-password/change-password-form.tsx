'use client';

import { AuthSessionSchema, PASSWORD_POLICY } from '@lcs/contracts';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type SubmitEvent, useEffect, useId, useRef, useState } from 'react';

import styles from '../../components/auth/auth.module.css';
import { PasswordField } from '../../components/auth/password-field';
import { useHydrated } from '../../components/auth/use-hydrated';
import { apiRequest, setCsrfToken } from '../../lib/api/client';
import { ApiError } from '../../lib/api/errors';
import { signOut } from '../../lib/session/sign-out';
import {
  type ChangePasswordField as Field,
  type ChangePasswordFieldErrors as FieldErrors,
  validateChangePassword as validate,
} from './change-password-validation';

interface ChangePasswordFormProps {
  /** CSRF token of the current session, resolved on the server. */
  readonly csrfToken: string;
  readonly username: string;
  /** True when a temporary password must be replaced before continuing. */
  readonly required: boolean;
}

const NEW_PASSWORD_HINT = `At least ${PASSWORD_POLICY.minLength} characters. A phrase of several words works well. Do not use your user name or a common password.`;

/**
 * Calls POST /api/v1/auth/change-password. The API checks the current
 * password and the password policy, ends every session of the user
 * (including other devices) and starts a new session for this browser, so
 * the user continues straight to the application.
 */
export function ChangePasswordForm({ csrfToken, username, required }: ChangePasswordFormProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const alertId = useId();
  const refs = {
    currentPassword: useRef<HTMLInputElement>(null),
    newPassword: useRef<HTMLInputElement>(null),
    confirmPassword: useRef<HTMLInputElement>(null),
  };
  const [values, setValues] = useState<Record<Field, string>>({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [signOutError, setSignOutError] = useState<string | undefined>();
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    setCsrfToken(csrfToken);
  }, [csrfToken]);

  const setValue = (field: Field) => (value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
  };

  const change = useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) =>
      apiRequest('/auth/change-password', { method: 'POST', body, schema: AuthSessionSchema }),
    onSuccess: (session) => {
      setCsrfToken(session.csrfToken);
      router.replace('/');
      router.refresh();
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return;
      if (error.fields.currentPassword) {
        setFieldErrors({ currentPassword: error.fields.currentPassword });
        setValues((current) => ({ ...current, currentPassword: '' }));
        refs.currentPassword.current?.focus();
      } else if (error.fields.newPassword) {
        setFieldErrors({ newPassword: error.fields.newPassword });
        setValues((current) => ({ ...current, newPassword: '', confirmPassword: '' }));
        refs.newPassword.current?.focus();
      }
    },
  });

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (change.isPending) return;

    // Read what the inputs actually show: a password manager can fill them
    // before React hydrates without firing change events (see LoginForm).
    const values = {
      currentPassword: refs.currentPassword.current?.value ?? '',
      newPassword: refs.newPassword.current?.value ?? '',
      confirmPassword: refs.confirmPassword.current?.value ?? '',
    };
    setValues(values);

    const errors = validate(values, username);
    setFieldErrors(errors);
    const firstInvalid = (['currentPassword', 'newPassword', 'confirmPassword'] as const).find(
      (field) => errors[field],
    );
    if (firstInvalid) {
      refs[firstInvalid].current?.focus();
      return;
    }
    change.mutate({ currentPassword: values.currentPassword, newPassword: values.newPassword });
  };

  const onSignOut = async () => {
    setSigningOut(true);
    setSignOutError(undefined);
    try {
      await signOut();
    } catch {
      setSigningOut(false);
      setSignOutError('Could not sign out because the server could not be reached. Try again.');
    }
  };

  const formError = change.isError ? describeError(change.error) : signOutError;
  const busy = change.isPending || change.isSuccess || signingOut;

  return (
    // method="post": a native submission never puts passwords in the URL.
    <form
      method="post"
      className={styles.form}
      onSubmit={onSubmit}
      noValidate
      aria-describedby={alertId}
    >
      <div id={alertId} role="alert" aria-live="assertive" className={styles.alertSlot}>
        {formError ? <p className={styles.alertError}>{formError}</p> : null}
      </div>

      <PasswordField
        label={required ? 'Temporary password' : 'Current password'}
        name="currentPassword"
        value={values.currentPassword}
        onChange={setValue('currentPassword')}
        autoComplete="current-password"
        placeholder={required ? 'Enter your temporary password' : 'Enter your current password'}
        error={fieldErrors.currentPassword}
        disabled={busy}
        autoFocus
        inputRef={refs.currentPassword}
      />
      <PasswordField
        label="New password"
        name="newPassword"
        value={values.newPassword}
        onChange={setValue('newPassword')}
        autoComplete="new-password"
        placeholder="Enter a new password"
        hint={NEW_PASSWORD_HINT}
        error={fieldErrors.newPassword}
        disabled={busy}
        inputRef={refs.newPassword}
      />
      <PasswordField
        label="Confirm new password"
        name="confirmPassword"
        value={values.confirmPassword}
        onChange={setValue('confirmPassword')}
        autoComplete="new-password"
        placeholder="Enter the new password again"
        error={fieldErrors.confirmPassword}
        disabled={busy}
        inputRef={refs.confirmPassword}
      />

      <button
        type="submit"
        className={`button button-primary ${styles.submit}`}
        disabled={!hydrated || busy}
        aria-busy={change.isPending || change.isSuccess}
      >
        {change.isPending || change.isSuccess ? 'Saving…' : 'Save new password'}
      </button>

      <button
        type="button"
        className={styles.secondaryAction}
        onClick={() => void onSignOut()}
        disabled={busy}
      >
        {signingOut ? 'Signing out…' : required ? 'Sign out and continue later' : 'Sign out'}
      </button>
    </form>
  );
}

function describeError(error: Error): string {
  if (!(error instanceof ApiError)) return 'An unexpected error occurred. Try again.';
  switch (error.code) {
    case 'VALIDATION_ERROR':
    case 'PASSWORD_POLICY_VIOLATION':
      return 'Check the highlighted fields.';
    case 'RATE_LIMITED':
      return 'Too many incorrect attempts. Wait a few minutes before trying again.';
    case 'NETWORK_ERROR':
      return 'The server could not be reached. Your password was not changed. Try again.';
    case 'CSRF_TOKEN_INVALID':
      return 'This page has expired. Reload the page and try again.';
    default:
      return error.requestId
        ? `The password could not be changed. Try again shortly (reference ${error.requestId}).`
        : 'The password could not be changed. Try again shortly.';
  }
}
