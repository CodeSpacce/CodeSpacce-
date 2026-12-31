import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiClientError, isAbortApiError, isApiConfigured } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useNetworkStatus } from './useNetworkStatus';
import { dashboardService } from '../services/dashboardService';
import {
  mapBackendFileToWorkspaceFile,
  parseFileConflictError,
  workspaceService,
} from '../services/workspaceService';
import type {
  BackendFolder,
  CloudSyncInfo,
  FileVersionConflictInfo,
  LanguageId,
  SaveStatus,
  WorkspaceFile,
} from '../types/workspace';
import { deriveCloudSyncInfo } from '../utils/cloudSync';
import { getLanguageById, inferLanguageFromFileName } from '../utils/languages';
import { disposeMonacoModel } from '../utils/monacoModelDisposal';
import {
  type EffectiveProjectPermissions,
  getPermissionBlockedMessage,
} from '../utils/projectPermissions';
import { createInitialWorkspaceFiles, createUniqueFileName } from '../utils/workspace';
import { triggerBrowserDownload } from '../utils/zipArchive';
import type {
  UploadBatchProgress,
  UploadFailedItem,
  UploadFilesBatchResult,
} from '../utils/fileUpload';

let localFileIdSequence = 0;

function createLocalFileId(languageId: LanguageId, timestamp: number): string {
  localFileIdSequence += 1;
  return `file-${languageId}-${timestamp}-${localFileIdSequence}`;
}

function toNumericFolderId(folderId: string | number | null | undefined): number | null {
  if (typeof folderId === 'number' && Number.isFinite(folderId)) return folderId;
  if (typeof folderId === 'string' && /^\d+$/.test(folderId)) return Number(folderId);
  return null;
}

function collectDescendantFolderIds(
  folders: ReadonlyArray<BackendFolder>,
  rootFolderId: number
): Set<number> {
  const result = new Set<number>([rootFolderId]);
  const queue: number[] = [rootFolderId];
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    for (const folder of folders) {
      if (folder.parent_folder_id === currentId && !result.has(folder.id)) {
        result.add(folder.id);
        queue.push(folder.id);
      }
    }
  }
  return result;
}

function buildFolderPathMap(folders: ReadonlyArray<BackendFolder>): Map<number, string> {
  const byId = new Map<number, BackendFolder>(folders.map((f) => [f.id, f]));
  const cache = new Map<number, string>();

  const resolve = (folderId: number, visiting: Set<number>): string | null => {
    const cached = cache.get(folderId);
    if (cached !== undefined) return cached;
    if (visiting.has(folderId)) return null;
    const folder = byId.get(folderId);
    if (!folder) return null;

    visiting.add(folderId);
    let path = folder.name;
    if (folder.parent_folder_id !== null) {
      const parentPath = resolve(folder.parent_folder_id, visiting);
      if (parentPath) {
        path = `${parentPath}/${folder.name}`;
      }
    }
    visiting.delete(folderId);
    cache.set(folderId, path);
    return path;
  };

  for (const folder of folders) {
    resolve(folder.id, new Set<number>());
  }
  return cache;
}

export interface PendingDiscardAction {
  type: 'close-tab' | 'delete-file';
  file: WorkspaceFile;
}

