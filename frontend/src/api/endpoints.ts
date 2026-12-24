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
    executeAsync: '/execute/async',
    executionStatus: (jobId: string) => `/executions/${encodeURIComponent(jobId)}`,
    executeBatch: '/execute/batch',
    debug: '/debug',
    languages: '/languages',
    health: '/health/workers',
  },
  compilerProxy: {
    execute: '/compiler/execute',
    executeAsync: '/compiler/execute/async',
    executionStatus: (jobId: string) => `/compiler/executions/${encodeURIComponent(jobId)}`,
    executeBatch: '/compiler/execute/batch',
    debug: '/compiler/debug',
    languages: '/compiler/languages',
    health: '/compiler/health',
  },
  workspace: {
    project: '/workspace/project',
    files: '/workspace/files',
    fileById: (fileId: string) => `/workspace/files/${encodeURIComponent(fileId)}`,
  },
} as const;
