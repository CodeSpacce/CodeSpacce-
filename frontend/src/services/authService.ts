import { apiRequest } from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';
import type { ApiResponse } from '../types/api';
import type { OtpVerificationResult, RegistrationFormData } from '../types/auth';

export interface LoginRequestPayload {
  email: string;
  password: string;
}

export interface VerifyOtpRequestPayload {
  email: string;
  code: string;
}

/**
 * Service contract prepared for backend authentication integration.
 * Not wired to fake APIs; requires VITE_API_BASE_URL to be configured.
 */
export const authService = {
  login(payload: LoginRequestPayload) {
    return apiRequest<ApiResponse<{ token?: string }>>(API_ENDPOINTS.auth.login, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  register(payload: RegistrationFormData) {
    return apiRequest<ApiResponse<{ email: string }>>(API_ENDPOINTS.auth.register, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  verifyOtp(payload: VerifyOtpRequestPayload) {
    return apiRequest<OtpVerificationResult>(API_ENDPOINTS.auth.verifyOtp, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  resendOtp(email: string) {
    return apiRequest<ApiResponse<{ sent: boolean }>>(API_ENDPOINTS.auth.resendOtp, {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },
};
