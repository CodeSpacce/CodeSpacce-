import { ApiClientError } from '../api/client';
import type {
  ForgotPasswordErrors,
  LoginErrors,
  PasswordStrengthResult,
  ProfileSetupErrors,
  RegisterErrors,
} from '../types/auth';

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_FULL_NAME_LENGTH = 2;
export const MAX_FULL_NAME_LENGTH = 255;
export const MIN_PASSWORD_LENGTH = 8;

export function validateEmail(
  email: string,
  requiredMessage = 'Email address is required.'
): string | undefined {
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
  if (trimmed.length > MAX_FULL_NAME_LENGTH) {
    return `Full name must be ${MAX_FULL_NAME_LENGTH} characters or fewer.`;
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

export function validateProfileImageUrl(url: string): string | undefined {
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return 'Avatar URL must use http:// or https://.';
    }
    if (trimmed.length > 512) {
      return 'Avatar URL must be 512 characters or fewer.';
    }
    return undefined;
  } catch {
    return 'Enter a valid avatar image URL.';
  }
}

export function validatePassword(
  password: string,
  options: { requireMinLength?: boolean; requireComplexity?: boolean; requiredMessage?: string } = {}
): string | undefined {
  const {
    requireMinLength = false,
    requireComplexity = false,
    requiredMessage = 'CodeSpacce password is required.',
  } = options;

  if (!password) {
    return requiredMessage;
  }
  if (requireMinLength && password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (requireComplexity) {
    if (!password.trim()) {
      return 'Password cannot contain only whitespace.';
    }
    if (!(/[A-Za-z]/.test(password) && /\d/.test(password))) {
      return 'Password must include at least one letter and one number.';
    }
  }
  return undefined;
}

export function validateConfirmPassword(
  password: string,
  confirmPassword: string
): string | undefined {
  if (!confirmPassword) {
    return 'Please confirm your CodeSpacce password.';
  }
  if (confirmPassword !== password) {
    return 'Passwords do not match.';
  }
  return undefined;
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const checks = {
    minLength: password.length >= MIN_PASSWORD_LENGTH,
    hasLower: /[a-z]/.test(password),
    hasUpper: /[A-Z]/.test(password),
    hasNumber: /\d/.test(password),
    hasSymbol: /[^A-Za-z0-9]/.test(password),
  };

  if (!password) {
    return { score: 0, label: 'Too weak', checks };
  }

  const varietyCount =
    Number(checks.hasLower) +
    Number(checks.hasUpper) +
    Number(checks.hasNumber) +
    Number(checks.hasSymbol);

  let score: 0 | 1 | 2 | 3 | 4 = 1;
  if (checks.minLength && varietyCount >= 4) {
    score = 4;
  } else if (checks.minLength && varietyCount >= 3) {
    score = 3;
  } else if (checks.minLength && varietyCount >= 2) {
    score = 2;
  } else {
    score = 1;
  }

  const labels: Record<0 | 1 | 2 | 3 | 4, PasswordStrengthResult['label']> = {
    0: 'Too weak',
    1: 'Weak',
    2: 'Fair',
    3: 'Good',
    4: 'Strong',
  };

  return { score, label: labels[score], checks };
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

  const passwordError = validatePassword(values.password, {
    requireMinLength: true,
    requireComplexity: true,
  });
  if (passwordError) errors.password = passwordError;

  const confirmPasswordError = validateConfirmPassword(values.password, values.confirmPassword);
  if (confirmPasswordError) errors.confirmPassword = confirmPasswordError;

  return errors;
}

export function validateForgotPasswordForm(email: string): ForgotPasswordErrors {
  const errors: ForgotPasswordErrors = {};
  const emailError = validateEmail(email);
  if (emailError) errors.email = emailError;
  return errors;
}

export function validateProfileSetupForm(values: {
  fullName: string;
  profileImage: string;
}): ProfileSetupErrors {
  const errors: ProfileSetupErrors = {};
  const nameError = validateFullName(values.fullName);
  if (nameError) errors.fullName = nameError;

  const avatarError = validateProfileImageUrl(values.profileImage);
  if (avatarError) errors.profileImage = avatarError;

  return errors;
}

export function hasValidationErrors<T extends object>(errors: T): boolean {
  return Object.values(errors).some(Boolean);
}

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  use_password:
    'This account was created using email and password. Please sign in using your password.',
  use_google:
    'This account was created using Google. Please continue with Google.',
  account_not_found:
    'No Google account found for this email. Please sign up with Google first.',
  google_cancelled: 'Google authentication was cancelled or denied.',
  unverified_email: 'Your Google account email is not verified.',
  oauth_failed: 'Google authentication could not be completed. Please try again.',
};

export function mapOAuthErrorParam(code: string | null): string | null {
  if (!code) return null;
  const trimmed = code.trim();
  if (!trimmed) return null;
  return OAUTH_ERROR_MESSAGES[trimmed] ?? 'Google authentication could not be completed. Please try again.';
}

/**
 * Sanitizes API and network authentication errors for UI presentation
 * without exposing raw server stack traces or internal configuration details.
 */
export function mapAuthErrorMessage(
  error: unknown,
  context: 'login' | 'register' | 'otp' | 'logout' | 'oauth' | 'session'
): string {
  if (error instanceof ApiClientError) {
    if (error.code === 'NOT_CONFIGURED') {
      return 'Backend authentication service is not configured (VITE_API_BASE_URL is unset).';
    }
    if (error.code === 'NETWORK_ERROR') {
      return 'Unable to connect to the authentication server. Check your network and try again.';
    }
    if (error.code === 'TIMEOUT') {
      return 'The authentication request timed out. Please try again.';
    }
    if (error.status === 401) {
      if (context === 'login') return 'Invalid email or password.';
      if (context === 'session') return 'Your session has expired. Please sign in again.';
      return 'Unauthorized request. Please sign in again.';
    }
    const meaningfulDetail =
      error.message && !/^Request failed\b/i.test(error.message.trim())
        ? error.message
        : '';

    if (error.status === 403) {
      return meaningfulDetail || 'Access denied for this authentication action.';
    }
    if (error.status === 404) {
      return meaningfulDetail || 'This authentication endpoint is not available on the configured backend yet.';
    }
    if (error.status === 409) {
      return meaningfulDetail || 'An account with this email address already exists.';
    }
    if (error.status === 410 && context === 'otp') {
      return meaningfulDetail || 'This verification code has expired. Please request a new OTP.';
    }
    if (error.status === 429) {
      return meaningfulDetail || 'Too many requests. Please wait a moment and try again.';
    }
    if (error.code === 'SERVER_ERROR') {
      return error.status === 503 && context === 'register'
        ? 'Email verification service is temporarily unavailable. Please try again later.'
        : 'Authentication service is temporarily unavailable. Please try again later.';
    }
    return error.message;
  }

  return 'An unexpected authentication error occurred. Please try again.';
}
