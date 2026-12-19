import type { LoginErrors, RegisterErrors } from '../types/auth';

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_FULL_NAME_LENGTH = 2;
export const MIN_PASSWORD_LENGTH = 8;

export function validateEmail(email: string, requiredMessage = 'Email address is required.'): string | undefined {
  const trimmed = email.trim();
  if (!trimmed) {
    return requiredMessage;
  }
  if (!EMAIL_PATTERN.test(trimmed)) {
    return 'Enter a valid email address.';
  }
  return undefined;
}

export function validateFullName(fullName: string): string | undefined {
  const trimmed = fullName.trim();
  if (!trimmed) {
    return 'Full name is required.';
  }
  if (trimmed.length < MIN_FULL_NAME_LENGTH) {
    return `Full name must be at least ${MIN_FULL_NAME_LENGTH} characters.`;
  }
  return undefined;
}

export function validateGithubHandleOrUrl(github: string): string | undefined {
  const trimmed = github.trim();
  if (trimmed && /\s/.test(trimmed)) {
    return 'GitHub username or URL cannot contain spaces.';
  }
  return undefined;
}

export function validatePassword(
  password: string,
  options: { requireMinLength?: boolean; requiredMessage?: string } = {}
): string | undefined {
  const {
    requireMinLength = false,
    requiredMessage = 'CodeSpacce password is required.',
  } = options;

  if (!password) {
    return requiredMessage;
  }
  if (requireMinLength && password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  return undefined;
}

export function validateConfirmPassword(password: string, confirmPassword: string): string | undefined {
  if (!confirmPassword) {
    return 'Please confirm your CodeSpacce password.';
  }
  if (confirmPassword !== password) {
    return 'Passwords do not match.';
  }
  return undefined;
}

export function validateLoginForm(values: { email: string; password: string }): LoginErrors {
  const errors: LoginErrors = {};

  const emailError = validateEmail(values.email);
  if (emailError) errors.email = emailError;

  const passwordError = validatePassword(values.password);
  if (passwordError) errors.password = passwordError;

  return errors;
}

export function validateRegisterForm(values: {
  fullName: string;
  email: string;
  github: string;
  password: string;
  confirmPassword: string;
}): RegisterErrors {
  const errors: RegisterErrors = {};

  const fullNameError = validateFullName(values.fullName);
  if (fullNameError) errors.fullName = fullNameError;

  const emailError = validateEmail(values.email, 'Gmail or email address is required.');
  if (emailError) errors.email = emailError;

  const githubError = validateGithubHandleOrUrl(values.github);
  if (githubError) errors.github = githubError;

  const passwordError = validatePassword(values.password, { requireMinLength: true });
  if (passwordError) errors.password = passwordError;

  const confirmPasswordError = validateConfirmPassword(values.password, values.confirmPassword);
  if (confirmPasswordError) errors.confirmPassword = confirmPasswordError;

  return errors;
}

export function hasValidationErrors<T extends object>(errors: T): boolean {
  return Object.values(errors).some(Boolean);
}
