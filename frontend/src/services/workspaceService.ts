import {
  apiRequest,
  apiRequestBlob,
  apiRequestWithMeta,
  ApiClientError,
  type BlobDownloadResponse,
  isApiConfigured,
} from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';
import type { DashboardProject } from '../types/dashboard';
import type {
  BackendFile,
  BackendFileSummary,
  BackendFolder,
  FileCreateInput,
  FileMoveInput,
  FileUpdateInput,
  FileVersionConflictInfo,
  FolderCreateInput,
  FolderUpdateInput,
  LanguageId,
  WorkspaceFile,
  WorkspaceFolder,
} from '../types/workspace';
import type {
  UploadBatchProgress,
  UploadFailedItem,
  UploadFilesBatchResult,
} from '../utils/fileUpload';
import { resolveFolderPaths } from '../utils/folderTree';
import {
  getLanguageById,
  inferLanguageFromFileName,
  normalizeCompilerVersion,
} from '../utils/languages';
import { loadWorkspaceFiles, saveWorkspaceFiles } from '../utils/workspace';
import { createStoredZipBlob, sanitizeArchiveName } from '../utils/zipArchive';
import {
  type BackendProjectResponse,
  mapBackendProject,
} from './dashboardService';

export const WORKSPACE_CONTENT_TIMEOUT_MS = 45_000;
export const WORKSPACE_TREE_TIMEOUT_MS = 30_000;

export interface BackendFileDetailResponse extends Omit<BackendFileSummary, 'version'> {
  content: string | null;
  version?: number | null;
}

