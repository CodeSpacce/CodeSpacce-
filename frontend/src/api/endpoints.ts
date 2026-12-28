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
  projects: {
    list: '/projects',
    create: '/projects',
    byId: (projectId: string | number) => `/projects/${encodeURIComponent(String(projectId))}`,
  },
  folders: {
    list: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/folders`,
    create: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/folders`,
    byId: (projectId: string | number, folderId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/folders/${encodeURIComponent(String(folderId))}`,
  },
  files: {
    list: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/files`,
    create: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/files`,
    byId: (projectId: string | number, fileId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/files/${encodeURIComponent(String(fileId))}`,
    move: (projectId: string | number, fileId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/files/${encodeURIComponent(String(fileId))}/move`,
  },
  /** @deprecated Legacy workspace endpoints kept until Stage A4.2.2.3 migrates workspaceService.ts. */
  workspace: {
    project: '/workspace/project',
    files: '/workspace/files',
    fileById: (fileId: string) => `/workspace/files/${encodeURIComponent(fileId)}`,
  },
} as const;
