import { ApiClientError, apiRequest, isApiConfigured } from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';

export const WORKSPACE_CONTENT_TIMEOUT_MS = 45_000;
export const WORKSPACE_TREE_TIMEOUT_MS = 30_000;
import type { ApiResponse } from '../types/api';
import type {
  BackendFile,
  BackendFileSummary,
  BackendFolder,
  FileCreateInput,
  FileMoveInput,
  FileUpdateInput,
  FolderCreateInput,
  FolderUpdateInput,
  LanguageId,
  WorkspaceFile,
} from '../types/workspace';
import { getLanguageById, inferLanguageFromFileName } from '../utils/languages';
import { loadWorkspaceFiles, saveWorkspaceFiles } from '../utils/workspace';

/**
 * Required backend API contract for workspace persistence (Phase 3+):
 *
 * GET  /workspace/project
 *   Response: ApiResponse<WorkspaceProjectSnapshot>
 *
 * PUT  /workspace/project
 *   Request:  WorkspaceProjectSnapshot
 *   Response: ApiResponse<{ savedAt: number; fileCount: number }>
 *
 * PUT  /workspace/files/:fileId
 *   Request:  WorkspaceFilePayload
 *   Response: ApiResponse<{ file: WorkspaceFilePayload }>
 *
 * DELETE /workspace/files/:fileId
 *   Response: ApiResponse<{ deletedId: string }>
 */
export interface WorkspaceFilePayload {
  id: string;
  name: string;
  languageId: LanguageId;
  content: string;
  compilerVersion: string;
  updatedAt: number;
}

export interface WorkspaceProjectSnapshot {
  projectId: string;
  activeFileId: string | null;
  openTabIds: string[];
  files: WorkspaceFilePayload[];
  updatedAt: number;
}

export interface WorkspacePersistenceResult {
  source: 'api' | 'local';
  savedAt: number;
  error?: string;
}

function toPayload(file: WorkspaceFile): WorkspaceFilePayload {
  return {
    id: file.id,
    name: file.name,
    languageId: file.languageId,
    content: file.content,
    compilerVersion: file.compilerVersion,
    updatedAt: file.updatedAt,
  };
}

function requireWorkspaceToken(accessToken?: string | null): string {
  if (!accessToken) {
    throw new ApiClientError({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Authentication required to access project files.',
    });
  }
  return accessToken;
}

function normalizeLanguageId(rawLanguage: string, fileName: string): LanguageId {
  const lowered = rawLanguage.trim().toLowerCase();
  const known: ReadonlySet<string> = new Set([
    'c',
    'cpp',
    'python',
    'html',
    'css',
    'javascript',
    'java',
    'php',
    'ruby',
    'go',
  ]);
  if (known.has(lowered)) {
    return lowered as LanguageId;
  }
  return inferLanguageFromFileName(fileName) ?? 'python';
}

export function mapBackendFileToWorkspaceFile(file: BackendFile): WorkspaceFile {
  const languageId = normalizeLanguageId(file.language, file.name);
  const lang = getLanguageById(languageId);
  const content = file.content ?? '';
  const createdAt = Date.parse(file.created_at) || Date.now();
  const updatedAt = Date.parse(file.updated_at) || createdAt;
  return {
    id: String(file.id),
    name: file.name,
    languageId,
    content,
    savedContent: content,
    compilerVersion: lang.defaultCompiler,
    createdAt,
    updatedAt,
    version: file.version,
    folderId: file.folder_id,
    filePath: file.file_path,
  };
}

