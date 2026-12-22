export const API_ENDPOINTS = {
  auth: {
    // Verified existing backend FastAPI endpoints (backend/app/routes/auth.py)
    googleLogin: '/auth/google/login',
    googleCallback: '/auth/google/callback',
    refresh: '/auth/refresh',
    logout: '/auth/logout',
    me: '/auth/me',
    forgotPassword: '/auth/forgot-password',
    resetPassword: '/auth/reset-password',
    // Planned email/password contracts (backend implementation pending)
    login: '/auth/login',
    register: '/auth/register',
    verifyOtp: '/auth/verify-otp',
    resendOtp: '/auth/resend-otp',
  },
  compiler: {
    execute: '/execute',
    languages: '/languages',
    health: '/health',
  },
  workspace: {
    project: '/workspace/project',
    files: '/workspace/files',
    fileById: (fileId: string) => `/workspace/files/${encodeURIComponent(fileId)}`,
  },
} as const;
