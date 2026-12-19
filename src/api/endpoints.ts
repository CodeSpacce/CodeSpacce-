export const API_ENDPOINTS = {
  auth: {
    login: '/auth/login',
    register: '/auth/register',
    verifyOtp: '/auth/verify-otp',
    resendOtp: '/auth/resend-otp',
    logout: '/auth/logout',
    me: '/auth/me',
  },
  compiler: {
    execute: '/compiler/execute',
  },
  workspace: {
    project: '/workspace/project',
    files: '/workspace/files',
    fileById: (fileId: string) => `/workspace/files/${encodeURIComponent(fileId)}`,
  },
} as const;
