export interface PaginationQuery {
  limit?: number;
  offset?: number;
  q?: string;
}

function buildQuerySuffix(params: PaginationQuery): string {
  const search = new URLSearchParams();
  if (typeof params.limit === 'number' && Number.isFinite(params.limit)) {
    search.set('limit', String(params.limit));
  }
  if (typeof params.offset === 'number' && Number.isFinite(params.offset)) {
    search.set('offset', String(params.offset));
  }
  if (params.q && params.q.trim()) {
    search.set('q', params.q.trim());
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

export const API_ENDPOINTS = {
  auth: {
    // Verified existing backend FastAPI endpoints (backend/app/routes/auth.py)
    googleLogin: '/auth/google/login',
    googleCallback: '/auth/google/callback',
    refresh: '/auth/refresh',
    logout: '/auth/logout',
    me: '/auth/me',
    updateProfile: '/auth/me',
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
    health: '/health',
    workerHealth: '/health/workers',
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
    search: (q: string) => `/projects?q=${encodeURIComponent(q)}`,
    paginated: (params: PaginationQuery = {}) => `/projects${buildQuerySuffix(params)}`,
    shared: '/projects/shared',
    create: '/projects',
    byId: (projectId: string | number) => `/projects/${encodeURIComponent(String(projectId))}`,
    files: (projectId: string | number) => `/projects/${encodeURIComponent(String(projectId))}/files`,
    fileById: (projectId: string | number, fileId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/files/${encodeURIComponent(String(fileId))}`,
    moveFile: (projectId: string | number, fileId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/files/${encodeURIComponent(String(fileId))}/move`,
    folders: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/folders`,
    folderById: (projectId: string | number, folderId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/folders/${encodeURIComponent(String(folderId))}`,
    exportZip: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/export`,
    exportFolderZip: (projectId: string | number, folderId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/folders/${encodeURIComponent(String(folderId))}/export`,
    members: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/members`,
    memberById: (projectId: string | number, userId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/members/${encodeURIComponent(String(userId))}`,
    shareLinks: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/share-links`,
    shareLinkById: (projectId: string | number, linkId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/share-links/${encodeURIComponent(String(linkId))}`,
  },
  folders: {
    list: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/folders`,
    paginated: (projectId: string | number, params: PaginationQuery = {}) =>
      `/projects/${encodeURIComponent(String(projectId))}/folders${buildQuerySuffix(params)}`,
    create: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/folders`,
    byId: (projectId: string | number, folderId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/folders/${encodeURIComponent(String(folderId))}`,
  },
  files: {
    list: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/files`,
    paginated: (projectId: string | number, params: PaginationQuery = {}) =>
      `/projects/${encodeURIComponent(String(projectId))}/files${buildQuerySuffix(params)}`,
    create: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/files`,
    byId: (projectId: string | number, fileId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/files/${encodeURIComponent(String(fileId))}`,
    move: (projectId: string | number, fileId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/files/${encodeURIComponent(String(fileId))}/move`,
  },
  assistant: {
    chat: '/assistant/chat',
  },
  github: {
    connect: '/github/connect',
    connection: '/github/connection',
    repositories: '/github/repositories',
    branches: (owner: string, repo: string) =>
      `/github/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`,
    deleteBranch: (owner: string, repo: string, branch: string) =>
      `/github/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodeURIComponent(branch)}`,
    commits: (owner: string, repo: string) =>
      `/github/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits`,
    importProject: '/projects/github/import',
    projectStatus: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/github/status`,
    projectPush: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/github/push`,
    projectPull: (projectId: string | number) =>
      `/projects/${encodeURIComponent(String(projectId))}/github/pull`,
  },
  /** @deprecated Legacy workspace endpoints kept until Stage A4.2.2.3 migrates workspaceService.ts. */
  workspace: {
    project: '/workspace/project',
    files: '/workspace/files',
    fileById: (fileId: string) => `/workspace/files/${encodeURIComponent(fileId)}`,
  },
} as const;