export interface BackendFolderResponse {
  id: number;
  name: string;
  project_id: number;
  parent_folder_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface WorkspacePersistenceResult {
  source: 'api' | 'local';
  savedAt: number;
  error?: string;
}

export function parseFileConflictError(
  error: unknown,
  file: Pick<WorkspaceFile, 'id' | 'name'>
): FileVersionConflictInfo | null {
  if (!(error instanceof ApiClientError) || error.status !== 409) {
    return null;
  }

  let expectedVersion: number | null = null;
  let currentVersion: number | null = null;
  let currentUpdatedAt: string | null = null;

  const conflictSource =
    error.conflict ??
    (error.details && typeof error.details === 'object' && 'conflict' in error.details
      ? (error.details as { conflict?: unknown }).conflict
      : null);

  if (conflictSource && typeof conflictSource === 'object') {
    const record = conflictSource as {
      expected_version?: unknown;
      current_version?: unknown;
      current_updated_at?: unknown;
    };
    if (typeof record.expected_version === 'number' && Number.isFinite(record.expected_version)) {
      expectedVersion = record.expected_version;
    }
    if (typeof record.current_version === 'number' && Number.isFinite(record.current_version)) {
      currentVersion = record.current_version;
    }
    if (typeof record.current_updated_at === 'string' && record.current_updated_at.trim()) {
      currentUpdatedAt = record.current_updated_at.trim();
    }
  }

  return {
    fileId: file.id,
    fileName: file.name,
    message:
      error.message ||
      `${file.name} was modified concurrently on the server. Reload the latest version before saving.`,
    expectedVersion,
    currentVersion,
    currentUpdatedAt,
  };
}

function parseTimestamp(iso: string | undefined, fallback = Date.now()): number {
  if (!iso) return fallback;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? fallback : parsed;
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
  if (lowered === 'c++' || lowered === 'cpp') return 'cpp';
  if (lowered === 'js' || lowered === 'javascript' || lowered === 'node') return 'javascript';
  if (lowered === 'py' || lowered === 'python') return 'python';
  if (lowered === 'rb' || lowered === 'ruby') return 'ruby';
  if (lowered === 'golang' || lowered === 'go') return 'go';
  if (lowered === 'htm' || lowered === 'html') return 'html';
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

export function mapBackendFileToWorkspaceFile(
  file: BackendFile | BackendFileDetailResponse | BackendFileSummary,
  fallbackContent = ''
): WorkspaceFile {
  const languageId = normalizeLanguageId(file.language, file.name);
  const lang = getLanguageById(languageId);
  const content = 'content' in file && typeof file.content === 'string' ? file.content : fallbackContent;
  const createdAt = parseTimestamp(file.created_at);
  const updatedAt = parseTimestamp(file.updated_at, createdAt);
  const version =
    'version' in file && typeof file.version === 'number' && Number.isFinite(file.version)
      ? file.version
      : undefined;

  return {
    id: String(file.id),
    name: file.name,
    languageId,
    content,
    savedContent: content,
    compilerVersion: lang.defaultCompiler,
    createdAt,
    updatedAt,
    ...(version !== undefined ? { version } : {}),
    folderId: file.folder_id as unknown as WorkspaceFile['folderId'],
    filePath: file.file_path || file.name,
  };
}

export function mapBackendFolderToWorkspaceFolder(
  folder: BackendFolderResponse
): WorkspaceFolder {
  const createdAt = parseTimestamp(folder.created_at);
  const updatedAt = parseTimestamp(folder.updated_at, createdAt);
  return {
    id: String(folder.id),
    name: folder.name,
    parentFolderId:
      folder.parent_folder_id !== null && folder.parent_folder_id !== undefined
        ? String(folder.parent_folder_id)
        : null,
    path: folder.name,
    createdAt,
    updatedAt,
  };
}

function getLocalFoldersStorageKey(projectId?: string): string {
  return projectId
    ? `codespacce-project-folders-${projectId}`
    : 'codespacce-workspace-folders';
}

export const workspaceService = {
  // --- A4 Backend Folder APIs ---

  async listFolders(
    projectId: string | number,
    accessToken?: string | null,
    signal?: AbortSignal
  ): Promise<BackendFolder[]> {
    const token = requireWorkspaceToken(accessToken);
    const pageLimit = 200;
    const maxPages = 50;
    const collected: BackendFolder[] = [];
    for (let page = 0; page < maxPages; page += 1) {
      const offset = page * pageLimit;
      const { data, totalCount } = await apiRequestWithMeta<BackendFolder[]>(
        API_ENDPOINTS.folders.paginated(projectId, { limit: pageLimit, offset }),
        {
          method: 'GET',
          credentials: 'include',
          retryOnUnauthorized: true,
          retryTransientGet: true,
          timeoutMs: WORKSPACE_TREE_TIMEOUT_MS,
          signal,
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      collected.push(...data);
      if (data.length < pageLimit || (totalCount !== null && collected.length >= totalCount)) {
        break;
      }
    }
    return collected;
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

  // --- A4 Backend File APIs ---

  async listFiles(
    projectId: string | number,
    accessToken?: string | null,
    signal?: AbortSignal
  ): Promise<BackendFileSummary[]> {
    const token = requireWorkspaceToken(accessToken);
    const pageLimit = 200;
    const maxPages = 50;
    const collected: BackendFileSummary[] = [];
    for (let page = 0; page < maxPages; page += 1) {
      const offset = page * pageLimit;
      const { data, totalCount } = await apiRequestWithMeta<BackendFileSummary[]>(
        API_ENDPOINTS.files.paginated(projectId, { limit: pageLimit, offset }),
        {
          method: 'GET',
          credentials: 'include',
          retryOnUnauthorized: true,
          retryTransientGet: true,
          timeoutMs: WORKSPACE_TREE_TIMEOUT_MS,
          signal,
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      collected.push(...data);
      if (data.length < pageLimit || (totalCount !== null && collected.length >= totalCount)) {
        break;
      }
    }
    return collected;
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

  // --- Remote / Local Persistence & ZIP Export Helpers ---

  isRemoteProject(projectId?: string | null, accessToken?: string | null): boolean {
    if (!isApiConfigured() || !accessToken) return false;
    return Boolean(projectId && /^\d+$/.test(projectId));
  },

  isRemotePersistenceAvailable(
    projectId?: string | null,
    fileId?: string | null,
    accessToken?: string | null
  ): boolean {
    if (!isApiConfigured() || !accessToken) return false;
    return Boolean(projectId && /^\d+$/.test(projectId) && fileId && /^\d+$/.test(fileId));
  },

  loadLocalProject(): {
    files: WorkspaceFile[] | null;
    activeFileId: string | null;
    openTabIds: string[] | null;
  } {
    const files = loadWorkspaceFiles();
    if (!files) {
      return { files: null, activeFileId: null, openTabIds: null };
    }

    const normalizedFiles = files.map((file) => ({
      ...file,
      compilerVersion: normalizeCompilerVersion(file.languageId, file.compilerVersion),
    }));

    try {
      const activeId = window.localStorage.getItem('codespacce-active-file-id');
      const rawTabs = window.localStorage.getItem('codespacce-open-tab-ids');
      const openTabIds = rawTabs ? (JSON.parse(rawTabs) as string[]) : null;
      return { files: normalizedFiles, activeFileId: activeId, openTabIds };
    } catch {
      return {
        files: normalizedFiles,
        activeFileId: normalizedFiles[0]?.id ?? null,
        openTabIds: null,
      };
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

  async listRemoteFileSummaries(projectId: string): Promise<BackendFileSummary[]> {
    const summaries = await apiRequest<BackendFileSummary[]>(
      API_ENDPOINTS.projects.files(projectId),
      { method: 'GET', retryTransientGet: true }
    );
    return Array.isArray(summaries) ? summaries : [];
  },

  async loadRemoteProject(projectId: string): Promise<DashboardProject> {
    const [project, files] = await Promise.all([
      apiRequest<BackendProjectResponse>(API_ENDPOINTS.projects.byId(projectId), {
        method: 'GET',
        retryTransientGet: true,
      }),
      this.listRemoteFileSummaries(projectId).catch(() => []),
    ]);
    return mapBackendProject(project, { fileCount: files.length });
  },

  async loadRemoteFiles(projectId: string): Promise<WorkspaceFile[]> {
    const summaries = await this.listRemoteFileSummaries(projectId);

    if (summaries.length === 0) {
      return [];
    }

    const detailed = await Promise.all(
      summaries.map((summary) =>
        apiRequest<BackendFileDetailResponse>(
          API_ENDPOINTS.projects.fileById(projectId, summary.id),
          { method: 'GET', retryTransientGet: true }
        )
      )
    );

    return detailed.map((file) => mapBackendFileToWorkspaceFile(file));
  },

  loadLocalFolders(projectId?: string): WorkspaceFolder[] {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(getLocalFoldersStorageKey(projectId));
      if (!raw) return [];
      const parsed = JSON.parse(raw) as WorkspaceFolder[];
      return Array.isArray(parsed) ? resolveFolderPaths(parsed) : [];
    } catch {
      return [];
    }
  },

  saveLocalFolders(
    folders: ReadonlyArray<WorkspaceFolder>,
    projectId?: string
  ): WorkspacePersistenceResult {
    if (typeof window === 'undefined') {
      return { source: 'local', savedAt: Date.now() };
    }
    try {
      window.localStorage.setItem(
        getLocalFoldersStorageKey(projectId),
        JSON.stringify(folders)
      );
      return { source: 'local', savedAt: Date.now() };
    } catch (error) {
      return {
        source: 'local',
        savedAt: Date.now(),
        error:
          error instanceof Error ? error.message : 'Unable to save workspace folders locally.',
      };
    }
  },

  async loadRemoteFolders(projectId: string): Promise<WorkspaceFolder[]> {
    const rawFolders = await apiRequest<BackendFolderResponse[]>(
      API_ENDPOINTS.projects.folders(projectId),
      { method: 'GET', retryTransientGet: true }
    );
    if (!Array.isArray(rawFolders) || rawFolders.length === 0) {
      return [];
    }
    return resolveFolderPaths(rawFolders.map((folder) => mapBackendFolderToWorkspaceFolder(folder)));
  },

  async createRemoteFolder(
    projectId: string,
    params: { name: string; parentFolderId?: string | null }
  ): Promise<WorkspaceFolder> {
    const trimmedName = params.name.trim();
    let numericParentId: number | null = null;
    if (params.parentFolderId !== null && params.parentFolderId !== undefined) {
      if (!/^\d+$/.test(params.parentFolderId)) {
        throw new Error('Selected parent folder is not synced with the backend project.');
      }
      numericParentId = Number(params.parentFolderId);
    }

    const created = await apiRequest<BackendFolderResponse>(
      API_ENDPOINTS.projects.folders(projectId),
      {
        method: 'POST',
        body: JSON.stringify({
          name: trimmedName,
          parent_folder_id: numericParentId,
        }),
      }
    );

    return mapBackendFolderToWorkspaceFolder(created);
  },

  async createRemoteFile(
    projectId: string,
    params: {
      name: string;
      filePath?: string;
      folderId?: string | null;
      languageId: LanguageId;
      content: string;
    }
  ): Promise<WorkspaceFile> {
    const numericFolderId =
      params.folderId && /^\d+$/.test(params.folderId) ? Number(params.folderId) : null;
    const payload: Record<string, unknown> = {
      name: params.name,
      language: params.languageId,
      content: params.content,
    };
    if (numericFolderId !== null) {
      payload.folder_id = numericFolderId;
    } else if (params.filePath) {
      payload.file_path = params.filePath;
    } else {
      payload.file_path = params.name;
    }

    const created = await apiRequest<BackendFileDetailResponse>(
      API_ENDPOINTS.projects.files(projectId),
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return mapBackendFileToWorkspaceFile(created, params.content);
  },

  async uploadRemoteFiles(
    projectId: string,
    params: {
      files: ReadonlyArray<{
        name: string;
        languageId: LanguageId;
        content: string;
      }>;
      folderId?: string | null;
    },
    onProgress?: (progress: UploadBatchProgress) => void
  ): Promise<UploadFilesBatchResult> {
    if (params.folderId !== null && params.folderId !== undefined && !/^\d+$/.test(params.folderId)) {
      throw new Error('Selected destination folder is not synced with the backend project.');
    }

    const uploaded: WorkspaceFile[] = [];
    const failed: UploadFailedItem[] = [];
    const total = params.files.length;

    for (let index = 0; index < total; index += 1) {
      const item = params.files[index];
      onProgress?.({
        completed: index,
        total,
        currentFileName: item.name,
      });

      try {
        const created = await this.createRemoteFile(projectId, {
          name: item.name,
          folderId: params.folderId ?? null,
          languageId: item.languageId,
          content: item.content,
        });
        uploaded.push(created);
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : `Failed to upload ${item.name}.`;
        failed.push({ name: item.name, error: msg });

        const isFatalAuthOrNetwork =
          error instanceof ApiClientError &&
          (error.status === 401 ||
            error.status === 403 ||
            error.code === 'NETWORK_ERROR' ||
            error.code === 'NOT_CONFIGURED');

        if (isFatalAuthOrNetwork) {
          for (let rem = index + 1; rem < total; rem += 1) {
            failed.push({ name: params.files[rem].name, error: msg });
          }
          break;
        }
      }
    }

    onProgress?.({
      completed: total,
      total,
      currentFileName: '',
    });

    return {
      uploaded,
      failed,
      error: failed[0]?.error,
    };
  },

  async renameRemoteFile(
    projectId: string,
    fileId: string,
    params: { name: string; languageId?: LanguageId; expectedVersion?: number }
  ): Promise<WorkspaceFile> {
    const updated = await apiRequest<BackendFileDetailResponse>(
      API_ENDPOINTS.projects.fileById(projectId, fileId),
      {
        method: 'PATCH',
        body: JSON.stringify({
          name: params.name,
          ...(params.languageId ? { language: params.languageId } : {}),
          expected_version: params.expectedVersion ?? 1,
        }),
      }
    );
    return mapBackendFileToWorkspaceFile(updated);
  },

  async fetchRemoteFile(projectId: string, fileId: string): Promise<WorkspaceFile> {
    const detailed = await apiRequest<BackendFileDetailResponse>(
      API_ENDPOINTS.projects.fileById(projectId, fileId),
      { method: 'GET', retryTransientGet: true }
    );
    return mapBackendFileToWorkspaceFile(detailed);
  },

  async saveRemoteFile(projectId: string, file: WorkspaceFile): Promise<WorkspaceFile> {
    const updated = await apiRequest<BackendFileDetailResponse>(
      API_ENDPOINTS.projects.fileById(projectId, file.id),
      {
        method: 'PATCH',
        body: JSON.stringify({
          name: file.name,
          language: file.languageId,
          content: file.content,
          expected_version: typeof file.version === 'number' ? file.version : 1,
        }),
      }
    );
    return mapBackendFileToWorkspaceFile(updated, file.content);
  },

  async moveRemoteFile(
    projectId: string,
    fileId: string,
    params: { folderId: string | null }
  ): Promise<WorkspaceFile> {
    if (!/^\d+$/.test(fileId)) {
      throw new Error('Only files synced with the backend project can be moved via the server.');
    }

    let numericFolderId: number | null = null;
    if (params.folderId !== null) {
      if (!/^\d+$/.test(params.folderId)) {
        throw new Error('Selected destination folder is not synced with the backend project.');
      }
      numericFolderId = Number(params.folderId);
    }

    const updated = await apiRequest<BackendFileDetailResponse>(
      API_ENDPOINTS.projects.moveFile(projectId, fileId),
      {
        method: 'PATCH',
        body: JSON.stringify({
          folder_id: numericFolderId,
        }),
      }
    );
    return mapBackendFileToWorkspaceFile(updated);
  },

  async deleteRemoteFile(projectId: string, fileId: string): Promise<void> {
    await apiRequest<void>(API_ENDPOINTS.projects.fileById(projectId, fileId), {
      method: 'DELETE',
    });
  },

  async exportRemoteProjectZip(
    projectId: string,
    projectName?: string
  ): Promise<BlobDownloadResponse> {
    if (!/^\d+$/.test(projectId)) {
      throw new Error('Only backend-persisted projects support server ZIP export.');
    }
    const baseName = sanitizeArchiveName(
      projectName || `project-${projectId}`,
      `project-${projectId}`
    );
    return apiRequestBlob(API_ENDPOINTS.projects.exportZip(projectId), {
      method: 'GET',
      fallbackFilename: `${baseName}.zip`,
    });
  },

  async exportRemoteFolderZip(
    projectId: string,
    folderId: string,
    folderName?: string
  ): Promise<BlobDownloadResponse> {
    if (!/^\d+$/.test(projectId) || !/^\d+$/.test(folderId)) {
      throw new Error('Only backend-persisted folders support server ZIP export.');
    }
    const baseName = sanitizeArchiveName(
      folderName || `folder-${folderId}`,
      `folder-${folderId}`
    );
    return apiRequestBlob(API_ENDPOINTS.projects.exportFolderZip(projectId, folderId), {
      method: 'GET',
      fallbackFilename: `${baseName}.zip`,
    });
  },

  exportLocalProjectZip(
    projectId: string,
    projectName?: string,
    fallbackLanguageId?: LanguageId
  ): BlobDownloadResponse & { fileCount: number; folderCount: number } {
    let files: WorkspaceFile[] = [];
    try {
      const rawFiles =
        typeof window !== 'undefined'
          ? window.localStorage.getItem(`codespacce-project-files-${projectId}`)
          : null;
      if (rawFiles) {
        const parsed = JSON.parse(rawFiles) as WorkspaceFile[];
        if (Array.isArray(parsed)) {
          files = parsed;
        }
      }
    } catch {
      files = [];
    }

    if (files.length === 0 && fallbackLanguageId) {
      const lang = getLanguageById(fallbackLanguageId);
      const now = Date.now();
      files = [
        {
          id: `file-${fallbackLanguageId}-${now}`,
          name: lang.defaultFileName,
          languageId: fallbackLanguageId,
          content: lang.starterCode,
          savedContent: lang.starterCode,
          compilerVersion: lang.defaultCompiler,
          createdAt: now,
          updatedAt: now,
        },
      ];
    }

    const folders = this.loadLocalFolders(projectId);
    const archive = createStoredZipBlob({
      rootName: projectName || projectId,
      files,
      folders,
    });
    return {
      blob: archive.blob,
      filename: archive.filename,
      contentType: 'application/zip',
      fileCount: archive.fileCount,
      folderCount: archive.folderCount,
    };
  },
};