interface UseWorkspaceFilesOptions {
  projectId?: string;
  projectName?: string;
  initialLanguageId?: LanguageId;
  permissions?: EffectiveProjectPermissions;
  onLog?: (level: 'info' | 'warn' | 'error', source: string, message: string) => void;
  onNotify?: (variant: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

function formatWorkspaceApiError(error: unknown, fallback: string): string {
  if (error instanceof ApiClientError) {
    if (error.code === 'UNAUTHORIZED') {
      return 'Your session has expired. Please sign in again.';
    }
    if (error.code === 'FORBIDDEN') {
      return error.message || 'You do not have permission to modify this project.';
    }
    if (error.code === 'NOT_FOUND') {
      return error.message || 'The requested project or file no longer exists.';
    }
    if (error.code === 'CONFLICT') {
      const serverVer = error.conflict?.current_version;
      if (typeof serverVer === 'number') {
        return `File conflict (server version ${serverVer}). Your unsaved edits were preserved.`;
      }
      return error.message || 'Conflict detected while saving.';
    }
    if (error.code === 'PAYLOAD_TOO_LARGE') {
      return error.message || 'File size or project file quota exceeded.';
    }
    if (error.code === 'VALIDATION_ERROR' || error.code === 'BAD_REQUEST') {
      return error.message || 'Invalid file or folder input.';
    }
    if (error.code === 'RATE_LIMITED') {
      return error.retryAfterSeconds
        ? `Too many requests. Please retry in ${error.retryAfterSeconds}s.`
        : 'Too many requests. Please wait a moment and try again.';
    }
    return error.message || fallback;
  }
  return error instanceof Error ? error.message : fallback;
}

function createProjectStarterFile(languageId: LanguageId): WorkspaceFile[] {
  const lang = getLanguageById(languageId);
  const now = Date.now();
  return [
    {
      id: createLocalFileId(languageId, now),
      name: lang.defaultFileName,
      languageId,
      content: lang.starterCode,
      savedContent: lang.starterCode,
      compilerVersion: lang.defaultCompiler,
      createdAt: now,
      updatedAt: now,
      contentLoaded: true,
    },
  ];
}

function loadScopedProject(projectId: string): {
  files: WorkspaceFile[] | null;
  activeFileId: string | null;
  openTabIds: string[] | null;
} {
  if (typeof window === 'undefined') return { files: null, activeFileId: null, openTabIds: null };
  try {
    const rawFiles = window.localStorage.getItem(`codespacce-project-files-${projectId}`);
    if (!rawFiles) return { files: null, activeFileId: null, openTabIds: null };
    const parsedFiles = JSON.parse(rawFiles) as WorkspaceFile[];
    if (!Array.isArray(parsedFiles) || parsedFiles.length === 0) {
      return { files: null, activeFileId: null, openTabIds: null };
    }
    const activeId = window.localStorage.getItem(`codespacce-project-active-${projectId}`);
    const rawTabs = window.localStorage.getItem(`codespacce-project-tabs-${projectId}`);
    const openTabIds = rawTabs ? (JSON.parse(rawTabs) as string[]) : null;
    return { files: parsedFiles, activeFileId: activeId, openTabIds };
  } catch {
    return { files: null, activeFileId: null, openTabIds: null };
  }
}

function saveScopedProject(
  projectId: string,
  files: WorkspaceFile[],
  activeFileId: string | null,
  openTabIds: string[]
): { ok: boolean; error?: string } {
  if (typeof window === 'undefined') return { ok: true };
  try {
    window.localStorage.setItem(`codespacce-project-files-${projectId}`, JSON.stringify(files));
    if (activeFileId) {
      window.localStorage.setItem(`codespacce-project-active-${projectId}`, activeFileId);
    } else {
      window.localStorage.removeItem(`codespacce-project-active-${projectId}`);
    }
    window.localStorage.setItem(`codespacce-project-tabs-${projectId}`, JSON.stringify(openTabIds));
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Unable to persist project files locally.',
    };
  }
}

function loadUserProjectTabState(
  userId: string | number,
  projectId: string
): { activeFileId: string | null; openTabIds: string[] | null } {
  if (typeof window === 'undefined') return { activeFileId: null, openTabIds: null };
  try {
    const ns = `user-${String(userId).trim()}:${projectId}`;
    const activeFileId = window.localStorage.getItem(`codespacce-project-active-v2:${ns}`);
    const rawTabs = window.localStorage.getItem(`codespacce-project-tabs-v2:${ns}`);
    const parsedTabs = rawTabs ? (JSON.parse(rawTabs) as unknown) : null;
    const openTabIds = Array.isArray(parsedTabs)
      ? parsedTabs.filter((id): id is string => typeof id === 'string')
      : null;
    return { activeFileId, openTabIds };
  } catch {
    return { activeFileId: null, openTabIds: null };
  }
}

function saveUserProjectTabState(
  userId: string | number,
  projectId: string,
  activeFileId: string | null,
  openTabIds: string[]
): void {
  if (typeof window === 'undefined') return;
  try {
    const ns = `user-${String(userId).trim()}:${projectId}`;
    if (activeFileId) {
      window.localStorage.setItem(`codespacce-project-active-v2:${ns}`, activeFileId);
    } else {
      window.localStorage.removeItem(`codespacce-project-active-v2:${ns}`);
    }
    window.localStorage.setItem(`codespacce-project-tabs-v2:${ns}`, JSON.stringify(openTabIds));
  } catch {
    // Ignore storage errors
  }
}

export function useWorkspaceFiles({
  projectId,
  projectName,
  initialLanguageId,
  permissions,
  onLog,
  onNotify,
}: UseWorkspaceFilesOptions = {}) {
  const { user, accessToken, isAuthInitializing } = useAuth();
  const { isOnline } = useNetworkStatus();
  const isBackendProjectMode = Boolean(
    isApiConfigured() && projectId && /^\d+$/.test(projectId)
  );

  const initialSnapshot = useMemo(() => {
    if (isBackendProjectMode) {
      return { files: [] as WorkspaceFile[], openTabIds: [] as string[], activeFileId: null };
    }
    const local = projectId
      ? loadScopedProject(projectId)
      : workspaceService.loadLocalProject();
    const files =
      local.files ??
      (projectId && initialLanguageId
        ? createProjectStarterFile(initialLanguageId)
        : createInitialWorkspaceFiles());
    const validIds = new Set(files.map((f) => f.id));
    const openTabIds =
      local.openTabIds && local.openTabIds.filter((id) => validIds.has(id)).length > 0
        ? local.openTabIds.filter((id) => validIds.has(id))
        : files.map((f) => f.id);
    const activeFileId =
      local.activeFileId && validIds.has(local.activeFileId)
        ? local.activeFileId
        : openTabIds[0] ?? files[0]?.id ?? null;

    return { files, openTabIds, activeFileId };
  }, [isBackendProjectMode, projectId, initialLanguageId]);

  const [files, setFiles] = useState<WorkspaceFile[]>(initialSnapshot.files);
  const [folders, setFolders] = useState<BackendFolder[]>([]);
  const [openTabIds, setOpenTabIds] = useState<string[]>(initialSnapshot.openTabIds);
  const [activeFileId, setActiveFileId] = useState<string | null>(initialSnapshot.activeFileId);
  const [recentlyClosedIds, setRecentlyClosedIds] = useState<string[]>([]);
  const [selectedLanguageId, setSelectedLanguageId] = useState<LanguageId>(() => {
    const active = initialSnapshot.files.find((f) => f.id === initialSnapshot.activeFileId);
    return active?.languageId ?? initialLanguageId ?? 'cpp';
  });
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [isWorkspaceLoading, setIsWorkspaceLoading] = useState<boolean>(isBackendProjectMode);
  const [workspaceLoadError, setWorkspaceLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [pendingDiscard, setPendingDiscard] = useState<PendingDiscardAction | null>(null);
  const [fileConflictsById, setFileConflictsById] = useState<
    Record<string, FileVersionConflictInfo>
  >({});
  const [reloadingConflictFileId, setReloadingConflictFileId] = useState<string | null>(null);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [isUploadingFiles, setIsUploadingFiles] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastCloudSyncedAt, setLastCloudSyncedAt] = useState<number | null>(null);
  const [lastLocalSavedAt, setLastLocalSavedAt] = useState<number | null>(null);

  const inFlightSavesRef = useRef<Set<string>>(new Set());
  const recentSavesRef = useRef<Map<string, { content: string; at: number }>>(new Map());
  const inFlightContentFetchesRef = useRef<Set<string>>(new Set());
  const contentFetchControllersRef = useRef<Map<string, AbortController>>(new Map());
  const inFlightFolderOpsRef = useRef<Set<string>>(new Set());
  const hydrationSeqRef = useRef(0);
  const contentSeqRef = useRef(0);
  const foldersRef = useRef<BackendFolder[]>(folders);
  foldersRef.current = folders;
  const filesRef = useRef<WorkspaceFile[]>(files);
  filesRef.current = files;
  const openTabIdsRef = useRef<string[]>(openTabIds);
  openTabIdsRef.current = openTabIds;
  const activeFileIdRef = useRef<string | null>(activeFileId);
  activeFileIdRef.current = activeFileId;
  const mountedRef = useRef(true);
  const localPersistTimerRef = useRef<number | null>(null);
  const hasMountedLocalPersistRef = useRef(false);
  const pendingLocalPersistSnapshotRef = useRef<{
    projectId: string | undefined;
    userId: string | number | undefined;
    files: WorkspaceFile[];
    activeFileId: string | null;
    openTabIds: string[];
  } | null>(null);

  const clearPendingLocalPersist = useCallback(() => {
    if (localPersistTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(localPersistTimerRef.current);
      localPersistTimerRef.current = null;
    }
    pendingLocalPersistSnapshotRef.current = null;
  }, []);

  const flushPendingLocalPersist = useCallback(() => {
    if (localPersistTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(localPersistTimerRef.current);
      localPersistTimerRef.current = null;
    }
    const pending = pendingLocalPersistSnapshotRef.current;
    if (!pending) return;
    pendingLocalPersistSnapshotRef.current = null;

    if (pending.projectId) {
      saveScopedProject(
        pending.projectId,
        pending.files,
        pending.activeFileId,
        pending.openTabIds
      );
      dashboardService.syncProjectStats(pending.projectId, pending.files.length, pending.userId);
    } else {
      workspaceService.saveLocalProject(pending.files, pending.activeFileId, pending.openTabIds);
    }
  }, []);

  const activeScopeKey = `${isBackendProjectMode ? 'backend' : 'local'}:${projectId ?? 'scratchpad'}`;
  const trackedScopeKeyRef = useRef<string>(activeScopeKey);
  const trackedModelFileIdsRef = useRef<Set<string>>(new Set());

  if (trackedScopeKeyRef.current === activeScopeKey) {
    for (const file of files) {
      trackedModelFileIdsRef.current.add(file.id);
    }
  }

  useEffect(() => {
    trackedScopeKeyRef.current = activeScopeKey;
    for (const file of files) {
      trackedModelFileIdsRef.current.add(file.id);
    }
  }, [activeScopeKey, files]);

  useEffect(() => {
    const scopeIds = trackedModelFileIdsRef.current;
    return () => {
      for (const fileId of scopeIds) {
        disposeMonacoModel(fileId);
        disposeMonacoModel(`split-${fileId}`);
      }
      scopeIds.clear();
    };
  }, [activeScopeKey]);

  const denyIfUnauthorized = useCallback(
    (
      requiredPermission: keyof Pick<
        EffectiveProjectPermissions,
        | 'canViewFiles'
        | 'canEditFiles'
        | 'canCreateFiles'
        | 'canCreateFolders'
        | 'canRenameFiles'
        | 'canMoveFiles'
        | 'canDeleteFiles'
        | 'canUploadFiles'
        | 'canChangeCompilerVersion'
        | 'canExportFiles'
      >,
      actionDescription: string
    ): boolean => {
      if (!permissions) return false;
      if (permissions[requiredPermission] === true) return false;
      const msg = getPermissionBlockedMessage(permissions, actionDescription);
      onLog?.('warn', 'permissions', msg);
      onNotify?.('warning', msg);
      return true;
    },
    [permissions, onLog, onNotify]
  );

  useEffect(() => {
    mountedRef.current = true;
    const controllers = contentFetchControllersRef.current;
    return () => {
      mountedRef.current = false;
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
    };
  }, []);

  const openTabs = useMemo(
    () =>
      openTabIds
        .map((id) => files.find((f) => f.id === id))
        .filter((f): f is WorkspaceFile => Boolean(f)),
    [files, openTabIds]
  );

  const activeFile = useMemo(
    () => files.find((f) => f.id === activeFileId) ?? null,
    [files, activeFileId]
  );

  const hasUnsavedFiles = useMemo(
    () => files.some((f) => f.content !== f.savedContent),
    [files]
  );

  const hydrateRemoteFileContent = useCallback(
    async (fileId: string) => {
      if (!isBackendProjectMode || !projectId || !accessToken) return;
      if (inFlightContentFetchesRef.current.has(fileId)) return;

      inFlightContentFetchesRef.current.add(fileId);
      const controller = new AbortController();
      contentFetchControllersRef.current.set(fileId, controller);
      const seq = ++contentSeqRef.current;
      const expectedHydration = hydrationSeqRef.current;

      try {
        const full = await workspaceService.getFile(
          projectId,
          fileId,
          accessToken,
          controller.signal
        );
        if (controller.signal.aborted || !mountedRef.current || hydrationSeqRef.current !== expectedHydration) {
          return;
        }
        const mapped = mapBackendFileToWorkspaceFile(full);
        setFiles((prev) =>
          prev.map((f) => {
            if (f.id !== fileId) return f;
            const hasLocalEdits = f.contentLoaded && f.content !== f.savedContent;
            return {
              ...mapped,
              content: hasLocalEdits ? f.content : mapped.content,
              contentLoaded: true,
            };
          })
        );
        if (seq === contentSeqRef.current) {
          setSelectedLanguageId(mapped.languageId);
        }
      } catch (error) {
        if (
          controller.signal.aborted ||
          isAbortApiError(error) ||
          !mountedRef.current ||
          hydrationSeqRef.current !== expectedHydration
        ) {
          return;
        }
        const message = formatWorkspaceApiError(error, 'Failed to load file contents.');
        onLog?.('error', 'file', message);
        onNotify?.('error', message);
      } finally {
        inFlightContentFetchesRef.current.delete(fileId);
        if (contentFetchControllersRef.current.get(fileId) === controller) {
          contentFetchControllersRef.current.delete(fileId);
        }
      }
    },
    [isBackendProjectMode, projectId, accessToken, onLog, onNotify]
  );

  // Hydrate backend project folders and files
  useEffect(() => {
    if (!isBackendProjectMode || !projectId) {
      setIsWorkspaceLoading(false);
      setWorkspaceLoadError(null);
      return;
    }
    if (isAuthInitializing) {
      setIsWorkspaceLoading(true);
      return;
    }
    if (!accessToken || user?.id == null) {
      setFiles([]);
      setFolders([]);
      setOpenTabIds([]);
      setActiveFileId(null);
      setIsWorkspaceLoading(false);
      setWorkspaceLoadError('Sign in to access project files.');
      return;
    }

    const currentUserId = user.id;
    let active = true;
    const controller = new AbortController();
    const seq = ++hydrationSeqRef.current;
    setIsWorkspaceLoading(true);
    setWorkspaceLoadError(null);

    Promise.all([
      workspaceService.listFolders(projectId, accessToken, controller.signal),
      workspaceService.listFiles(projectId, accessToken, controller.signal),
    ])
      .then(async ([remoteFolders, remoteFiles]) => {
        if (!active || controller.signal.aborted || hydrationSeqRef.current !== seq) return;

        const mappedFiles: WorkspaceFile[] = remoteFiles
          .map((summary) => mapBackendFileToWorkspaceFile({ ...summary, content: null }))
          .map((item) => ({ ...item, contentLoaded: false }));

        const validIds = new Set(mappedFiles.map((f) => f.id));
        const savedTabs = loadUserProjectTabState(currentUserId, projectId);
        const restoredOpenTabs =
          savedTabs.openTabIds && savedTabs.openTabIds.filter((id) => validIds.has(id)).length > 0
            ? savedTabs.openTabIds.filter((id) => validIds.has(id))
            : mappedFiles.length > 0
              ? [mappedFiles[0].id]
              : [];
        const nextActiveId =
          savedTabs.activeFileId && validIds.has(savedTabs.activeFileId)
            ? savedTabs.activeFileId
            : restoredOpenTabs[0] ?? null;

        setFolders(remoteFolders);
        setFiles(mappedFiles);
        setOpenTabIds(restoredOpenTabs);
        setActiveFileId(nextActiveId);
        dashboardService.syncProjectStats(projectId, mappedFiles.length, currentUserId);

        if (nextActiveId) {
          const fullActive = await workspaceService.getFile(
            projectId,
            nextActiveId,
            accessToken,
            controller.signal
          );
          if (!active || controller.signal.aborted || hydrationSeqRef.current !== seq) return;
          const hydratedActive = {
            ...mapBackendFileToWorkspaceFile(fullActive),
            contentLoaded: true,
          };
          setFiles((prev) =>
            prev.map((f) => (f.id === hydratedActive.id ? hydratedActive : f))
          );
          setSelectedLanguageId(hydratedActive.languageId);
        }
      })
      .catch((error) => {
        if (!active || controller.signal.aborted || isAbortApiError(error) || hydrationSeqRef.current !== seq) {
          return;
        }
        setFolders([]);
        setFiles([]);
        setOpenTabIds([]);
        setActiveFileId(null);
        const message = formatWorkspaceApiError(error, 'Failed to load workspace files.');
        setWorkspaceLoadError(message);
        onLog?.('error', 'workspace', message);
        onNotify?.('error', message);
      })
      .finally(() => {
        if (active && hydrationSeqRef.current === seq) {
          setIsWorkspaceLoading(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
      for (const contentController of contentFetchControllersRef.current.values()) {
        contentController.abort();
      }
      contentFetchControllersRef.current.clear();
    };
  }, [
    isBackendProjectMode,
    projectId,
    isAuthInitializing,
    accessToken,
    user?.id,
    retryNonce,
    onLog,
    onNotify,
  ]);

  // Persist local snapshot cleanly (tab-only in backend mode; debounced full local in scratchpad/demo mode)
  useEffect(() => {
    if (isBackendProjectMode) {
      clearPendingLocalPersist();
      if (projectId && user?.id != null && !isWorkspaceLoading) {
        saveUserProjectTabState(user.id, projectId, activeFileId, openTabIds);
        dashboardService.syncProjectStats(projectId, files.length, user.id);
      }
      return;
    }

    pendingLocalPersistSnapshotRef.current = {
      projectId,
      userId: user?.id,
      files,
      activeFileId,
      openTabIds,
    };

    if (!hasMountedLocalPersistRef.current) {
      hasMountedLocalPersistRef.current = true;
      flushPendingLocalPersist();
      return;
    }

    if (typeof window === 'undefined') {
      flushPendingLocalPersist();
      return;
    }

    if (localPersistTimerRef.current !== null) {
      window.clearTimeout(localPersistTimerRef.current);
    }
    localPersistTimerRef.current = window.setTimeout(() => {
      flushPendingLocalPersist();
    }, 350);
  }, [
    isBackendProjectMode,
    isWorkspaceLoading,
    projectId,
    user?.id,
    files,
    activeFileId,
    openTabIds,
    clearPendingLocalPersist,
    flushPendingLocalPersist,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handlePageHide = () => {
      flushPendingLocalPersist();
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      flushPendingLocalPersist();
    };
  }, [flushPendingLocalPersist]);

  // Track saveStatus for active file
  useEffect(() => {
    if (!activeFile) {
      setSaveStatus('saved');
      return;
    }
    setSaveStatus(activeFile.content === activeFile.savedContent ? 'saved' : 'unsaved');
  }, [activeFile]);

  // Warn before browser refresh/close if there are unsaved changes
  useEffect(() => {
    if (!hasUnsavedFiles) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedFiles]);

  const openFile = useCallback(
    (fileId: string) => {
      const target = files.find((f) => f.id === fileId);
      if (!target) return;
      setOpenTabIds((prev) => (prev.includes(fileId) ? prev : [...prev, fileId]));
      setRecentlyClosedIds((prev) => prev.filter((id) => id !== fileId));
      setActiveFileId(target.id);
      setSelectedLanguageId(target.languageId);

      if (isBackendProjectMode && target.contentLoaded === false) {
        void hydrateRemoteFileContent(target.id);
      }
    },
    [files, isBackendProjectMode, hydrateRemoteFileContent]
  );

  const selectLanguage = useCallback(
    (languageId: LanguageId) => {
      setSelectedLanguageId(languageId);
      const existing = files.find((f) => f.languageId === languageId);
      if (existing) {
        openFile(existing.id);
        return;
      }

      if (isBackendProjectMode) {
        const lang = getLanguageById(languageId);
        onLog?.('info', 'explorer', `Selected ${lang.name}. Click New File to create one.`);
        return;
      }

      const lang = getLanguageById(languageId);
      const uniqueName = createUniqueFileName(lang.defaultFileName, languageId, files, null);
      const now = Date.now();
      const newFile: WorkspaceFile = {
        id: createLocalFileId(languageId, now),
        name: uniqueName,
        languageId,
        content: lang.starterCode,
        savedContent: lang.starterCode,
        compilerVersion: lang.defaultCompiler,
        createdAt: now,
        updatedAt: now,
        contentLoaded: true,
      };

      setFiles((prev) => [...prev, newFile]);
      setOpenTabIds((prev) => [...prev, newFile.id]);
      setActiveFileId(newFile.id);
      onLog?.('info', 'explorer', `Opened ${uniqueName} (${lang.name} mode).`);
    },
    [files, isBackendProjectMode, openFile, onLog]
  );

  const createFileInternal = useCallback(
    async (
      desiredName: string,
      languageId: LanguageId,
      folderId: number | null = null,
      initialContent?: string
    ): Promise<{ file: WorkspaceFile | null; error: string | null }> => {
      if (denyIfUnauthorized('canCreateFiles', 'create files')) {
        return { file: null, error: 'You do not have permission to create files.' };
      }
      const lang = getLanguageById(languageId);
      const uniqueName = createUniqueFileName(desiredName, languageId, filesRef.current, folderId);
      const resolvedContent = initialContent !== undefined ? initialContent : lang.starterCode;

      if (isBackendProjectMode && projectId) {
        try {
          const created = await workspaceService.createFile(
            projectId,
            {
              name: uniqueName,
              language: languageId,
              content: resolvedContent,
              folder_id: folderId,
            },
            accessToken
          );
          const mapped: WorkspaceFile = {
            ...mapBackendFileToWorkspaceFile(created, resolvedContent),
            contentLoaded: true,
          };
          if (!mountedRef.current) return { file: mapped, error: null };
          filesRef.current = [...filesRef.current, mapped];
          setFiles((prev) => [...prev, mapped]);
          setOpenTabIds((prev) => [...prev, mapped.id]);
          setActiveFileId(mapped.id);
          setSelectedLanguageId(mapped.languageId);
          dashboardService.appendActivity({
            type: 'file_saved',
            projectId,
            projectName: projectName ?? mapped.name,
            languageId: mapped.languageId,
            summary: `Created ${mapped.name}`,
            isDemo: false,
            userId: user?.id,
          });
          onLog?.('info', 'file', `Created ${mapped.name}.`);
          onNotify?.('success', `Created ${mapped.name}`);
          return { file: mapped, error: null };
        } catch (error) {
          const message = formatWorkspaceApiError(error, `Failed to create ${uniqueName}.`);
          if (!mountedRef.current) return { file: null, error: message };
          onLog?.('error', 'file', message);
          onNotify?.('error', message);
          return { file: null, error: message };
        }
      }

      const now = Date.now();
      const newFile: WorkspaceFile = {
        id: createLocalFileId(languageId, now),
        name: uniqueName,
        folderId,
        languageId,
        content: resolvedContent,
        savedContent: resolvedContent,
        compilerVersion: lang.defaultCompiler,
        createdAt: now,
        updatedAt: now,
        contentLoaded: true,
      };

      filesRef.current = [...filesRef.current, newFile];
      setFiles((prev) => [...prev, newFile]);
      setOpenTabIds((prev) => [...prev, newFile.id]);
      setActiveFileId(newFile.id);
      setSelectedLanguageId(languageId);
      onLog?.('info', 'file', `Created ${uniqueName}.`);
      onNotify?.('success', `Created ${uniqueName}`);
      return { file: newFile, error: null };
    },
    [
      isBackendProjectMode,
      projectId,
      accessToken,
      projectName,
      user?.id,
      denyIfUnauthorized,
      onLog,
      onNotify,
    ]
  );

  const createFile = useCallback(
    async (
      desiredName: string,
      languageId: LanguageId,
      folderId: number | null = null,
      initialContent?: string
    ) => {
      const outcome = await createFileInternal(desiredName, languageId, folderId, initialContent);
      return outcome.file;
    },
    [createFileInternal]
  );

  const renameFile = useCallback(
    async (fileId: string, desiredName: string) => {
      if (denyIfUnauthorized('canRenameFiles', 'rename files')) return;
      const target = files.find((f) => f.id === fileId);
      if (!target) return;
      const otherFiles = files.filter((f) => f.id !== fileId);
      const inferred = inferLanguageFromFileName(desiredName) ?? target.languageId;
      const uniqueName = createUniqueFileName(desiredName, inferred, otherFiles, target.folderId ?? null);
      const lang = getLanguageById(inferred);

      if (isBackendProjectMode && projectId) {
        try {
          const updated = await workspaceService.updateFile(
            projectId,
            fileId,
            {
              name: uniqueName,
              language: inferred,
              expected_version: target.version ?? 1,
            },
            accessToken
          );
          if (!mountedRef.current) return;
          const mapped = mapBackendFileToWorkspaceFile(updated);
          setFiles((prev) =>
            prev.map((f) =>
              f.id === fileId
                ? {
                    ...f,
                    name: mapped.name,
                    filePath: mapped.filePath,
                    languageId: mapped.languageId,
                    compilerVersion:
                      mapped.languageId === f.languageId
                        ? f.compilerVersion
                        : lang.defaultCompiler,
                    version: mapped.version,
                    updatedAt: mapped.updatedAt,
                  }
                : f
            )
          );
          if (activeFileId === fileId) {
            setSelectedLanguageId(mapped.languageId);
          }
          onLog?.('info', 'file', `Renamed ${target.name} to ${mapped.name}.`);
          onNotify?.('success', `Renamed to ${mapped.name}`);
        } catch (error) {
          if (!mountedRef.current) return;
          const message = formatWorkspaceApiError(error, `Failed to rename ${target.name}.`);
          onLog?.('error', 'file', message);
          onNotify?.('error', message);
        }
        return;
      }

      setFiles((prev) =>
        prev.map((f) =>
          f.id === fileId
            ? {
                ...f,
                name: uniqueName,
                languageId: inferred,
                compilerVersion:
                  inferred === f.languageId ? f.compilerVersion : lang.defaultCompiler,
                updatedAt: Date.now(),
              }
            : f
        )
      );

      if (activeFileId === fileId) {
        setSelectedLanguageId(inferred);
      }

      onLog?.('info', 'file', `Renamed ${target.name} to ${uniqueName}.`);
      onNotify?.('success', `Renamed to ${uniqueName}`);
    },
    [
      files,
      activeFileId,
      isBackendProjectMode,
      projectId,
      accessToken,
      denyIfUnauthorized,
      onLog,
      onNotify,
    ]
  );

  const updateFileContent = useCallback(
    (content: string) => {
      if (!activeFileId) return;
      if (permissions && permissions.canEditFiles !== true) return;
      setFiles((prev) =>
        prev.map((f) =>
          f.id === activeFileId ? { ...f, content, updatedAt: Date.now() } : f
        )
      );
    },
    [activeFileId, permissions]
  );

  const updateFileCompiler = useCallback(
    (compilerVersion: string) => {
      if (!activeFileId) return;
      if (denyIfUnauthorized('canChangeCompilerVersion', 'change compiler version')) return;
      setFiles((prev) =>
        prev.map((f) => (f.id === activeFileId ? { ...f, compilerVersion } : f))
      );
    },
    [activeFileId, denyIfUnauthorized]
  );

  const saveFile = useCallback(
    async (fileToSave?: WorkspaceFile): Promise<boolean> => {
      if (denyIfUnauthorized('canEditFiles', 'save files')) return false;
      const target = fileToSave ?? activeFile;
      if (!target) return false;

      if (isBackendProjectMode && target.contentLoaded === false) {
        onNotify?.('warning', `Wait for ${target.name} to finish loading before saving.`);
        return false;
      }

      if (inFlightSavesRef.current.has(target.id)) {
        return false;
      }
      const recentSave = recentSavesRef.current.get(target.id);
      if (
        recentSave &&
        recentSave.content === target.content &&
        Date.now() - recentSave.at < 1500
      ) {
        return true;
      }
      inFlightSavesRef.current.add(target.id);
      setSaveStatus('saving');

      try {
        if (isBackendProjectMode && projectId) {
          const updated = await workspaceService.updateFile(
            projectId,
            target.id,
            {
              content: target.content,
              expected_version: target.version ?? 1,
            },
            accessToken
          );
          const nextVersion = updated.version;
          const nextUpdatedAt = Date.parse(updated.updated_at) || Date.now();
          if (!mountedRef.current) return true;
          setFiles((prev) =>
            prev.map((f) =>
              f.id === target.id
                ? {
                    ...f,
                    savedContent: target.content,
                    version: nextVersion,
                    updatedAt: nextUpdatedAt,
                  }
                : f
            )
          );
          recentSavesRef.current.set(target.id, {
            content: target.content,
            at: Date.now(),
          });
          setSaveStatus('saved');
          setSyncError(null);
          setLastCloudSyncedAt(Date.now());
          setFileConflictsById((prev) => {
            if (!(target.id in prev)) return prev;
            const next = { ...prev };
            delete next[target.id];
            return next;
          });
          dashboardService.appendActivity({
            type: 'file_saved',
            projectId,
            projectName: projectName ?? target.name,
            languageId: target.languageId,
            summary: `Saved ${target.name}`,
            isDemo: false,
            userId: user?.id,
          });
          onLog?.('info', 'file', `Saved ${target.name} (v${nextVersion}).`);
          onNotify?.('success', `Saved ${target.name}`);
          return true;
        }

        clearPendingLocalPersist();
        const savedNow = Date.now();
        const filesToPersist = filesRef.current.map((f) =>
          f.id === target.id
            ? { ...f, ...target, savedContent: target.content, updatedAt: savedNow }
            : f
        );
        const persist = projectId
          ? saveScopedProject(projectId, filesToPersist, activeFileId, openTabIds)
          : workspaceService.saveLocalProject(filesToPersist, activeFileId, openTabIds);

        if (persist.error) {
          throw new Error(persist.error);
        }

        if (!mountedRef.current) return true;
        setFiles((prev) =>
          prev.map((f) =>
            f.id === target.id
              ? { ...f, savedContent: target.content, updatedAt: savedNow }
              : f
          )
        );
        recentSavesRef.current.set(target.id, {
          content: target.content,
          at: Date.now(),
        });
        setSaveStatus('saved');
        setSyncError(null);
        setLastLocalSavedAt(Date.now());
        if (projectId) {
          dashboardService.appendActivity({
            type: 'file_saved',
            projectId,
            projectName: projectName ?? target.name,
            languageId: target.languageId,
            summary: `Saved ${target.name} locally`,
            isDemo: true,
            userId: user?.id,
          });
        }
        onLog?.('info', 'file', `Saved ${target.name} locally.`);
        onNotify?.('success', `Saved ${target.name} locally`);
        return true;
      } catch (error) {
        if (!mountedRef.current) return false;
        setSaveStatus('error');
        const message = formatWorkspaceApiError(error, `Failed to save ${target.name}.`);
        setSyncError(message);
        const conflictInfo = parseFileConflictError(error, target);
        if (conflictInfo) {
          setFileConflictsById((prev) => ({
            ...prev,
            [target.id]: conflictInfo,
          }));
        }
        onLog?.('error', 'save', message);
        onNotify?.('error', message);
        return false;
      } finally {
        inFlightSavesRef.current.delete(target.id);
      }
    },
    [
      activeFile,
      files,
      activeFileId,
      openTabIds,
      isBackendProjectMode,
      projectId,
      projectName,
      accessToken,
      user?.id,
      clearPendingLocalPersist,
      denyIfUnauthorized,
      onLog,
      onNotify,
    ]
  );

  const saveAllFiles = useCallback(async () => {
    if (denyIfUnauthorized('canEditFiles', 'save files')) return;
    if (files.length === 0) return;
    if (isBackendProjectMode) {
      const dirtyFiles = files.filter((f) => f.content !== f.savedContent);
      for (const dirty of dirtyFiles) {
        await saveFile(dirty);
      }
      return;
    }

    setSaveStatus('saving');
    clearPendingLocalPersist();
    const persist = projectId
      ? saveScopedProject(projectId, files, activeFileId, openTabIds)
      : workspaceService.saveLocalProject(files, activeFileId, openTabIds);
    if (persist.error) {
      setSaveStatus('error');
      onLog?.('error', 'save', persist.error);
      onNotify?.('error', persist.error);
      return;
    }

    setFiles((prev) =>
      prev.map((f) => ({ ...f, savedContent: f.content, updatedAt: Date.now() }))
    );
    setSaveStatus('saved');
    onLog?.('info', 'file', `Saved all ${files.length} workspace file(s) locally.`);
    onNotify?.('success', 'All files saved');
  }, [
    files,
    activeFileId,
    openTabIds,
    isBackendProjectMode,
    projectId,
    saveFile,
    clearPendingLocalPersist,
    denyIfUnauthorized,
    onLog,
    onNotify,
  ]);

  const saveAsFile = useCallback(
    async (newName: string) => {
      if (denyIfUnauthorized('canCreateFiles', 'save file copies')) return;
      if (!activeFile) return;
      const inferred = inferLanguageFromFileName(newName) ?? activeFile.languageId;
      const lang = getLanguageById(inferred);
      const uniqueName = createUniqueFileName(newName, inferred, files, activeFile.folderId ?? null);

      if (isBackendProjectMode && projectId) {
        try {
          const created = await workspaceService.createFile(
            projectId,
            {
              name: uniqueName,
              language: inferred,
              content: activeFile.content,
              folder_id: toNumericFolderId(activeFile.folderId),
            },
            accessToken
          );
          const mapped: WorkspaceFile = {
            ...mapBackendFileToWorkspaceFile(created),
            contentLoaded: true,
          };
          setFiles((prev) => [...prev, mapped]);
          setOpenTabIds((prev) => [...prev, mapped.id]);
          setActiveFileId(mapped.id);
          setSelectedLanguageId(mapped.languageId);
          onLog?.('info', 'file', `Saved copy as ${mapped.name}.`);
          onNotify?.('success', `Saved as ${mapped.name}`);
        } catch (error) {
          const message = formatWorkspaceApiError(error, `Failed to save copy as ${uniqueName}.`);
          onLog?.('error', 'file', message);
          onNotify?.('error', message);
        }
        return;
      }

      const now = Date.now();
      const copy: WorkspaceFile = {
        id: createLocalFileId(inferred, now),
        name: uniqueName,
        folderId: activeFile.folderId ?? null,
        languageId: inferred,
        content: activeFile.content,
        savedContent: activeFile.content,
        compilerVersion:
          inferred === activeFile.languageId ? activeFile.compilerVersion : lang.defaultCompiler,
        createdAt: now,
        updatedAt: now,
        contentLoaded: true,
      };

      setFiles((prev) => [...prev, copy]);
      setOpenTabIds((prev) => [...prev, copy.id]);
      setActiveFileId(copy.id);
      setSelectedLanguageId(inferred);
      onLog?.('info', 'file', `Saved copy as ${uniqueName}.`);
      onNotify?.('success', `Saved as ${uniqueName}`);
    },
    [
      activeFile,
      files,
      isBackendProjectMode,
      projectId,
      accessToken,
      denyIfUnauthorized,
      onLog,
      onNotify,
    ]
  );

  const closeTabsAndAdvanceActive = useCallback(
    (removedIds: ReadonlySet<string>, remainingFiles: ReadonlyArray<WorkspaceFile>) => {
      const nextTabs = openTabIdsRef.current.filter((id) => !removedIds.has(id));
      openTabIdsRef.current = nextTabs;
      setOpenTabIds((prev) => prev.filter((id) => !removedIds.has(id)));

      const currentActiveId = activeFileIdRef.current;
      if (currentActiveId && removedIds.has(currentActiveId)) {
        const nextId = nextTabs[nextTabs.length - 1] ?? null;
        activeFileIdRef.current = nextId;
        setActiveFileId(nextId);
        if (nextId) {
          const nextFile = remainingFiles.find((f) => f.id === nextId);
          if (nextFile) {
            setSelectedLanguageId(nextFile.languageId);
            if (isBackendProjectMode && nextFile.contentLoaded === false) {
              void hydrateRemoteFileContent(nextFile.id);
            }
          }
        }
      }
    },
    [isBackendProjectMode, hydrateRemoteFileContent]
  );

  const commitCloseTab = useCallback(
    (fileId: string) => {
      closeTabsAndAdvanceActive(new Set([fileId]), filesRef.current);
      setRecentlyClosedIds((prev) => [fileId, ...prev.filter((id) => id !== fileId)].slice(0, 8));
    },
    [closeTabsAndAdvanceActive]
  );

  const commitDeleteFile = useCallback(
    async (fileId: string) => {
      if (denyIfUnauthorized('canDeleteFiles', 'delete files')) return;
      const target = files.find((f) => f.id === fileId);

      if (isBackendProjectMode && projectId) {
        try {
          await workspaceService.deleteFile(projectId, fileId, accessToken);
          if (!mountedRef.current) return;
        } catch (error) {
          if (!mountedRef.current) return;
          const message = formatWorkspaceApiError(
            error,
            `Failed to delete ${target?.name ?? 'file'}.`
          );
          onLog?.('error', 'file', message);
          onNotify?.('error', message);
          return;
        }
      }

      disposeMonacoModel(fileId);
      disposeMonacoModel(`split-${fileId}`);

      const remainingFiles = filesRef.current.filter((f) => f.id !== fileId);
      filesRef.current = remainingFiles;
      setFiles((prev) => prev.filter((f) => f.id !== fileId));
      setRecentlyClosedIds((prev) => prev.filter((id) => id !== fileId));
      closeTabsAndAdvanceActive(new Set([fileId]), remainingFiles);

      if (target) {
        onLog?.('info', 'file', `Deleted ${target.name} from workspace.`);
        onNotify?.('info', `Deleted ${target.name}`);
      }
    },
    [
      files,
      isBackendProjectMode,
      projectId,
      accessToken,
      closeTabsAndAdvanceActive,
      denyIfUnauthorized,
      onLog,
      onNotify,
    ]
  );

  const requestCloseTab = useCallback(
    (fileId: string) => {
      const target = files.find((f) => f.id === fileId);
      if (!target) return;
      if (target.content !== target.savedContent) {
        setPendingDiscard({ type: 'close-tab', file: target });
        return;
      }
      commitCloseTab(fileId);
    },
    [files, commitCloseTab]
  );

  const requestDeleteFile = useCallback(
    (fileId: string) => {
      if (denyIfUnauthorized('canDeleteFiles', 'delete files')) return;
      const target = files.find((f) => f.id === fileId);
      if (!target) return;
      if (target.content !== target.savedContent) {
        setPendingDiscard({ type: 'delete-file', file: target });
        return;
      }
      void commitDeleteFile(fileId);
    },
    [files, commitDeleteFile, denyIfUnauthorized]
  );

  const resolvePendingDiscard = useCallback(
    async (choice: 'save' | 'discard' | 'cancel') => {
      const pending = pendingDiscard;
      setPendingDiscard(null);
      if (!pending || choice === 'cancel') return;

      if (choice === 'save') {
        const saved = await saveFile(pending.file);
        if (!saved) {
          return;
        }
      } else {
        if (pending.type === 'close-tab') {
          setFiles((prev) =>
            prev.map((f) =>
              f.id === pending.file.id ? { ...f, content: f.savedContent } : f
            )
          );
        }
      }

      if (pending.type === 'close-tab') {
        commitCloseTab(pending.file.id);
      } else {
        await commitDeleteFile(pending.file.id);
      }
    },
    [pendingDiscard, saveFile, commitCloseTab, commitDeleteFile]
  );

  const retryWorkspaceLoad = useCallback(() => {
    setRetryNonce((prev) => prev + 1);
  }, []);

  const createFolder = useCallback(
    async (
      name: string,
      parentFolderId: number | null = null
    ): Promise<BackendFolder | null> => {
      if (denyIfUnauthorized('canCreateFolders', 'create folders')) return null;
      if (!isBackendProjectMode || !projectId) return null;
      const trimmed = name.trim();
      if (!trimmed) return null;

      const opKey = `create-folder:${parentFolderId ?? 'root'}:${trimmed}`;
      if (inFlightFolderOpsRef.current.has(opKey)) return null;

      inFlightFolderOpsRef.current.add(opKey);
      const expectedHydration = hydrationSeqRef.current;

      try {
        const created = await workspaceService.createFolder(
          projectId,
          { name: trimmed, parent_folder_id: parentFolderId },
          accessToken
        );
        if (!mountedRef.current || hydrationSeqRef.current !== expectedHydration) return null;

        setFolders((prev) => [...prev, created]);
        onLog?.('info', 'folder', `Created folder ${created.name}.`);
        onNotify?.('success', `Created folder ${created.name}`);
        return created;
      } catch (error) {
        if (!mountedRef.current || hydrationSeqRef.current !== expectedHydration) return null;
        const message = formatWorkspaceApiError(error, `Failed to create folder ${trimmed}.`);
        onLog?.('error', 'folder', message);
        onNotify?.('error', message);
        return null;
      } finally {
        inFlightFolderOpsRef.current.delete(opKey);
      }
    },
    [isBackendProjectMode, projectId, accessToken, denyIfUnauthorized, onLog, onNotify]
  );

  const renameFolder = useCallback(
    async (folderId: number, desiredName: string): Promise<BackendFolder | null> => {
      if (denyIfUnauthorized('canRenameFiles', 'rename folders')) return null;
      if (!isBackendProjectMode || !projectId) return null;
      const target = foldersRef.current.find((f) => f.id === folderId);
      const trimmed = desiredName.trim();
      if (!target || !trimmed) return null;

      const opKey = `rename-folder:${folderId}`;
      if (inFlightFolderOpsRef.current.has(opKey)) return null;

      inFlightFolderOpsRef.current.add(opKey);
      const expectedHydration = hydrationSeqRef.current;

      try {
        const updated = await workspaceService.renameFolder(
          projectId,
          folderId,
          { name: trimmed },
          accessToken
        );
        if (!mountedRef.current || hydrationSeqRef.current !== expectedHydration) return null;

        const latestFolders = foldersRef.current.map((f) => (f.id === folderId ? updated : f));
        const affectedIds = collectDescendantFolderIds(latestFolders, folderId);
        const pathMap = buildFolderPathMap(latestFolders);

        setFolders((prev) => prev.map((f) => (f.id === folderId ? updated : f)));
        setFiles((prev) =>
          prev.map((f) => {
            const numericFolderId = toNumericFolderId(f.folderId);
            if (numericFolderId == null || !affectedIds.has(numericFolderId)) return f;
            const folderPath = pathMap.get(numericFolderId);
            return folderPath ? { ...f, filePath: `${folderPath}/${f.name}` } : f;
          })
        );
        onLog?.('info', 'folder', `Renamed folder ${target.name} to ${updated.name}.`);
        onNotify?.('success', `Renamed folder to ${updated.name}`);
        return updated;
      } catch (error) {
        if (!mountedRef.current || hydrationSeqRef.current !== expectedHydration) return null;
        const message = formatWorkspaceApiError(error, `Failed to rename folder ${target.name}.`);
        onLog?.('error', 'folder', message);
        onNotify?.('error', message);
        return null;
      } finally {
        inFlightFolderOpsRef.current.delete(opKey);
      }
    },
    [isBackendProjectMode, projectId, accessToken, denyIfUnauthorized, onLog, onNotify]
  );

  const deleteFolder = useCallback(
    async (folderId: number): Promise<boolean> => {
      if (denyIfUnauthorized('canDeleteFiles', 'delete folders')) return false;
      if (!isBackendProjectMode || !projectId) return false;
      const target = foldersRef.current.find((f) => f.id === folderId);
      if (!target) return false;

      const preflightFolderIds = collectDescendantFolderIds(foldersRef.current, folderId);
      const preflightFiles = filesRef.current.filter((f) => {
        const numericFolderId = toNumericFolderId(f.folderId);
        return numericFolderId != null && preflightFolderIds.has(numericFolderId);
      });
      if (preflightFiles.some((f) => f.content !== f.savedContent)) {
        const warning =
          'Save or discard unsaved changes in this folder before deleting it.';
        onLog?.('warn', 'folder', warning);
        onNotify?.('warning', warning);
        return false;
      }

      const opKey = `delete-folder:${folderId}`;
      if (inFlightFolderOpsRef.current.has(opKey)) return false;

      inFlightFolderOpsRef.current.add(opKey);
      const expectedHydration = hydrationSeqRef.current;

      try {
        await workspaceService.deleteFolder(projectId, folderId, accessToken);
        if (!mountedRef.current || hydrationSeqRef.current !== expectedHydration) return false;

        const affectedFolderIds = collectDescendantFolderIds(foldersRef.current, folderId);
        const affectedFiles = filesRef.current.filter((f) => {
          const numericFolderId = toNumericFolderId(f.folderId);
          return numericFolderId != null && affectedFolderIds.has(numericFolderId);
        });
        const affectedFileIds = new Set(affectedFiles.map((f) => f.id));
        for (const deletedFileId of affectedFileIds) {
          disposeMonacoModel(deletedFileId);
          disposeMonacoModel(`split-${deletedFileId}`);
        }

        const remainingFiles = filesRef.current.filter((f) => !affectedFileIds.has(f.id));
        filesRef.current = remainingFiles;
        setFolders((prev) => prev.filter((f) => !affectedFolderIds.has(f.id)));
        setFiles((prev) => prev.filter((f) => !affectedFileIds.has(f.id)));
        setRecentlyClosedIds((prev) => prev.filter((id) => !affectedFileIds.has(id)));
        closeTabsAndAdvanceActive(affectedFileIds, remainingFiles);

        dashboardService.syncProjectStats(projectId, remainingFiles.length, user?.id);
        onLog?.('info', 'folder', `Deleted folder ${target.name}.`);
        onNotify?.('info', `Deleted folder ${target.name}`);
        return true;
      } catch (error) {
        if (!mountedRef.current || hydrationSeqRef.current !== expectedHydration) return false;
        const message = formatWorkspaceApiError(error, `Failed to delete folder ${target.name}.`);
        onLog?.('error', 'folder', message);
        onNotify?.('error', message);
        return false;
      } finally {
        inFlightFolderOpsRef.current.delete(opKey);
      }
    },
    [
      isBackendProjectMode,
      projectId,
      accessToken,
      user?.id,
      closeTabsAndAdvanceActive,
      denyIfUnauthorized,
      onLog,
      onNotify,
    ]
  );

  const moveFile = useCallback(
    async (
      fileId: string,
      targetFolderId: number | null
    ): Promise<WorkspaceFile | null> => {
      if (denyIfUnauthorized('canMoveFiles', 'move files')) return null;
      if (!isBackendProjectMode || !projectId) return null;
      const target = files.find((f) => f.id === fileId);
      if (!target) return null;

      const opKey = `move-file:${fileId}`;
      if (inFlightFolderOpsRef.current.has(opKey)) return null;

      inFlightFolderOpsRef.current.add(opKey);
      const expectedHydration = hydrationSeqRef.current;

      try {
        const updated = await workspaceService.moveFile(
          projectId,
          fileId,
          { folder_id: targetFolderId },
          accessToken
        );
        if (!mountedRef.current || hydrationSeqRef.current !== expectedHydration) return null;

        const nextUpdatedAt = Date.parse(updated.updated_at) || Date.now();
        const movedFile: WorkspaceFile = {
          ...target,
          folderId: updated.folder_id,
          filePath: updated.file_path,
          version: updated.version,
          updatedAt: nextUpdatedAt,
        };
        setFiles((prev) =>
          prev.map((f) =>
            f.id === fileId
              ? {
                  ...f,
                  folderId: updated.folder_id,
                  filePath: updated.file_path,
                  version: updated.version,
                  updatedAt: nextUpdatedAt,
                }
              : f
          )
        );
        onLog?.('info', 'file', `Moved ${target.name} to ${updated.file_path}.`);
        onNotify?.('success', `Moved ${target.name}`);
        return movedFile;
      } catch (error) {
        if (!mountedRef.current || hydrationSeqRef.current !== expectedHydration) return null;
        const message = formatWorkspaceApiError(error, `Failed to move ${target.name}.`);
        onLog?.('error', 'file', message);
        onNotify?.('error', message);
        return null;
      } finally {
        inFlightFolderOpsRef.current.delete(opKey);
      }
    },
    [isBackendProjectMode, projectId, files, accessToken, denyIfUnauthorized, onLog, onNotify]
  );

  const reopenClosedTab = useCallback(() => {
    const validClosed = recentlyClosedIds.find((id) => files.some((f) => f.id === id));
    if (!validClosed) return;
    openFile(validClosed);
  }, [recentlyClosedIds, files, openFile]);

  const openLocalFile = useCallback(
    async (fileName: string, content: string) => {
      if (denyIfUnauthorized('canCreateFiles', 'import local files')) return null;
      const inferred = inferLanguageFromFileName(fileName) ?? selectedLanguageId;
      const lang = getLanguageById(inferred);
      const uniqueName = createUniqueFileName(fileName, inferred, files, null);

      if (isBackendProjectMode && projectId) {
        try {
          const created = await workspaceService.createFile(
            projectId,
            {
              name: uniqueName,
              language: inferred,
              content,
            },
            accessToken
          );
          const mapped: WorkspaceFile = {
            ...mapBackendFileToWorkspaceFile(created),
            contentLoaded: true,
          };
          setFiles((prev) => [...prev, mapped]);
          setOpenTabIds((prev) => [...prev, mapped.id]);
          setActiveFileId(mapped.id);
          setSelectedLanguageId(mapped.languageId);
          onLog?.('info', 'file', `Imported ${mapped.name} into project.`);
          onNotify?.('success', `Imported ${mapped.name}`);
          return mapped;
        } catch (error) {
          const message = formatWorkspaceApiError(error, `Failed to import ${uniqueName}.`);
          onLog?.('error', 'file', message);
          onNotify?.('error', message);
          return null;
        }
      }

      const now = Date.now();
      const opened: WorkspaceFile = {
        id: createLocalFileId(inferred, now),
        name: uniqueName,
        languageId: inferred,
        content,
        savedContent: content,
        compilerVersion: lang.defaultCompiler,
        createdAt: now,
        updatedAt: now,
        contentLoaded: true,
      };

      setFiles((prev) => [...prev, opened]);
      setOpenTabIds((prev) => [...prev, opened.id]);
      setActiveFileId(opened.id);
      setSelectedLanguageId(inferred);
      onLog?.('info', 'file', `Opened local file ${uniqueName}.`);
      return opened;
    },
    [
      files,
      selectedLanguageId,
      isBackendProjectMode,
      projectId,
      accessToken,
      denyIfUnauthorized,
      onLog,
      onNotify,
    ]
  );

  const downloadActiveFile = useCallback(() => {
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = activeFile.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    onLog?.('info', 'file', `Downloaded ${activeFile.name}.`);
  }, [activeFile, onLog]);

  const dismissFileConflict = useCallback((fileId: string) => {
    setFileConflictsById((prev) => {
      if (!(fileId in prev)) return prev;
      const next = { ...prev };
      delete next[fileId];
      return next;
    });
  }, []);

  const reloadFileFromServer = useCallback(
    async (fileId: string) => {
      if (!isBackendProjectMode || !projectId || !/^\d+$/.test(fileId)) {
        return;
      }
      setReloadingConflictFileId(fileId);
      try {
        const latest = await workspaceService.getFile(projectId, fileId, accessToken);
        if (!mountedRef.current) return;
        const mapped = mapBackendFileToWorkspaceFile(latest);
        disposeMonacoModel(fileId);
        disposeMonacoModel(`split-${fileId}`);
        setFiles((prev) =>
          prev.map((f) =>
            f.id === fileId
              ? {
                  ...mapped,
                  compilerVersion: f.compilerVersion,
                  contentLoaded: true,
                }
              : f
          )
        );
        dismissFileConflict(fileId);
        setSyncError(null);
        setSaveStatus('saved');
        onLog?.('info', 'sync', `Reloaded latest server copy of ${mapped.name}.`);
        onNotify?.('info', `Reloaded ${mapped.name} from server`);
      } catch (error) {
        if (!mountedRef.current) return;
        const msg = formatWorkspaceApiError(
          error,
          'Unable to reload latest file version from server.'
        );
        onLog?.('error', 'sync', msg);
        onNotify?.('error', msg);
      } finally {
        if (mountedRef.current) {
          setReloadingConflictFileId(null);
        }
      }
    },
    [isBackendProjectMode, projectId, accessToken, dismissFileConflict, onLog, onNotify]
  );

  const exportProjectZip = useCallback(async () => {
    if (denyIfUnauthorized('canExportFiles', 'export project archive')) return;
    if (isExportingZip) return;
    setIsExportingZip(true);
    try {
      const result =
        isBackendProjectMode && projectId
          ? await workspaceService.exportRemoteProjectZip(projectId, projectName)
          : workspaceService.exportLocalProjectZip(
              projectId || 'scratchpad',
              projectName || 'scratchpad',
              selectedLanguageId
            );
      triggerBrowserDownload(result.blob, result.filename);
      onLog?.('info', 'export', `Downloaded ${result.filename}`);
      onNotify?.('success', `Downloaded ${result.filename}`);
    } catch (error) {
      const msg = formatWorkspaceApiError(error, 'Failed to export project ZIP.');
      onLog?.('error', 'export', msg);
      onNotify?.('error', msg);
    } finally {
      if (mountedRef.current) {
        setIsExportingZip(false);
      }
    }
  }, [
    isExportingZip,
    isBackendProjectMode,
    projectId,
    projectName,
    selectedLanguageId,
    denyIfUnauthorized,
    onLog,
    onNotify,
  ]);

  const exportFolderZip = useCallback(
    async (folderId: string | number) => {
      if (denyIfUnauthorized('canExportFiles', 'export folder archive')) return;
      if (isExportingZip) return;
      const folderIdStr = String(folderId);
      const folder = foldersRef.current.find((f) => String(f.id) === folderIdStr);
      if (!isBackendProjectMode || !projectId) {
        onNotify?.('warning', 'Folder ZIP export is only available for backend projects.');
        return;
      }
      setIsExportingZip(true);
      try {
        const result = await workspaceService.exportRemoteFolderZip(
          projectId,
          folderIdStr,
          folder?.name
        );
        triggerBrowserDownload(result.blob, result.filename);
        onLog?.('info', 'export', `Downloaded ${result.filename}`);
        onNotify?.('success', `Downloaded ${result.filename}`);
      } catch (error) {
        const msg = formatWorkspaceApiError(error, 'Failed to export folder ZIP.');
        onLog?.('error', 'export', msg);
        onNotify?.('error', msg);
      } finally {
        if (mountedRef.current) {
          setIsExportingZip(false);
        }
      }
    },
    [isExportingZip, isBackendProjectMode, projectId, denyIfUnauthorized, onLog, onNotify]
  );

  const uploadFiles = useCallback(
    async (
      items: ReadonlyArray<{ name: string; languageId: LanguageId; content: string }>,
      folderId: number | null = null,
      onProgress?: (progress: UploadBatchProgress) => void
    ): Promise<UploadFilesBatchResult | undefined> => {
      if (denyIfUnauthorized('canUploadFiles', 'upload files')) {
        return undefined;
      }
      if (items.length === 0) {
        return { uploaded: [], failed: [] };
      }
      if (isUploadingFiles) {
        const busyMessage = 'Another file upload is already in progress.';
        return {
          uploaded: [],
          failed: items.map((item) => ({ name: item.name, error: busyMessage })),
          error: busyMessage,
        };
      }
      setIsUploadingFiles(true);
      const uploaded: WorkspaceFile[] = [];
      const failed: UploadFailedItem[] = [];
      const total = items.length;
      try {
        for (let index = 0; index < total; index += 1) {
          const item = items[index];
          onProgress?.({ completed: index, total, currentFileName: item.name });
          const outcome = await createFileInternal(
            item.name,
            item.languageId,
            folderId,
            item.content
          );
          if (outcome.file) {
            uploaded.push(outcome.file);
          } else {
            failed.push({
              name: item.name,
              error: outcome.error ?? `Failed to upload ${item.name}.`,
            });
          }
        }
        onProgress?.({ completed: total, total, currentFileName: '' });
        return {
          uploaded,
          failed,
          ...(failed[0]?.error ? { error: failed[0].error } : {}),
        };
      } finally {
        if (mountedRef.current) {
          setIsUploadingFiles(false);
        }
      }
    },
    [isUploadingFiles, createFileInternal, denyIfUnauthorized]
  );

  const cloudSync: CloudSyncInfo = useMemo(
    () =>
      deriveCloudSyncInfo({
        projectId,
        isRemoteProject: isBackendProjectMode,
        isApiConfigured: isApiConfigured(),
        isAuthenticated: Boolean(accessToken),
        isOnline,
        files,
        activeFile,
        saveStatus,
        isRemoteLoading: isWorkspaceLoading,
        isRemoteMutating: saveStatus === 'saving',
        remoteLoadError: workspaceLoadError,
        syncError,
        lastCloudSyncedAt,
        lastLocalSavedAt,
      }),
    [
      projectId,
      isBackendProjectMode,
      accessToken,
      isOnline,
      files,
      activeFile,
      saveStatus,
      isWorkspaceLoading,
      workspaceLoadError,
      syncError,
      lastCloudSyncedAt,
      lastLocalSavedAt,
    ]
  );

  const retrySync = useCallback(async () => {
    if (!isBackendProjectMode) return;
    if (workspaceLoadError) {
      if (denyIfUnauthorized('canViewFiles', 'reload workspace files')) return;
      retryWorkspaceLoad();
      return;
    }
    if (denyIfUnauthorized('canEditFiles', 'sync changes to cloud')) return;
    await saveAllFiles();
  }, [isBackendProjectMode, workspaceLoadError, retryWorkspaceLoad, saveAllFiles, denyIfUnauthorized]);

  const canReopenClosedTab = useMemo(
    () => recentlyClosedIds.some((id) => files.some((f) => f.id === id) && !openTabIds.includes(id)),
    [recentlyClosedIds, files, openTabIds]
  );

  return {
    files,
    folders,
    openTabs,
    activeFile,
    activeFileId,
    selectedLanguageId,
    saveStatus,
    isWorkspaceLoading,
    workspaceLoadError,
    retryWorkspaceLoad,
    isRemoteLoading: isWorkspaceLoading,
    remoteLoadError: workspaceLoadError,
    reloadRemoteFiles: retryWorkspaceLoad,
    isBackendProjectMode,
    cloudSync,
    retrySync,
    hasUnsavedFiles,
    canReopenClosedTab,
    pendingDiscard,
    openFile,
    selectLanguage,
    createFile,
    renameFile,
    moveFile,
    createFolder,
    renameFolder,
    deleteFolder,
    updateFileContent,
    updateFileCompiler,
    saveFile,
    saveAllFiles,
    saveAsFile,
    requestCloseTab,
    requestDeleteFile,
    resolvePendingDiscard,
    reopenClosedTab,
    openLocalFile,
    isUploadingFiles,
    uploadFiles,
    downloadActiveFile,
    isExportingZip,
    exportProjectZip,
    exportFolderZip,
    fileConflictsById,
    reloadingConflictFileId,
    reloadFileFromServer,
    dismissFileConflict,
  };
}
