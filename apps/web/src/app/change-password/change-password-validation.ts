import { PASSWORD_POLICY } from '@lcs/contracts';

export type ChangePasswordField = 'currentPassword' | 'newPassword' | 'confirmPassword';
export type ChangePasswordFieldErrors = Partial<Record<ChangePasswordField, string>>;

/** Client-side checks for quick feedback; the API applies the full policy again. */
export function validateChangePassword(
  values: Readonly<Record<ChangePasswordField, string>>,
  username: string,
): ChangePasswordFieldErrors {
  const errors: ChangePasswordFieldErrors = {};
  if (values.currentPassword.length === 0) errors.currentPassword = 'Enter your current password';

  // Counted in Unicode code points, the same way as the API's policy.
  const length = Array.from(values.newPassword).length;
  if (length === 0) {
    errors.newPassword = 'Enter a new password';
  } else if (length < PASSWORD_POLICY.minLength) {
    errors.newPassword = `Use at least ${PASSWORD_POLICY.minLength} characters`;
  } else if (length > PASSWORD_POLICY.maxLength) {
    errors.newPassword = `Use at most ${PASSWORD_POLICY.maxLength} characters`;
  } else if (values.newPassword === values.currentPassword) {
    errors.newPassword = 'Choose a password different from the current one';
  } else if (
    username.length >= 3 &&
    values.newPassword.toLowerCase().includes(username.toLowerCase())
  ) {
    errors.newPassword = 'Do not include your user name';
  }

  if (values.confirmPassword.length === 0) {
    errors.confirmPassword = 'Enter the new password again';
  } else if (values.confirmPassword !== values.newPassword) {
    errors.confirmPassword = 'The passwords do not match';
  }
  return errors;
}
