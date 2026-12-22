import { apiRequest, isApiConfigured } from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';
import type { ApiResponse } from '../types/api';
import type { LanguageId, WorkspaceFile } from '../types/workspace';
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

export const workspaceService = {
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
