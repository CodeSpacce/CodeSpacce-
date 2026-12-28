import { apiRequest, getApiBaseUrl, isApiConfigured } from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';
import type {
  AuthUser,
  BackendLogoutResponse,
  BackendRegisterResponse,
  BackendResendOtpResponse,
  BackendTokenResponse,
  BackendUserResponse,
  GoogleAuthIntent,
  RegistrationFormData,
} from '../types/auth';

export interface LoginRequestPayload {
  email: string;
  password: string;
}

export interface VerifyOtpRequestPayload {
  email: string;
  code: string;
}

export function mapBackendUser(user: BackendUserResponse): AuthUser {
  return {
    id: user.id,
    fullName: user.name,
    email: user.email,
    authProvider: user.auth_provider,
    emailVerified: user.email_verified,
    profileImage: user.profile_image ?? null,
    github: user.github ?? undefined,
    createdAt: user.created_at,
    updatedAt: user.updated_at,
    source: 'backend',
  };
}

/**
 * Frontend authentication service wrapping FastAPI endpoints in backend/app/routes/auth.py.
 * Never fabricates authentication tokens or fake email deliveries.
 */
export const authService = {
  isBackendConfigured(): boolean {
    return isApiConfigured();
  },

  /**
   * Verified backend Google OAuth redirect URL (GET /auth/google/login?intent=...).
   * Returns null when VITE_API_BASE_URL is not configured.
   */
  getGoogleLoginUrl(intent: GoogleAuthIntent = 'login'): string | null {
    const baseUrl = getApiBaseUrl();
    if (!baseUrl) return null;
    return `${baseUrl}${API_ENDPOINTS.auth.googleLogin}?intent=${encodeURIComponent(intent)}`;
  },

  /**
   * Verified backend endpoint: POST /auth/refresh (uses HttpOnly refresh cookie).
   */
  refreshSession(): Promise<BackendTokenResponse> {
    return apiRequest<BackendTokenResponse>(API_ENDPOINTS.auth.refresh, {
      method: 'POST',
      credentials: 'include',
    });
  },

  /**
   * Verified backend endpoint: GET /auth/me (requires Bearer JWT).
   */
  getCurrentUser(accessToken: string): Promise<BackendUserResponse> {
    return apiRequest<BackendUserResponse>(API_ENDPOINTS.auth.me, {
      method: 'GET',
      credentials: 'include',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
  },

  /**
   * Verified backend endpoint: POST /auth/logout (revokes refresh session cookie).
   */
  logout(): Promise<BackendLogoutResponse> {
    return apiRequest<BackendLogoutResponse>(API_ENDPOINTS.auth.logout, {
      method: 'POST',
      credentials: 'include',
    });
  },

  /**
   * Verified backend endpoint: POST /auth/login (email/password provider only).
   */
  login(payload: LoginRequestPayload): Promise<BackendTokenResponse> {
    return apiRequest<BackendTokenResponse>(API_ENDPOINTS.auth.login, {
      method: 'POST',
      credentials: 'include',
      body: JSON.stringify({
        email: payload.email.trim(),
        password: payload.password,
      }),
    });
  },

  /**
   * Verified backend endpoint: POST /auth/register (creates unverified email account & sends OTP).
   */
  register(payload: RegistrationFormData): Promise<BackendRegisterResponse> {
    const cleanedGithub = payload.github?.trim();
    return apiRequest<BackendRegisterResponse>(API_ENDPOINTS.auth.register, {
      method: 'POST',
      credentials: 'include',
      body: JSON.stringify({
        name: payload.fullName.trim(),
        email: payload.email.trim(),
        password: payload.password,
        ...(cleanedGithub ? { github: cleanedGithub } : {}),
      }),
    });
  },

  /**
   * Verified backend endpoint: POST /auth/verify-otp (marks account verified & sets refresh cookie).
   */
  verifyOtp(payload: VerifyOtpRequestPayload): Promise<BackendTokenResponse> {
    return apiRequest<BackendTokenResponse>(API_ENDPOINTS.auth.verifyOtp, {
      method: 'POST',
      credentials: 'include',
      body: JSON.stringify({
        email: payload.email.trim(),
        code: payload.code.trim(),
      }),
    });
  },

  /**
   * Verified backend endpoint: POST /auth/resend-otp (resends 4-digit OTP subject to rate limit).
   */
  resendOtp(email: string): Promise<BackendResendOtpResponse> {
    return apiRequest<BackendResendOtpResponse>(API_ENDPOINTS.auth.resendOtp, {
      method: 'POST',
      credentials: 'include',
      body: JSON.stringify({ email: email.trim() }),
    });
  },

  /**
   * Verified backend endpoint: POST /auth/forgot-password.
   */
  forgotPassword(email: string) {
    return apiRequest<{ message: string }>(API_ENDPOINTS.auth.forgotPassword, {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  /**
   * Verified backend endpoint: POST /auth/reset-password.
   */
  resetPassword(payload: { token: string; new_password: string }) {
    return apiRequest<{ message: string }>(API_ENDPOINTS.auth.resetPassword, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  isPasswordResetSupported(): boolean {
    return isApiConfigured();
  },

  /**
   * Verified backend endpoint: PATCH /auth/me (persists profile fields to PostgreSQL).
   */
  updateProfile(payload: {
    fullName?: string;
    profileImage?: string | null;
    github?: string | null;
  }): Promise<BackendUserResponse> {
    const body: Record<string, string | null> = {};
    if (payload.fullName !== undefined) {
      body.name = payload.fullName.trim();
    }
    if (payload.profileImage !== undefined) {
      body.profile_image = payload.profileImage ? payload.profileImage.trim() : null;
    }
    if (payload.github !== undefined) {
      body.github = payload.github ? payload.github.trim() : null;
    }
    return apiRequest<BackendUserResponse>(API_ENDPOINTS.auth.updateProfile, {
      method: 'PATCH',
      credentials: 'include',
      body: JSON.stringify(body),
    });
  },

  isProfileUpdateSupported(): boolean {
    return isApiConfigured();
  },
};