export const workspaceService = {
  // --- Backend Folder APIs ---

  async listFolders(
    projectId: string | number,
    accessToken?: string | null,
    signal?: AbortSignal
  ): Promise<BackendFolder[]> {
    const token = requireWorkspaceToken(accessToken);
    return apiRequest<BackendFolder[]>(API_ENDPOINTS.folders.list(projectId), {
      method: 'GET',
      credentials: 'include',
      retryOnUnauthorized: true,
      retryTransientGet: true,
      timeoutMs: WORKSPACE_TREE_TIMEOUT_MS,
      signal,
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  async createFolder(
    projectId: string | number,
    input: FolderCreateInput,
    accessToken?: string | null
  ): Promise<BackendFolder> {
    const token = requireWorkspaceToken(accessToken);
    return apiRequest<BackendFolder>(API_ENDPOINTS.folders.create(projectId), {
      method: 'POST',
      credentials: 'include',
      retryOnUnauthorized: true,
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(input),
    });
  },

  async renameFolder(
    projectId: string | number,
    folderId: string | number,
    input: FolderUpdateInput,
    accessToken?: string | null
  ): Promise<BackendFolder> {
    const token = requireWorkspaceToken(accessToken);
    return apiRequest<BackendFolder>(API_ENDPOINTS.folders.byId(projectId, folderId), {
      method: 'PATCH',
      credentials: 'include',
      retryOnUnauthorized: true,
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(input),
    });
  },

  async deleteFolder(
    projectId: string | number,
    folderId: string | number,
    accessToken?: string | null
  ): Promise<void> {
    const token = requireWorkspaceToken(accessToken);
    await apiRequest<null>(API_ENDPOINTS.folders.byId(projectId, folderId), {
      method: 'DELETE',
      credentials: 'include',
      retryOnUnauthorized: true,
      timeoutMs: WORKSPACE_TREE_TIMEOUT_MS,
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  // --- Backend File APIs ---

  async listFiles(
    projectId: string | number,
    accessToken?: string | null,
    signal?: AbortSignal
  ): Promise<BackendFileSummary[]> {
    const token = requireWorkspaceToken(accessToken);
    return apiRequest<BackendFileSummary[]>(API_ENDPOINTS.files.list(projectId), {
      method: 'GET',
      credentials: 'include',
      retryOnUnauthorized: true,
      retryTransientGet: true,
      timeoutMs: WORKSPACE_TREE_TIMEOUT_MS,
      signal,
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  async getFile(
    projectId: string | number,
    fileId: string | number,
    accessToken?: string | null,
    signal?: AbortSignal
  ): Promise<BackendFile> {
    const token = requireWorkspaceToken(accessToken);
    return apiRequest<BackendFile>(API_ENDPOINTS.files.byId(projectId, fileId), {
      method: 'GET',
      credentials: 'include',
      retryOnUnauthorized: true,
      retryTransientGet: true,
      timeoutMs: WORKSPACE_CONTENT_TIMEOUT_MS,
      signal,
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  async createFile(
    projectId: string | number,
    input: FileCreateInput,
    accessToken?: string | null
  ): Promise<BackendFile> {
    const token = requireWorkspaceToken(accessToken);
    return apiRequest<BackendFile>(API_ENDPOINTS.files.create(projectId), {
      method: 'POST',
      credentials: 'include',
      retryOnUnauthorized: true,
      timeoutMs: WORKSPACE_CONTENT_TIMEOUT_MS,
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(input),
    });
  },

  async updateFile(
    projectId: string | number,
    fileId: string | number,
    input: FileUpdateInput,
    accessToken?: string | null
  ): Promise<BackendFile> {
    const token = requireWorkspaceToken(accessToken);
    return apiRequest<BackendFile>(API_ENDPOINTS.files.byId(projectId, fileId), {
      method: 'PATCH',
      credentials: 'include',
      retryOnUnauthorized: true,
      timeoutMs: WORKSPACE_CONTENT_TIMEOUT_MS,
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(input),
    });
  },

  async moveFile(
    projectId: string | number,
    fileId: string | number,
    input: FileMoveInput,
    accessToken?: string | null
  ): Promise<BackendFile> {
    const token = requireWorkspaceToken(accessToken);
    return apiRequest<BackendFile>(API_ENDPOINTS.files.move(projectId, fileId), {
      method: 'PATCH',
      credentials: 'include',
      retryOnUnauthorized: true,
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(input),
    });
  },

  async deleteFile(
    projectId: string | number,
    fileId: string | number,
    accessToken?: string | null
  ): Promise<void> {
    const token = requireWorkspaceToken(accessToken);
    await apiRequest<null>(API_ENDPOINTS.files.byId(projectId, fileId), {
      method: 'DELETE',
      credentials: 'include',
      retryOnUnauthorized: true,
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  // --- Legacy / Scratchpad Helpers ---
  /**
   * Remote file saving requires a configured backend, an active backend session,
   * and numeric backend project/file IDs matching PATCH /projects/{project_id}/files/{file_id}.
   */
  isRemotePersistenceAvailable(
    projectId?: string | null,
    fileId?: string | null,
    accessToken?: string | null
  ): boolean {
    if (!isApiConfigured() || !accessToken) return false;
    return Boolean(projectId && /^\d+$/.test(projectId) && fileId && /^\d+$/.test(fileId));
  },

  /**
   * Local development storage (strictly separate from backend API persistence).
   */
  loadLocalProject(): {
    files: WorkspaceFile[] | null;
    activeFileId: string | null;
    openTabIds: string[] | null;
  } {
    const files = loadWorkspaceFiles();
    if (!files) {
      return { files: null, activeFileId: null, openTabIds: null };
    }

    try {
      const activeId = window.localStorage.getItem('codespacce-active-file-id');
      const rawTabs = window.localStorage.getItem('codespacce-open-tab-ids');
      const openTabIds = rawTabs ? (JSON.parse(rawTabs) as string[]) : null;
      return { files, activeFileId: activeId, openTabIds };
    } catch {
      return { files, activeFileId: files[0]?.id ?? null, openTabIds: null };
    }
  },

  saveLocalProject(
    files: WorkspaceFile[],
    activeFileId: string | null,
    openTabIds: string[]
  ): WorkspacePersistenceResult {
    const fileSave = saveWorkspaceFiles(files);
    if (!fileSave.ok) {
      return { source: 'local', savedAt: Date.now(), error: fileSave.error };
    }
    try {
      if (activeFileId) {
        window.localStorage.setItem('codespacce-active-file-id', activeFileId);
      } else {
        window.localStorage.removeItem('codespacce-active-file-id');
      }
      window.localStorage.setItem('codespacce-open-tab-ids', JSON.stringify(openTabIds));
      return { source: 'local', savedAt: Date.now() };
    } catch (error) {
      return {
        source: 'local',
        savedAt: Date.now(),
        error: error instanceof Error ? error.message : 'Unable to save workspace metadata locally.',
      };
    }
  },

  /**
   * Remote backend project load — only invoked when VITE_API_BASE_URL is configured.
   */
  async loadRemoteProject(): Promise<ApiResponse<WorkspaceProjectSnapshot>> {
    return apiRequest<ApiResponse<WorkspaceProjectSnapshot>>(API_ENDPOINTS.workspace.project, {
      method: 'GET',
    });
  },

  /**
   * Remote single-file save — only invoked when VITE_API_BASE_URL is configured.
   */
  async saveRemoteFile(file: WorkspaceFile): Promise<ApiResponse<{ file: WorkspaceFilePayload }>> {
    return apiRequest<ApiResponse<{ file: WorkspaceFilePayload }>>(
      API_ENDPOINTS.workspace.fileById(file.id),
      {
        method: 'PUT',
        body: JSON.stringify(toPayload(file)),
      }
    );
  },

  /**
   * Remote full-project save — only invoked when VITE_API_BASE_URL is configured.
   */
  async saveRemoteProject(
    snapshot: WorkspaceProjectSnapshot
  ): Promise<ApiResponse<{ savedAt: number; fileCount: number }>> {
    return apiRequest<ApiResponse<{ savedAt: number; fileCount: number }>>(
      API_ENDPOINTS.workspace.project,
      {
        method: 'PUT',
        body: JSON.stringify(snapshot),
      }
    );
  },
};
