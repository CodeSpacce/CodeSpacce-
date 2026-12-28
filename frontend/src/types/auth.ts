export type AuthProvider = 'email' | 'google';
export type GoogleAuthIntent = 'login' | 'signup';

export interface RegistrationFormData {
  fullName: string;
  email: string;
  github?: string;
  password: string;
}

export interface AuthUser {
  id?: number;
  fullName: string;
  email: string;
  authProvider?: AuthProvider;
  emailVerified?: boolean;
  profileImage?: string | null;
  github?: string;
  createdAt?: string;
  updatedAt?: string;
  source: 'backend' | 'local-demo';
}

export interface BackendUserResponse {
  id: number;
  name: string;
  email: string;
  auth_provider: AuthProvider;
  email_verified: boolean;
  profile_image?: string | null;
  github?: string | null;
  created_at: string;
  updated_at: string;
}

export interface BackendTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: BackendUserResponse;
}

export interface BackendRegisterResponse {
  email: string;
  requires_otp: boolean;
  expires_in_seconds: number;
  resend_cooldown_seconds: number;
  message: string;
}

export interface BackendResendOtpResponse {
  sent: boolean;
  cooldown_seconds: number;
  message: string;
}

export interface BackendLogoutResponse {
  message: string;
}

export interface VerifyOtpLocationState {
  email?: string;
  registration?: RegistrationFormData;
  demoFlow?: boolean;
  expiresInSeconds?: number;
  resendCooldownSeconds?: number;
}

export interface RegisterLocationState {
  registration?: Partial<Omit<RegistrationFormData, 'password'>>;
}

export interface AuthRouteLocationState extends RegisterLocationState {
  error?: string;
  notice?: string;
  from?: string;
}

export interface LoginErrors {
  email?: string;
  password?: string;
}

export interface RegisterErrors {
  fullName?: string;
  email?: string;
  github?: string;
  password?: string;
  confirmPassword?: string;
}

export interface ForgotPasswordErrors {
  email?: string;
}

export interface ProfileSetupErrors {
  fullName?: string;
  profileImage?: string;
}

export interface PasswordStrengthChecks {
  minLength: boolean;
  hasLower: boolean;
  hasUpper: boolean;
  hasNumber: boolean;
  hasSymbol: boolean;
}

export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too weak' | 'Weak' | 'Fair' | 'Good' | 'Strong';
  checks: PasswordStrengthChecks;
}

export interface OtpVerificationResult {
  valid: boolean;
  error?: string;
}
