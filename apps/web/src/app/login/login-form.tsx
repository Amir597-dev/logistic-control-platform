'use client';

import { AuthSessionSchema, LoginRequestSchema } from '@lcs/contracts';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type SubmitEvent, useId, useLayoutEffect, useRef, useState } from 'react';

import styles from '../../components/auth/auth.module.css';
import { PasswordField } from '../../components/auth/password-field';
import { useHydrated } from '../../components/auth/use-hydrated';
import { UserIcon } from '../../components/icons';
import { apiRequest, setCsrfToken } from '../../lib/api/client';
import { ApiError } from '../../lib/api/errors';

interface LoginFormProps {
  /** Validated same-site path to open after signing in. */
  readonly nextPath: string;
  /** Informational message, e.g. after the session ended or the user signed out. */
  readonly notice: string | undefined;
}

type FieldErrors = Partial<Record<'username' | 'password', string>>;

const REQUIRED_MESSAGES = {
  username: 'Enter your user name',
  password: 'Enter your password',
} as const;

/**
 * Sign-in form. Calls POST /api/v1/auth/login; the API sets the HttpOnly
 * session cookie and returns the session (user, permissions, CSRF token).
 * Every failed sign-in shows the same generic message from the API, so the
 * form never reveals whether a user name exists.
 */
export function LoginForm({ nextPath, notice }: LoginFormProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const ids = { username: useId(), alert: useId() };
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  // Text typed (or autofilled) before React hydrated exists only in the DOM.
  // Adopt it before the render that follows hydration, which would otherwise
  // reset the controlled inputs to their empty state (Phase 9 defect D-003,
  // seen on WebKit: the user name vanished and sign-in asked for it again).
  useLayoutEffect(() => {
    const typedUsername = usernameRef.current?.value ?? '';
    const typedPassword = passwordRef.current?.value ?? '';
    if (typedUsername !== '') setUsername(typedUsername);
    if (typedPassword !== '') setPassword(typedPassword);
  }, []);

  const login = useMutation({
    mutationFn: (body: { username: string; password: string }) =>
      apiRequest('/auth/login', { method: 'POST', body, schema: AuthSessionSchema }),
    onSuccess: (session) => {
      setCsrfToken(session.csrfToken);
      router.replace(session.user.mustChangePassword ? '/change-password' : nextPath);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'VALIDATION_ERROR') {
        setFieldErrors({ username: error.fields.username, password: error.fields.password });
      }
      // The password is never kept after a failed attempt.
      setPassword('');
      passwordRef.current?.focus();
    },
  });

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (login.isPending) return;

    // Read what the inputs actually show. A password manager can fill them
    // before React hydrates, without firing change events, so the state may
    // still be empty; syncing it here also stops the re-render clearing them.
    const username = usernameRef.current?.value ?? '';
    const password = passwordRef.current?.value ?? '';
    setUsername(username);
    setPassword(password);

    const parsed = LoginRequestSchema.safeParse({ username, password });
    if (!parsed.success) {
      const errors: FieldErrors = {};
      if (username.trim().length === 0) errors.username = REQUIRED_MESSAGES.username;
      if (password.length === 0) errors.password = REQUIRED_MESSAGES.password;
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if ((field === 'username' || field === 'password') && !errors[field]) {
          errors[field] = issue.message;
        }
      }
      setFieldErrors(errors);
      (errors.username ? usernameRef : passwordRef).current?.focus();
      return;
    }

    setFieldErrors({});
    login.mutate(parsed.data);
  };

  const formError = login.isError ? describeError(login.error) : undefined;
  const isSubmitting = login.isPending || login.isSuccess;

  return (
    // method="post": if the browser ever submits the form natively, the
    // credentials go in the request body, never in the URL.
    <form
      method="post"
      className={styles.form}
      onSubmit={onSubmit}
      noValidate
      aria-describedby={ids.alert}
    >
      <div id={ids.alert} role="alert" aria-live="assertive" className={styles.alertSlot}>
        {formError ? (
          <p className={styles.alertError}>{formError}</p>
        ) : notice && login.isIdle ? (
          <p className={styles.alertInfo}>{notice}</p>
        ) : null}
      </div>

      <div className={styles.field}>
        <label className="form-label" htmlFor={ids.username}>
          User Name
        </label>
        <div className={styles.inputGroup} data-invalid={fieldErrors.username ? true : undefined}>
          <span className={styles.inputIcon}>
            <UserIcon size={24} />
          </span>
          <input
            ref={usernameRef}
            id={ids.username}
            name="username"
            type="text"
            className={styles.input}
            placeholder="Enter your user name"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={64}
            value={username}
            onChange={(event) => {
              setUsername(event.target.value);
            }}
            aria-invalid={fieldErrors.username ? true : undefined}
            aria-describedby={fieldErrors.username ? `${ids.username}-error` : undefined}
            disabled={isSubmitting}
            autoFocus
          />
        </div>
        {fieldErrors.username ? (
          <p id={`${ids.username}-error`} className="field-error">
            {fieldErrors.username}
          </p>
        ) : null}
      </div>

      <PasswordField
        label="Password"
        name="password"
        value={password}
        onChange={setPassword}
        autoComplete="current-password"
        placeholder="Enter your password"
        error={fieldErrors.password}
        disabled={isSubmitting}
        inputRef={passwordRef}
      />

      <button
        type="submit"
        className={`button button-primary ${styles.submit}`}
        disabled={!hydrated || isSubmitting}
        aria-busy={isSubmitting}
      >
        {isSubmitting ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}

function describeError(error: Error): string {
  if (!(error instanceof ApiError)) return 'An unexpected error occurred. Try again.';
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
      return 'The user name or password is incorrect.';
    case 'RATE_LIMITED':
      return 'Too many unsuccessful attempts. Wait a few minutes before trying again.';
    case 'VALIDATION_ERROR':
      return 'Check the highlighted fields.';
    case 'NETWORK_ERROR':
      return 'The server could not be reached. Check your connection and try again.';
    case 'ORIGIN_NOT_ALLOWED':
      return 'This sign-in page is not allowed to reach the server. Contact your system administrator.';
    default:
      return error.requestId
        ? `Sign-in is temporarily unavailable. Try again shortly (reference ${error.requestId}).`
        : 'Sign-in is temporarily unavailable. Try again shortly.';
  }
}
