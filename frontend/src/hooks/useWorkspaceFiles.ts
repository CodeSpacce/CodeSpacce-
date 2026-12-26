import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isApiConfigured } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { dashboardService } from '../services/dashboardService';
import { parseFileConflictError, workspaceService } from '../services/workspaceService';
import type {
  CloudSyncInfo,
  FileVersionConflictInfo,
  LanguageId,
  SaveStatus,
  WorkspaceFile,
  WorkspaceFolder,
} from '../types/workspace';
import { deriveCloudSyncInfo } from '../utils/cloudSync';
import {
  formatByteSize,
  MAX_UPLOAD_BATCH_FILES,
  resolveUploadLanguageId,
  type UploadBatchProgress,
  type UploadFailedItem,
  type UploadFilePayload,
  type UploadFilesBatchResult,
  validateUploadCandidate,
} from '../utils/fileUpload';
import {
  applyCreatedFolderToTree,
  applyMovedFileToTree,
  expandFolderAndAncestors,
  getAncestorFolderIdsForFile,
  resolveFileDisplayPath,
  resolveFolderPaths,
  resolveMovedFileTargetPath,
  validateFileMove,
  validateFolderName,
} from '../utils/folderTree';
import { getLanguageById, inferLanguageFromFileName, normalizeCompilerVersion } from '../utils/languages';
import { disposeMonacoModel } from '../utils/monacoSetup';
import {
  getPermissionBlockedMessage,
  type EffectiveProjectPermissions,
} from '../utils/projectPermissions';
import { createInitialWorkspaceFiles, createUniqueFileName } from '../utils/workspace';
import { createStoredZipBlob, triggerBrowserDownload } from '../utils/zipArchive';

export interface PendingDiscardAction {
  type: 'close-tab' | 'delete-file';
  file: WorkspaceFile;
}

export interface CreateFolderResult {
  ok: boolean;
  folder?: WorkspaceFolder;
  error?: string;
}

export interface MoveFileResult {
  ok: boolean;
  file?: WorkspaceFile;
  error?: string;
}

export interface ExportZipResult {
  ok: boolean;
  filename?: string;
  error?: string;
}

interface UseWorkspaceFilesOptions {
  projectId?: string;
  projectName?: string;
  initialLanguageId?: LanguageId;
  permissions?: EffectiveProjectPermissions;
  onLog?: (level: 'info' | 'warn' | 'error', source: string, message: string) => void;
  onNotify?: (variant: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

function createProjectStarterFile(languageId: LanguageId): WorkspaceFile[] {
  const lang = getLanguageById(languageId);
  const now = Date.now();
  return [
    {
      id: `file-${languageId}-${now}`,
      name: lang.defaultFileName,
      languageId,
      content: lang.starterCode,
      savedContent: lang.starterCode,
      compilerVersion: lang.defaultCompiler,
      createdAt: now,
      updatedAt: now,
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

export function useWorkspaceFiles({
  projectId,
  projectName,
  initialLanguageId,
  permissions,
  onLog,
  onNotify,
}: UseWorkspaceFilesOptions = {}) {
  const { accessToken } = useAuth();
  const isRemoteMode = workspaceService.isRemoteProject(projectId, accessToken);
  const canEditFiles = permissions ? permissions.canEditFiles : true;
  const canCreateFiles = permissions ? permissions.canCreateFiles : true;
  const canCreateFolders = permissions ? permissions.canCreateFolders : true;
  const canRenameFiles = permissions ? permissions.canRenameFiles : true;
  const canMoveFiles = permissions ? permissions.canMoveFiles : true;
  const canDeleteFiles = permissions ? permissions.canDeleteFiles : true;
  const canUploadFiles = permissions ? permissions.canUploadFiles : true;
  const canSaveFiles = permissions ? permissions.canSaveFiles : true;
  const canChangeCompilerVersion = permissions ? permissions.canChangeCompilerVersion : true;
  const canExportFiles = permissions ? permissions.canExportFiles : true;

  const denyMutation = useCallback(
    (actionDescription: string) => {
      const msg = permissions
        ? getPermissionBlockedMessage(permissions, actionDescription)
        : `Read-only mode: Cannot ${actionDescription}.`;
      onLog?.('warn', 'permissions', msg);
      onNotify?.('warning', msg);
      return msg;
    },
    [permissions, onLog, onNotify]
  );

  const initialSnapshot = useMemo(() => {
    if (isRemoteMode) {
      return {
        files: [] as WorkspaceFile[],
        folders: [] as WorkspaceFolder[],
        openTabIds: [] as string[],
        activeFileId: null as string | null,
      };
    }
    const local = projectId
      ? loadScopedProject(projectId)
      : workspaceService.loadLocalProject();
    const rawFiles =
      local.files ??
      (projectId && initialLanguageId
        ? createProjectStarterFile(initialLanguageId)
        : createInitialWorkspaceFiles());
    const files = rawFiles.map((f) => ({
      ...f,
      compilerVersion: normalizeCompilerVersion(f.languageId, f.compilerVersion),
    }));
    const folders = workspaceService.loadLocalFolders(projectId);
    const validIds = new Set(files.map((f) => f.id));
    const openTabIds =
      local.openTabIds && local.openTabIds.filter((id) => validIds.has(id)).length > 0
        ? local.openTabIds.filter((id) => validIds.has(id))
        : files.map((f) => f.id);
    const activeFileId =
      local.activeFileId && validIds.has(local.activeFileId)
        ? local.activeFileId
        : openTabIds[0] ?? files[0]?.id ?? null;

    return { files, folders, openTabIds, activeFileId };
  }, [projectId, initialLanguageId, isRemoteMode]);

  const [files, setFiles] = useState<WorkspaceFile[]>(initialSnapshot.files);
  const [folders, setFolders] = useState<WorkspaceFolder[]>(initialSnapshot.folders);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [expandedFolderIds, setExpandedFolderIds] = useState<string[]>([]);
  const [openTabIds, setOpenTabIds] = useState<string[]>(initialSnapshot.openTabIds);
  const [activeFileId, setActiveFileId] = useState<string | null>(initialSnapshot.activeFileId);
  const [recentlyClosedIds, setRecentlyClosedIds] = useState<string[]>([]);
  const [selectedLanguageId, setSelectedLanguageId] = useState<LanguageId>(() => {
    const active = initialSnapshot.files.find((f) => f.id === initialSnapshot.activeFileId);
    return active?.languageId ?? initialLanguageId ?? 'cpp';
  });
  const [isRemoteLoading, setIsRemoteLoading] = useState<boolean>(isRemoteMode);
  const [isRemoteMutating, setIsRemoteMutating] = useState<boolean>(false);
  const [isUploadingFiles, setIsUploadingFiles] = useState<boolean>(false);
  const [isExportingZip, setIsExportingZip] = useState<boolean>(false);
  const [remoteLoadError, setRemoteLoadError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastCloudSyncedAt, setLastCloudSyncedAt] = useState<number | null>(null);
  const [lastLocalSavedAt, setLastLocalSavedAt] = useState<number | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [pendingDiscard, setPendingDiscard] = useState<PendingDiscardAction | null>(null);
  const [fileConflictsById, setFileConflictsById] = useState<
    Record<string, FileVersionConflictInfo>
  >({});
  const [reloadingConflictFileId, setReloadingConflictFileId] = useState<string | null>(null);
  const inFlightSavesRef = useRef<Set<string>>(new Set());
  const recentSavesRef = useRef<Map<string, { content: string; at: number }>>(new Map());
  const isExportingZipRef = useRef<boolean>(false);
  const remoteLoadedProjectRef = useRef<string | null>(null);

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

  const reloadRemoteFiles = useCallback(async () => {
    if (!projectId || !workspaceService.isRemoteProject(projectId, accessToken)) return;
    setIsRemoteLoading(true);
    setRemoteLoadError(null);
    setSyncError(null);
    try {
      const [loadedFiles, loadedFolders] = await Promise.all([
        workspaceService.loadRemoteFiles(projectId),
        workspaceService.loadRemoteFolders(projectId),
      ]);
      remoteLoadedProjectRef.current = projectId;
      setFiles(loadedFiles);
      setFolders(loadedFolders);
      setCurrentFolderId((prev) =>
        prev && loadedFolders.some((f) => f.id === prev) ? prev : null
      );
      setOpenTabIds(loadedFiles.map((f) => f.id));
      const nextActive = loadedFiles[0] ?? null;
      setActiveFileId(nextActive?.id ?? null);
      if (nextActive) {
        setSelectedLanguageId(nextActive.languageId);
      } else if (initialLanguageId) {
        setSelectedLanguageId(initialLanguageId);
      }

      const defaultExpanded = new Set<string>(
        loadedFolders.filter((f) => f.parentFolderId === null).map((f) => f.id)
      );
      for (const ancestorId of getAncestorFolderIdsForFile(loadedFolders, nextActive)) {
        defaultExpanded.add(ancestorId);
      }
      const validFolderIds = new Set(loadedFolders.map((f) => f.id));
      setExpandedFolderIds((prev) => {
        const retained = prev.filter((id) => validFolderIds.has(id));
        return retained.length > 0 ? retained : [...defaultExpanded];
      });

      setSaveStatus('saved');
      setLastCloudSyncedAt(Date.now());
      onLog?.(
        'info',
        'sync',
        `Synced ${loadedFiles.length} file(s) and ${loadedFolders.length} folder(s) from backend project #${projectId}.`
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to load project files from backend.';
      setRemoteLoadError(message);
      setSyncError(message);
      setSaveStatus('error');
      onLog?.('error', 'sync', message);
    } finally {
      setIsRemoteLoading(false);
    }
  }, [projectId, accessToken, initialLanguageId, onLog]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      setIsOnline(true);
      onLog?.('info', 'sync', 'Network connectivity restored.');
    };
    const handleOffline = () => {
      setIsOnline(false);
      onLog?.('warn', 'sync', 'Browser went offline — cloud synchronization paused.');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [onLog]);

  useEffect(() => {
    if (!isRemoteMode || !projectId) {
      setIsRemoteLoading(false);
      setRemoteLoadError(null);
      setSyncError(null);
      setLastCloudSyncedAt(null);
      remoteLoadedProjectRef.current = null;
      setFolders(initialSnapshot.folders);
      setCurrentFolderId((prev) =>
        prev && initialSnapshot.folders.some((f) => f.id === prev) ? prev : null
      );
      return;
    }
    if (remoteLoadedProjectRef.current === projectId) return;
    void reloadRemoteFiles();
  }, [isRemoteMode, projectId, initialSnapshot.folders, reloadRemoteFiles]);

  // Persist local snapshot cleanly when NOT in remote PostgreSQL project mode
  useEffect(() => {
    if (isRemoteMode) return;
    const result = projectId
      ? saveScopedProject(projectId, files, activeFileId, openTabIds)
      : workspaceService.saveLocalProject(files, activeFileId, openTabIds);
    const folderSave = workspaceService.saveLocalFolders(folders, projectId);
    if (projectId) {
      dashboardService.syncProjectStats(projectId, files.length);
    }
    const persistError =
      (result && 'error' in result ? result.error : undefined) ?? folderSave.error;
    if (persistError) {
      setSyncError(persistError);
      setSaveStatus('error');
    } else {
      setLastLocalSavedAt(Date.now());
    }
  }, [isRemoteMode, projectId, files, folders, activeFileId, openTabIds]);

  // Track saveStatus for active file unless an explicit sync/load error is present
  useEffect(() => {
    if (remoteLoadError || syncError) {
      setSaveStatus('error');
      return;
    }
    if (!activeFile) {
      setSaveStatus('saved');
      return;
    }
    setSaveStatus(activeFile.content === activeFile.savedContent ? 'saved' : 'unsaved');
  }, [activeFile, remoteLoadError, syncError]);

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
      const ancestorIds = getAncestorFolderIdsForFile(folders, target);
      if (ancestorIds.length > 0) {
        setExpandedFolderIds((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const id of ancestorIds) {
            if (!next.has(id)) {
              next.add(id);
              changed = true;
            }
          }
          return changed ? [...next] : prev;
        });
      }
    },
    [files, folders]
  );

  const navigateToFolder = useCallback((folderId: string | null) => {
    setCurrentFolderId(folderId);
    if (folderId) {
      setExpandedFolderIds((prev) => (prev.includes(folderId) ? prev : [...prev, folderId]));
    }
  }, []);

  const toggleFolderExpanded = useCallback((folderId: string) => {
    setExpandedFolderIds((prev) =>
      prev.includes(folderId) ? prev.filter((id) => id !== folderId) : [...prev, folderId]
    );
  }, []);

  const expandAllFolders = useCallback(() => {
    setExpandedFolderIds(folders.map((f) => f.id));
  }, [folders]);

  const collapseAllFolders = useCallback(() => {
    setExpandedFolderIds([]);
  }, []);

  const selectLanguage = useCallback(
    async (languageId: LanguageId) => {
      setSelectedLanguageId(languageId);
      const existing = files.find((f) => f.languageId === languageId);
      if (existing) {
        setOpenTabIds((prev) => (prev.includes(existing.id) ? prev : [...prev, existing.id]));
        setActiveFileId(existing.id);
        return;
      }

      if (!canCreateFiles) {
        denyMutation('create new language files');
        return;
      }

      const lang = getLanguageById(languageId);
      const uniqueName = createUniqueFileName(lang.defaultFileName, languageId, files);

      if (projectId && workspaceService.isRemoteProject(projectId, accessToken)) {
        setIsRemoteMutating(true);
        try {
          const remoteFile = await workspaceService.createRemoteFile(projectId, {
            name: uniqueName,
            filePath: uniqueName,
            languageId,
            content: lang.starterCode,
          });
          setFiles((prev) => [...prev, remoteFile]);
          setOpenTabIds((prev) => [...prev, remoteFile.id]);
          setActiveFileId(remoteFile.id);
          setSyncError(null);
          setLastCloudSyncedAt(Date.now());
          onLog?.('info', 'sync', `Created and synced ${remoteFile.name} (${lang.name}) to cloud.`);
        } catch (error) {
          const msg =
            error instanceof Error ? error.message : `Failed to create ${uniqueName} on server.`;
          setSyncError(msg);
          setSaveStatus('error');
          onLog?.('error', 'sync', msg);
          onNotify?.('error', msg);
        } finally {
          setIsRemoteMutating(false);
        }
        return;
      }

      const now = Date.now();
      const newFile: WorkspaceFile = {
        id: `file-${languageId}-${now}`,
        name: uniqueName,
        languageId,
        content: lang.starterCode,
        savedContent: lang.starterCode,
        compilerVersion: lang.defaultCompiler,
        createdAt: now,
        updatedAt: now,
      };

      setFiles((prev) => [...prev, newFile]);
      setOpenTabIds((prev) => [...prev, newFile.id]);
      setActiveFileId(newFile.id);
      onLog?.('info', 'explorer', `Opened ${uniqueName} (${lang.name} mode).`);
    },
    [files, projectId, accessToken, canCreateFiles, denyMutation, onLog, onNotify]
  );

  const createFile = useCallback(
    async (desiredName: string, languageId: LanguageId, targetFolderId: string | null = currentFolderId) => {
      if (!canCreateFiles) {
        denyMutation('create files');
        return null;
      }
      const lang = getLanguageById(languageId);
      const folderScopeId =
        targetFolderId && folders.some((f) => f.id === targetFolderId) ? targetFolderId : null;
      const siblingFiles = files.filter((f) => (f.folderId ?? null) === folderScopeId);
      const uniqueName = createUniqueFileName(desiredName, languageId, siblingFiles);

      if (projectId && workspaceService.isRemoteProject(projectId, accessToken)) {
        setIsRemoteMutating(true);
        try {
          const remoteFile = await workspaceService.createRemoteFile(projectId, {
            name: uniqueName,
            folderId: folderScopeId,
            languageId,
            content: lang.starterCode,
          });
          setFiles((prev) => [...prev, remoteFile]);
          setOpenTabIds((prev) => [...prev, remoteFile.id]);
          setActiveFileId(remoteFile.id);
          setSelectedLanguageId(languageId);
          for (const ancestorId of getAncestorFolderIdsForFile(folders, remoteFile)) {
            setExpandedFolderIds((prev) => (prev.includes(ancestorId) ? prev : [...prev, ancestorId]));
          }
          setSyncError(null);
          setLastCloudSyncedAt(Date.now());
          onLog?.('info', 'sync', `Created and synced ${resolveFileDisplayPath(remoteFile, folders)} to cloud.`);
          onNotify?.('success', `Created ${remoteFile.name} in cloud`);
          return remoteFile;
        } catch (error) {
          const msg =
            error instanceof Error ? error.message : `Failed to create ${uniqueName} on server.`;
          setSyncError(msg);
          setSaveStatus('error');
          onLog?.('error', 'sync', msg);
          onNotify?.('error', msg);
          return null;
        } finally {
          setIsRemoteMutating(false);
        }
      }

      const now = Date.now();
      const targetFolder = folderScopeId ? folders.find((f) => f.id === folderScopeId) : undefined;
      const newFile: WorkspaceFile = {
        id: `file-${languageId}-${now}`,
        name: uniqueName,
        filePath: targetFolder ? `${targetFolder.path}/${uniqueName}` : uniqueName,
        folderId: folderScopeId,
        languageId,
        content: lang.starterCode,
        savedContent: lang.starterCode,
        compilerVersion: lang.defaultCompiler,
        createdAt: now,
        updatedAt: now,
      };

      setFiles((prev) => [...prev, newFile]);
      setOpenTabIds((prev) => [...prev, newFile.id]);
      setActiveFileId(newFile.id);
      setSelectedLanguageId(languageId);
      onLog?.('info', 'file', `Created ${uniqueName}.`);
      onNotify?.('success', `Created ${uniqueName}`);
      return newFile;
    },
    [files, folders, currentFolderId, projectId, accessToken, canCreateFiles, denyMutation, onLog, onNotify]
  );

  const createFolder = useCallback(
    async (
      desiredName: string,
      targetParentFolderId: string | null = currentFolderId
    ): Promise<CreateFolderResult> => {
      if (!canCreateFolders) {
        const msg = denyMutation('create folders');
        return { ok: false, error: msg };
      }
      if (targetParentFolderId && targetParentFolderId.startsWith('vfolder:')) {
        const msg =
          'Cannot create a subfolder inside a virtual path segment. Select Root or a saved folder.';
        onNotify?.('error', msg);
        return { ok: false, error: msg };
      }

      const normalizedParentId =
        targetParentFolderId && folders.some((f) => f.id === targetParentFolderId)
          ? targetParentFolderId
          : null;

      const validationError = validateFolderName(desiredName, folders, normalizedParentId);
      if (validationError) {
        return { ok: false, error: validationError };
      }

      const trimmedName = desiredName.trim();

      const commitCreatedFolder = (
        createdRaw: WorkspaceFolder,
        logSource: 'sync' | 'file',
        logMessage: (resolved: WorkspaceFolder) => string
      ): WorkspaceFolder => {
        const snapshotTransition = applyCreatedFolderToTree(
          folders,
          createdRaw,
          expandedFolderIds,
          normalizedParentId
        );
        setFolders((prev) =>
          resolveFolderPaths([...prev.filter((f) => f.id !== createdRaw.id), createdRaw])
        );
        setExpandedFolderIds((prev) =>
          applyCreatedFolderToTree(
            folders,
            createdRaw,
            prev,
            normalizedParentId
          ).expandedFolderIds
        );
        onLog?.('info', logSource, logMessage(snapshotTransition.createdFolder));
        onNotify?.('success', `Created folder ${snapshotTransition.createdFolder.name}`);
        return snapshotTransition.createdFolder;
      };

      if (projectId && workspaceService.isRemoteProject(projectId, accessToken)) {
        setIsRemoteMutating(true);
        try {
          const createdRemote = await workspaceService.createRemoteFolder(projectId, {
            name: trimmedName,
            parentFolderId: normalizedParentId,
          });
          const createdWithPath = commitCreatedFolder(
            createdRemote,
            'sync',
            (resolved) => `Created folder ${resolved.path} in cloud.`
          );
          setSyncError(null);
          setLastCloudSyncedAt(Date.now());
          return { ok: true, folder: createdWithPath };
        } catch (error) {
          const msg =
            error instanceof Error
              ? error.message
              : `Failed to create folder ${trimmedName} on server.`;
          setSyncError(msg);
          setSaveStatus('error');
          onLog?.('error', 'sync', msg);
          onNotify?.('error', msg);
          return { ok: false, error: msg };
        } finally {
          setIsRemoteMutating(false);
        }
      }

      const now = Date.now();
      const newFolderRaw: WorkspaceFolder = {
        id: `local-folder-${now}-${Math.random().toString(36).slice(2, 7)}`,
        name: trimmedName,
        parentFolderId: normalizedParentId,
        path: trimmedName,
        createdAt: now,
        updatedAt: now,
      };
      const createdLocal = commitCreatedFolder(
        newFolderRaw,
        'file',
        (resolved) => `Created folder ${resolved.path} locally.`
      );
      return { ok: true, folder: createdLocal };
    },
    [
      folders,
      expandedFolderIds,
      currentFolderId,
      projectId,
      accessToken,
      canCreateFolders,
      denyMutation,
      onLog,
      onNotify,
    ]
  );

  const renameFile = useCallback(
    async (fileId: string, desiredName: string) => {
      if (!canRenameFiles) {
        denyMutation('rename files');
        return;
      }
      const target = files.find((f) => f.id === fileId);
      if (!target) return;
      const otherSiblings = files.filter(
        (f) => f.id !== fileId && (f.folderId ?? null) === (target.folderId ?? null)
      );
      const inferred = inferLanguageFromFileName(desiredName) ?? target.languageId;
      const uniqueName = createUniqueFileName(desiredName, inferred, otherSiblings);
      const lang = getLanguageById(inferred);

      let renamedRemotePath: string | undefined;
      if (
        projectId &&
        workspaceService.isRemotePersistenceAvailable(projectId, fileId, accessToken)
      ) {
        setIsRemoteMutating(true);
        try {
          const updatedRemote = await workspaceService.renameRemoteFile(projectId, fileId, {
            name: uniqueName,
            languageId: inferred,
          });
          renamedRemotePath = updatedRemote.filePath;
          setSyncError(null);
          setLastCloudSyncedAt(Date.now());
        } catch (error) {
          const msg =
            error instanceof Error ? error.message : `Failed to rename ${target.name} on server.`;
          setSyncError(msg);
          setSaveStatus('error');
          onLog?.('error', 'sync', msg);
          onNotify?.('error', msg);
          return;
        } finally {
          setIsRemoteMutating(false);
        }
      }

      setFiles((prev) =>
        prev.map((f) => {
          if (f.id !== fileId) return f;
          const parentPrefix =
            f.filePath && f.filePath.includes('/')
              ? f.filePath.slice(0, f.filePath.lastIndexOf('/'))
              : '';
          return {
            ...f,
            name: uniqueName,
            filePath: renamedRemotePath ?? (parentPrefix ? `${parentPrefix}/${uniqueName}` : uniqueName),
            languageId: inferred,
            compilerVersion:
              inferred === f.languageId ? f.compilerVersion : lang.defaultCompiler,
            updatedAt: Date.now(),
          };
        })
      );

      if (activeFileId === fileId) {
        setSelectedLanguageId(inferred);
      }

      onLog?.('info', 'file', `Renamed ${target.name} to ${uniqueName}.`);
      onNotify?.('success', `Renamed to ${uniqueName}`);
    },
    [files, activeFileId, projectId, accessToken, canRenameFiles, denyMutation, onLog, onNotify]
  );

  const moveFile = useCallback(
    async (fileId: string, targetFolderId: string | null): Promise<MoveFileResult> => {
      if (!canMoveFiles) {
        const msg = denyMutation('move files');
        return { ok: false, error: msg };
      }
      const target = files.find((f) => f.id === fileId);
      if (!target) {
        return { ok: false, error: 'File no longer exists in the workspace.' };
      }

      const normalizedTargetId = targetFolderId ?? null;
      const validationError = validateFileMove(target, normalizedTargetId, folders, files);
      if (validationError) {
        return { ok: false, error: validationError };
      }

      const destinationFolder =
        normalizedTargetId !== null
          ? folders.find((f) => f.id === normalizedTargetId && !f.id.startsWith('vfolder:'))
          : undefined;
      const destinationLabel = destinationFolder ? `${destinationFolder.path}/` : 'Root (/)';

      if (isRemoteMode && projectId) {
        if (!workspaceService.isRemotePersistenceAvailable(projectId, fileId, accessToken)) {
          const msg = 'Save this file to the cloud before moving it between server folders.';
          onNotify?.('error', msg);
          return { ok: false, error: msg };
        }

        setIsRemoteMutating(true);
        try {
          const movedRemote = await workspaceService.moveRemoteFile(projectId, fileId, {
            folderId: normalizedTargetId,
          });

          let nextFolders = folders;
          let summaryMap = new Map<
            string,
            { folderId: string | null; filePath: string; name: string; updatedAt: number }
          >();
          try {
            const [summaries, remoteFolders] = await Promise.all([
              workspaceService.listRemoteFileSummaries(projectId),
              workspaceService.loadRemoteFolders(projectId),
            ]);
            nextFolders = remoteFolders;
            summaryMap = new Map(
              summaries.map((s) => [
                String(s.id),
                {
                  folderId:
                    s.folder_id !== null && s.folder_id !== undefined ? String(s.folder_id) : null,
                  filePath: s.file_path || s.name,
                  name: s.name,
                  updatedAt: Date.parse(s.updated_at) || Date.now(),
                },
              ])
            );
            setFolders(remoteFolders);
          } catch (refreshError) {
            onLog?.(
              'warn',
              'sync',
              `Moved ${movedRemote.name}, but background tree refresh failed: ${
                refreshError instanceof Error ? refreshError.message : 'unknown error'
              }`
            );
          }

          setFiles((prev) => {
            const updatedTree = applyMovedFileToTree(
              prev,
              movedRemote,
              nextFolders,
              expandedFolderIds
            );
            if (summaryMap.size === 0) {
              return updatedTree.files;
            }
            return updatedTree.files.map((item) => {
              const summary = summaryMap.get(item.id);
              if (!summary) return item;
              return {
                ...item,
                folderId: summary.folderId,
                filePath: summary.filePath,
                name: summary.name,
                updatedAt: summary.updatedAt,
              };
            });
          });
          setExpandedFolderIds((prev) =>
            expandFolderAndAncestors(nextFolders, prev, movedRemote.folderId ?? normalizedTargetId)
          );
          setSyncError(null);
          setLastCloudSyncedAt(Date.now());
          onLog?.('info', 'sync', `Moved ${movedRemote.name} to ${destinationLabel} in cloud.`);
          onNotify?.('success', `Moved ${movedRemote.name} to ${destinationLabel}`);
          return { ok: true, file: movedRemote };
        } catch (error) {
          const msg =
            error instanceof Error ? error.message : `Failed to move ${target.name} on server.`;
          setSyncError(msg);
          setSaveStatus('error');
          onLog?.('error', 'sync', msg);
          onNotify?.('error', msg);
          return { ok: false, error: msg };
        } finally {
          setIsRemoteMutating(false);
        }
      }

      const nextFilePath = resolveMovedFileTargetPath(target.name, normalizedTargetId, folders);
      const movedLocal: WorkspaceFile = {
        ...target,
        folderId: normalizedTargetId,
        filePath: nextFilePath,
        updatedAt: Date.now(),
      };
      setFiles((prev) =>
        applyMovedFileToTree(prev, movedLocal, folders, expandedFolderIds).files
      );
      setExpandedFolderIds((prev) =>
        expandFolderAndAncestors(folders, prev, normalizedTargetId)
      );
      onLog?.('info', 'file', `Moved ${target.name} to ${destinationLabel} locally.`);
      onNotify?.('success', `Moved ${target.name} to ${destinationLabel}`);
      return { ok: true, file: movedLocal };
    },
    [
      files,
      folders,
      expandedFolderIds,
      isRemoteMode,
      projectId,
      accessToken,
      canMoveFiles,
      denyMutation,
      onLog,
      onNotify,
    ]
  );

  const updateFileContent = useCallback(
    (content: string) => {
      if (!activeFileId || !canEditFiles) return;
      setSyncError(null);
      setFiles((prev) =>
        prev.map((f) =>
          f.id === activeFileId ? { ...f, content, updatedAt: Date.now() } : f
        )
      );
    },
    [activeFileId, canEditFiles]
  );

  const updateFileCompiler = useCallback(
    (compilerVersion: string) => {
      if (!activeFileId) return;
      if (!canChangeCompilerVersion) {
        denyMutation('change compiler settings');
        return;
      }
      setFiles((prev) =>
        prev.map((f) => (f.id === activeFileId ? { ...f, compilerVersion } : f))
      );
    },
    [activeFileId, canChangeCompilerVersion, denyMutation]
  );

  const saveFile = useCallback(
    async (fileToSave?: WorkspaceFile) => {
      if (!canSaveFiles) {
        denyMutation('save files');
        return;
      }
      const target = fileToSave ?? activeFile;
      if (!target) return;

      // Prevent duplicate concurrent or rapid-repeat save requests (e.g. double Ctrl+S)
      if (inFlightSavesRef.current.has(target.id)) {
        return;
      }
      const recentSave = recentSavesRef.current.get(target.id);
      if (
        recentSave &&
        recentSave.content === target.content &&
        Date.now() - recentSave.at < 1500
      ) {
        return;
      }
      inFlightSavesRef.current.add(target.id);
      setSaveStatus('saving');

      try {
        const canUpdateRemote = workspaceService.isRemotePersistenceAvailable(
          projectId,
          target.id,
          accessToken
        );
        const canPromoteLocalBufferToRemote = Boolean(
          isRemoteMode && projectId && !canUpdateRemote
        );

        if (canUpdateRemote && projectId) {
          const savedRemote = await workspaceService.saveRemoteFile(projectId, target);
          setFiles((prev) =>
            prev.map((f) =>
              f.id === target.id
                ? {
                    ...f,
                    savedContent: target.content,
                    updatedAt: savedRemote.updatedAt,
                    ...(savedRemote.version !== undefined ? { version: savedRemote.version } : {}),
                  }
                : f
            )
          );
          setFileConflictsById((prev) => {
            if (!(target.id in prev)) return prev;
            const next = { ...prev };
            delete next[target.id];
            return next;
          });
          recentSavesRef.current.set(target.id, {
            content: target.content,
            at: Date.now(),
          });
          setSyncError(null);
          setLastCloudSyncedAt(Date.now());
          setSaveStatus('saved');
          dashboardService.appendActivity({
            type: 'file_saved',
            projectId,
            projectName: projectName ?? target.name,
            languageId: target.languageId,
            summary: `Synced ${target.name} to cloud`,
          });
          onLog?.('info', 'sync', `Synced ${target.name} to cloud.`);
          onNotify?.('success', `Synced ${target.name} to cloud`);
        } else if (canPromoteLocalBufferToRemote && projectId) {
          const createdRemote = await workspaceService.createRemoteFile(projectId, {
            name: target.name,
            filePath: target.name,
            languageId: target.languageId,
            content: target.content,
          });
          disposeMonacoModel(target.id);
          disposeMonacoModel(`split-${target.id}`);
          setFiles((prev) =>
            prev.map((f) =>
              f.id === target.id
                ? {
                    ...createdRemote,
                    content: f.content,
                    savedContent: target.content,
                  }
                : f
            )
          );
          setOpenTabIds((prev) => prev.map((id) => (id === target.id ? createdRemote.id : id)));
          setActiveFileId((prev) => (prev === target.id ? createdRemote.id : prev));
          recentSavesRef.current.set(createdRemote.id, {
            content: target.content,
            at: Date.now(),
          });
          setSyncError(null);
          setLastCloudSyncedAt(Date.now());
          setSaveStatus('saved');
          dashboardService.appendActivity({
            type: 'file_saved',
            projectId,
            projectName: projectName ?? createdRemote.name,
            languageId: createdRemote.languageId,
            summary: `Synced ${createdRemote.name} to cloud`,
          });
          onLog?.('info', 'sync', `Uploaded and synced ${createdRemote.name} to cloud.`);
          onNotify?.('success', `Synced ${createdRemote.name} to cloud`);
        } else {
          await new Promise((resolve) => window.setTimeout(resolve, 120));
          const persist = projectId
            ? saveScopedProject(projectId, files, activeFileId, openTabIds)
            : workspaceService.saveLocalProject(files, activeFileId, openTabIds);

          if (persist.error) {
            throw new Error(persist.error);
          }

          setFiles((prev) =>
            prev.map((f) =>
              f.id === target.id
                ? { ...f, savedContent: target.content, updatedAt: Date.now() }
                : f
            )
          );
          recentSavesRef.current.set(target.id, {
            content: target.content,
            at: Date.now(),
          });
          setSyncError(null);
          setLastLocalSavedAt(Date.now());
          setSaveStatus('saved');
          if (projectId) {
            dashboardService.appendActivity({
              type: 'file_saved',
              projectId,
              projectName: projectName ?? target.name,
              languageId: target.languageId,
              summary: `Saved ${target.name} locally`,
            });
          }
          onLog?.('info', 'file', `Saved ${target.name} locally.`);
          onNotify?.('success', `Saved ${target.name} locally`);
        }
      } catch (error) {
        setSaveStatus('error');
        const conflict = parseFileConflictError(error, target);
        if (conflict) {
          setFileConflictsById((prev) => ({
            ...prev,
            [target.id]: conflict,
          }));
          setSyncError(conflict.message);
          onLog?.('warn', 'sync', `Version conflict on ${target.name}: ${conflict.message}`);
          onNotify?.('warning', conflict.message);
        } else {
          const message =
            error instanceof Error ? error.message : `Failed to save ${target.name}.`;
          setSyncError(message);
          onLog?.('error', isRemoteMode ? 'sync' : 'save', message);
          onNotify?.('error', message);
        }
      } finally {
        inFlightSavesRef.current.delete(target.id);
      }
    },
    [
      activeFile,
      files,
      activeFileId,
      openTabIds,
      projectId,
      projectName,
      accessToken,
      isRemoteMode,
      canSaveFiles,
      denyMutation,
      onLog,
      onNotify,
    ]
  );

  const saveAllFiles = useCallback(async () => {
    if (!canSaveFiles) {
      denyMutation('save workspace files');
      return;
    }
    if (files.length === 0) return;
    setSaveStatus('saving');

    if (isRemoteMode && projectId) {
      setIsRemoteMutating(true);
      try {
        const snapshot = files.map((file) => ({
          id: file.id,
          name: file.name,
          languageId: file.languageId,
          content: file.content,
          savedContent: file.savedContent,
          compilerVersion: file.compilerVersion,
          ...(file.version !== undefined ? { version: file.version } : {}),
          createdAt: file.createdAt,
          updatedAt: file.updatedAt,
        }));

        const results = await Promise.all(
          snapshot.map(async (file) => {
            if (workspaceService.isRemotePersistenceAvailable(projectId, file.id, accessToken)) {
              if (file.content === file.savedContent) {
                return { originalId: file.id, saved: file, promoted: false };
              }
              const saved = await workspaceService.saveRemoteFile(projectId, file);
              return { originalId: file.id, saved, promoted: false };
            }
            const created = await workspaceService.createRemoteFile(projectId, {
              name: file.name,
              filePath: file.name,
              languageId: file.languageId,
              content: file.content,
            });
            return { originalId: file.id, saved: created, promoted: true };
          })
        );

        const byOriginalId = new Map(results.map((entry) => [entry.originalId, entry]));
        for (const entry of results) {
          if (entry.promoted) {
            disposeMonacoModel(entry.originalId);
            disposeMonacoModel(`split-${entry.originalId}`);
          }
        }

        setFiles((prev) =>
          prev.map((f) => {
            const match = byOriginalId.get(f.id);
            const snap = snapshot.find((s) => s.id === f.id);
            if (!match || !snap) return f;
            return {
              ...match.saved,
              content: f.content,
              savedContent: snap.content,
            };
          })
        );
        setOpenTabIds((prev) =>
          prev.map((id) => byOriginalId.get(id)?.saved.id ?? id)
        );
        setActiveFileId((prev) =>
          prev ? (byOriginalId.get(prev)?.saved.id ?? prev) : prev
        );
        setSyncError(null);
        setLastCloudSyncedAt(Date.now());
        setSaveStatus('saved');
        onLog?.('info', 'sync', `Synced all ${snapshot.length} file(s) to cloud.`);
        onNotify?.('success', 'All files synced to cloud');
      } catch (error) {
        setSaveStatus('error');
        const conflict = activeFile ? parseFileConflictError(error, activeFile) : null;
        if (conflict && activeFile) {
          setFileConflictsById((prev) => ({
            ...prev,
            [activeFile.id]: conflict,
          }));
          setSyncError(conflict.message);
          onLog?.('warn', 'sync', conflict.message);
          onNotify?.('warning', conflict.message);
        } else {
          const message =
            error instanceof Error ? error.message : 'Failed to sync project files to cloud.';
          setSyncError(message);
          onLog?.('error', 'sync', message);
          onNotify?.('error', message);
        }
      } finally {
        setIsRemoteMutating(false);
      }
      return;
    }

    const persist = projectId
      ? saveScopedProject(projectId, files, activeFileId, openTabIds)
      : workspaceService.saveLocalProject(files, activeFileId, openTabIds);
    if (persist.error) {
      setSyncError(persist.error);
      setSaveStatus('error');
      onLog?.('error', 'save', persist.error);
      onNotify?.('error', persist.error);
      return;
    }

    setFiles((prev) =>
      prev.map((f) => ({ ...f, savedContent: f.content, updatedAt: Date.now() }))
    );
    setSyncError(null);
    setLastLocalSavedAt(Date.now());
    setSaveStatus('saved');
    onLog?.('info', 'file', `Saved all ${files.length} workspace file(s) locally.`);
    onNotify?.('success', 'All files saved locally');
  }, [
    files,
    activeFileId,
    openTabIds,
    projectId,
    accessToken,
    isRemoteMode,
    canSaveFiles,
    denyMutation,
    onLog,
    onNotify,
  ]);

  const saveAsFile = useCallback(
    async (newName: string) => {
      if (!canSaveFiles || !canCreateFiles) {
        denyMutation('save new file copies');
        return;
      }
      if (!activeFile) return;
      const inferred = inferLanguageFromFileName(newName) ?? activeFile.languageId;
      const lang = getLanguageById(inferred);
      const uniqueName = createUniqueFileName(newName, inferred, files);

      if (isRemoteMode && projectId) {
        setIsRemoteMutating(true);
        setSaveStatus('saving');
        try {
          const remoteCopy = await workspaceService.createRemoteFile(projectId, {
            name: uniqueName,
            filePath: uniqueName,
            languageId: inferred,
            content: activeFile.content,
          });
          setFiles((prev) => [...prev, remoteCopy]);
          setOpenTabIds((prev) => [...prev, remoteCopy.id]);
          setActiveFileId(remoteCopy.id);
          setSelectedLanguageId(inferred);
          setSyncError(null);
          setLastCloudSyncedAt(Date.now());
          setSaveStatus('saved');
          onLog?.('info', 'sync', `Saved copy ${remoteCopy.name} to cloud.`);
          onNotify?.('success', `Saved as ${remoteCopy.name} in cloud`);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : `Failed to save copy ${uniqueName} to cloud.`;
          setSyncError(message);
          setSaveStatus('error');
          onLog?.('error', 'sync', message);
          onNotify?.('error', message);
        } finally {
          setIsRemoteMutating(false);
        }
        return;
      }

      const now = Date.now();
      const copy: WorkspaceFile = {
        id: `file-${inferred}-${now}`,
        name: uniqueName,
        languageId: inferred,
        content: activeFile.content,
        savedContent: activeFile.content,
        compilerVersion:
          inferred === activeFile.languageId ? activeFile.compilerVersion : lang.defaultCompiler,
        createdAt: now,
        updatedAt: now,
      };

      setFiles((prev) => [...prev, copy]);
      setOpenTabIds((prev) => [...prev, copy.id]);
      setActiveFileId(copy.id);
      setSelectedLanguageId(inferred);
      onLog?.('info', 'file', `Saved copy as ${uniqueName} locally.`);
      onNotify?.('success', `Saved as ${uniqueName} locally`);
    },
    [
      activeFile,
      files,
      isRemoteMode,
      projectId,
      canSaveFiles,
      canCreateFiles,
      denyMutation,
      onLog,
      onNotify,
    ]
  );

  const commitCloseTab = useCallback(
    (fileId: string) => {
      setOpenTabIds((prev) => {
        const nextTabs = prev.filter((id) => id !== fileId);
        if (activeFileId === fileId) {
          const nextId = nextTabs[nextTabs.length - 1] ?? null;
          setActiveFileId(nextId);
          if (nextId) {
            const nextFile = files.find((f) => f.id === nextId);
            if (nextFile) setSelectedLanguageId(nextFile.languageId);
          }
        }
        return nextTabs;
      });
      setRecentlyClosedIds((prev) => [fileId, ...prev.filter((id) => id !== fileId)].slice(0, 8));
    },
    [activeFileId, files]
  );

  const commitDeleteFile = useCallback(
    async (fileId: string) => {
      if (!canDeleteFiles) {
        denyMutation('delete files');
        return;
      }
      const target = files.find((f) => f.id === fileId);

      if (
        projectId &&
        workspaceService.isRemotePersistenceAvailable(projectId, fileId, accessToken)
      ) {
        setIsRemoteMutating(true);
        try {
          await workspaceService.deleteRemoteFile(projectId, fileId);
          setSyncError(null);
          setLastCloudSyncedAt(Date.now());
        } catch (error) {
          const msg =
            error instanceof Error
              ? error.message
              : `Failed to delete ${target?.name ?? 'file'} from server.`;
          setSyncError(msg);
          setSaveStatus('error');
          onLog?.('error', 'sync', msg);
          onNotify?.('error', msg);
          return;
        } finally {
          setIsRemoteMutating(false);
        }
      }

      disposeMonacoModel(fileId);
      disposeMonacoModel(`split-${fileId}`);

      setFiles((prev) => prev.filter((f) => f.id !== fileId));
      setRecentlyClosedIds((prev) => prev.filter((id) => id !== fileId));
      setOpenTabIds((prev) => {
        const nextTabs = prev.filter((id) => id !== fileId);
        if (activeFileId === fileId) {
          const nextId = nextTabs[nextTabs.length - 1] ?? null;
          setActiveFileId(nextId);
          if (nextId) {
            const nextFile = files.find((f) => f.id === nextId);
            if (nextFile) setSelectedLanguageId(nextFile.languageId);
          }
        }
        return nextTabs;
      });

      if (target) {
        onLog?.('info', 'file', `Deleted ${target.name} from workspace.`);
        onNotify?.('info', `Deleted ${target.name}`);
      }
    },
    [files, activeFileId, projectId, accessToken, canDeleteFiles, denyMutation, onLog, onNotify]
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
      if (!canDeleteFiles) {
        denyMutation('delete files');
        return;
      }
      const target = files.find((f) => f.id === fileId);
      if (!target) return;
      if (target.content !== target.savedContent) {
        setPendingDiscard({ type: 'delete-file', file: target });
        return;
      }
      void commitDeleteFile(fileId);
    },
    [files, commitDeleteFile, canDeleteFiles, denyMutation]
  );

  const resolvePendingDiscard = useCallback(
    async (choice: 'save' | 'discard' | 'cancel') => {
      const pending = pendingDiscard;
      setPendingDiscard(null);
      if (!pending || choice === 'cancel') return;

      if (choice === 'save') {
        await saveFile(pending.file);
      } else {
        // Revert content back to savedContent when discarding a tab close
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

  const reopenClosedTab = useCallback(() => {
    const validClosed = recentlyClosedIds.find((id) => files.some((f) => f.id === id));
    if (!validClosed) return;
    openFile(validClosed);
  }, [recentlyClosedIds, files, openFile]);

  const openLocalFile = useCallback(
    (fileName: string, content: string) => {
      if (!canCreateFiles) {
        denyMutation('import local files');
        return null;
      }
      const inferred = inferLanguageFromFileName(fileName) ?? selectedLanguageId;
      const lang = getLanguageById(inferred);
      const uniqueName = createUniqueFileName(fileName, inferred, files);
      const now = Date.now();

      const opened: WorkspaceFile = {
        id: `file-${inferred}-${now}`,
        name: uniqueName,
        languageId: inferred,
        content,
        savedContent: content,
        compilerVersion: lang.defaultCompiler,
        createdAt: now,
        updatedAt: now,
      };

      setFiles((prev) => [...prev, opened]);
      setOpenTabIds((prev) => [...prev, opened.id]);
      setActiveFileId(opened.id);
      setSelectedLanguageId(inferred);
      onLog?.('info', 'file', `Opened local file ${uniqueName}.`);
      return opened;
    },
    [files, selectedLanguageId, canCreateFiles, denyMutation, onLog]
  );

  const uploadFiles = useCallback(
    async (
      candidates: ReadonlyArray<UploadFilePayload>,
      targetFolderId: string | null = currentFolderId,
      onProgress?: (progress: UploadBatchProgress) => void
    ): Promise<UploadFilesBatchResult> => {
      if (!canUploadFiles) {
        const msg = denyMutation('upload files');
        return { uploaded: [], failed: [], error: msg };
      }
      if (candidates.length === 0) {
        return { uploaded: [], failed: [], error: 'Select at least one file to upload.' };
      }
      if (candidates.length > MAX_UPLOAD_BATCH_FILES) {
        const msg = `Cannot upload more than ${MAX_UPLOAD_BATCH_FILES} files at once.`;
        onNotify?.('error', msg);
        return { uploaded: [], failed: [], error: msg };
      }

      if (targetFolderId && targetFolderId.startsWith('vfolder:')) {
        const msg =
          'Cannot upload files into a virtual path segment. Create a workspace folder first.';
        onNotify?.('error', msg);
        return { uploaded: [], failed: [], error: msg };
      }

      const normalizedTargetId =
        targetFolderId && folders.some((f) => f.id === targetFolderId && !f.id.startsWith('vfolder:'))
          ? targetFolderId
          : targetFolderId
            ? '__invalid__'
            : null;

      if (normalizedTargetId === '__invalid__') {
        const msg = 'Selected destination folder does not exist.';
        onNotify?.('error', msg);
        return { uploaded: [], failed: [], error: msg };
      }

      const preValidationFailed: UploadFailedItem[] = [];
      const validPayloads: Array<{
        name: string;
        languageId: LanguageId;
        content: string;
        sizeBytes: number;
      }> = [];
      const batchSeenNames = new Set<string>();

      for (const candidate of candidates) {
        const validationError = validateUploadCandidate(
          candidate,
          normalizedTargetId,
          folders,
          files,
          batchSeenNames
        );
        if (validationError) {
          preValidationFailed.push({ name: candidate.name, error: validationError });
          continue;
        }
        const trimmedName = candidate.name.trim();
        batchSeenNames.add(trimmedName);
        validPayloads.push({
          name: trimmedName,
          languageId: candidate.languageId ?? resolveUploadLanguageId(trimmedName, selectedLanguageId),
          content: candidate.content,
          sizeBytes: candidate.sizeBytes,
        });
      }

      if (validPayloads.length === 0) {
        const firstErr = preValidationFailed[0]?.error ?? 'No valid files selected for upload.';
        onNotify?.('error', firstErr);
        return { uploaded: [], failed: preValidationFailed, error: firstErr };
      }

      setIsUploadingFiles(true);
      try {
        if (isRemoteMode && projectId) {
          setIsRemoteMutating(true);
          let remoteResult: UploadFilesBatchResult;
          try {
            remoteResult = await workspaceService.uploadRemoteFiles(
              projectId,
              {
                files: validPayloads.map(({ name, languageId, content }) => ({
                  name,
                  languageId,
                  content,
                })),
                folderId: normalizedTargetId,
              },
              onProgress
            );
          } finally {
            setIsRemoteMutating(false);
          }

          let nextFolders = folders;
          let summaryMap = new Map<
            string,
            { folderId: string | null; filePath: string; name: string; updatedAt: number }
          >();

          if (remoteResult.uploaded.length > 0) {
            try {
              const [summaries, remoteFolders] = await Promise.all([
                workspaceService.listRemoteFileSummaries(projectId),
                workspaceService.loadRemoteFolders(projectId),
              ]);
              nextFolders = remoteFolders;
              summaryMap = new Map(
                summaries.map((s) => [
                  String(s.id),
                  {
                    folderId:
                      s.folder_id !== null && s.folder_id !== undefined ? String(s.folder_id) : null,
                    filePath: s.file_path || s.name,
                    name: s.name,
                    updatedAt: Date.parse(s.updated_at) || Date.now(),
                  },
                ])
              );
              setFolders(remoteFolders);
            } catch (refreshError) {
              onLog?.(
                'warn',
                'sync',
                `Uploaded ${remoteResult.uploaded.length} file(s), but tree refresh failed: ${
                  refreshError instanceof Error ? refreshError.message : 'unknown error'
                }`
              );
            }

            setFiles((prev) => {
              const merged = prev.map((existing) => {
                const summary = summaryMap.get(existing.id);
                if (!summary) return existing;
                return {
                  ...existing,
                  folderId: summary.folderId,
                  filePath: summary.filePath,
                  name: summary.name,
                  updatedAt: summary.updatedAt,
                };
              });
              const existingIds = new Set(merged.map((f) => f.id));
              for (const created of remoteResult.uploaded) {
                if (!existingIds.has(created.id)) {
                  const summary = summaryMap.get(created.id);
                  merged.push(
                    summary
                      ? {
                          ...created,
                          folderId: summary.folderId,
                          filePath: summary.filePath,
                          name: summary.name,
                          updatedAt: summary.updatedAt,
                        }
                      : created
                  );
                }
              }
              return merged;
            });

            if (activeFileId === null) {
              const firstUploaded = remoteResult.uploaded[0];
              setOpenTabIds((prev) =>
                prev.includes(firstUploaded.id) ? prev : [...prev, firstUploaded.id]
              );
              setActiveFileId(firstUploaded.id);
              setSelectedLanguageId(firstUploaded.languageId);
            }
            setExpandedFolderIds((prev) =>
              expandFolderAndAncestors(nextFolders, prev, normalizedTargetId)
            );
            setLastCloudSyncedAt(Date.now());
          }

          const allFailed = [...preValidationFailed, ...remoteResult.failed];
          if (remoteResult.uploaded.length > 0 && allFailed.length === 0) {
            setSyncError(null);
            const totalSize = validPayloads.reduce((acc, item) => acc + item.sizeBytes, 0);
            onLog?.(
              'info',
              'sync',
              `Uploaded ${remoteResult.uploaded.length} file(s) (${formatByteSize(totalSize)}) to backend project.`
            );
            onNotify?.(
              'success',
              `Uploaded ${remoteResult.uploaded.length} ${remoteResult.uploaded.length === 1 ? 'file' : 'files'} to cloud`
            );
          } else if (remoteResult.uploaded.length > 0) {
            onLog?.(
              'warn',
              'sync',
              `Uploaded ${remoteResult.uploaded.length} file(s); ${allFailed.length} failed.`
            );
            onNotify?.(
              'warning',
              `Uploaded ${remoteResult.uploaded.length} file(s); ${allFailed.length} failed`
            );
          } else {
            const firstError = allFailed[0]?.error ?? 'Unable to upload selected files.';
            setSyncError(firstError);
            setSaveStatus('error');
            onLog?.('error', 'sync', firstError);
            onNotify?.('error', firstError);
          }

          return {
            uploaded: remoteResult.uploaded,
            failed: allFailed,
            error: allFailed[0]?.error,
          };
        }

        // Local scratchpad / offline preview workspace
        const now = Date.now();
        const createdLocals: WorkspaceFile[] = validPayloads.map((item, idx) => {
          onProgress?.({
            completed: idx,
            total: validPayloads.length,
            currentFileName: item.name,
          });
          const lang = getLanguageById(item.languageId);
          return {
            id: `file-${item.languageId}-${now}-${idx}`,
            name: item.name,
            filePath: resolveMovedFileTargetPath(item.name, normalizedTargetId, folders),
            folderId: normalizedTargetId,
            languageId: item.languageId,
            content: item.content,
            savedContent: item.content,
            compilerVersion: lang.defaultCompiler,
            createdAt: now,
            updatedAt: now,
          };
        });
        onProgress?.({
          completed: validPayloads.length,
          total: validPayloads.length,
          currentFileName: '',
        });

        setFiles((prev) => [...prev, ...createdLocals]);
        if (activeFileId === null && createdLocals.length > 0) {
          setOpenTabIds((prev) =>
            prev.includes(createdLocals[0].id) ? prev : [...prev, createdLocals[0].id]
          );
          setActiveFileId(createdLocals[0].id);
          setSelectedLanguageId(createdLocals[0].languageId);
        }
        setExpandedFolderIds((prev) =>
          expandFolderAndAncestors(folders, prev, normalizedTargetId)
        );

        if (preValidationFailed.length > 0) {
          onLog?.(
            'warn',
            'file',
            `Uploaded ${createdLocals.length} file(s) locally; ${preValidationFailed.length} rejected.`
          );
          onNotify?.(
            'warning',
            `Uploaded ${createdLocals.length} file(s) locally; ${preValidationFailed.length} rejected`
          );
        } else {
          onLog?.(
            'info',
            'file',
            `Uploaded ${createdLocals.length} ${createdLocals.length === 1 ? 'file' : 'files'} locally.`
          );
          onNotify?.(
            'success',
            `Uploaded ${createdLocals.length} ${createdLocals.length === 1 ? 'file' : 'files'} locally`
          );
        }

        return {
          uploaded: createdLocals,
          failed: preValidationFailed,
          error: preValidationFailed[0]?.error,
        };
      } finally {
        setIsUploadingFiles(false);
      }
    },
    [
      accessToken,
      activeFileId,
      currentFolderId,
      files,
      folders,
      isRemoteMode,
      canUploadFiles,
      denyMutation,
      onLog,
      onNotify,
      projectId,
      selectedLanguageId,
    ]
  );

  const downloadActiveFile = useCallback(() => {
    if (!canExportFiles) {
      denyMutation('download files');
      return;
    }
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    triggerBrowserDownload(blob, activeFile.name);
    onLog?.('info', 'file', `Downloaded ${activeFile.name}.`);
  }, [activeFile, canExportFiles, denyMutation, onLog]);

  const performZipExport = useCallback(
    async (scopedFolderId?: string | null): Promise<ExportZipResult> => {
      if (!canExportFiles) {
        const msg = denyMutation('export archives');
        return { ok: false, error: msg };
      }
      if (isExportingZipRef.current) {
        return { ok: false, error: 'A ZIP export is already in progress.' };
      }

      if (scopedFolderId && scopedFolderId.startsWith('vfolder:')) {
        const msg = 'Cannot export a virtual path segment directly. Export the full project instead.';
        onNotify?.('error', msg);
        return { ok: false, error: msg };
      }

      isExportingZipRef.current = true;
      setIsExportingZip(true);

      try {
        if (isRemoteMode && projectId) {
          const targetFolder = scopedFolderId
            ? folders.find((f) => f.id === scopedFolderId)
            : undefined;
          const result = scopedFolderId
            ? await workspaceService.exportRemoteFolderZip(
                projectId,
                scopedFolderId,
                targetFolder?.name
              )
            : await workspaceService.exportRemoteProjectZip(projectId, projectName);

          triggerBrowserDownload(result.blob, result.filename);

          const scopeFiles = scopedFolderId
            ? files.filter((f) => f.folderId === scopedFolderId)
            : files;
          const unsyncedCount = scopeFiles.filter(
            (f) =>
              f.content !== f.savedContent ||
              !workspaceService.isRemotePersistenceAvailable(projectId, f.id, accessToken)
          ).length;

          if (unsyncedCount > 0) {
            const note = `Downloaded ${result.filename} from cloud (${unsyncedCount} file(s) had unsaved local edits not included in the server ZIP).`;
            onLog?.('warn', 'export', note);
            onNotify?.('warning', note);
          } else {
            onLog?.('info', 'export', `Downloaded ${result.filename} from backend.`);
            onNotify?.('success', `Downloaded ${result.filename}`);
          }
          return { ok: true, filename: result.filename };
        }

        const archive = createStoredZipBlob({
          rootName: projectName || projectId || 'codespacce-workspace',
          files,
          folders,
          scopedFolderId: scopedFolderId ?? null,
        });
        triggerBrowserDownload(archive.blob, archive.filename);
        onLog?.(
          'info',
          'export',
          `Exported local workspace archive ${archive.filename} (${archive.fileCount} file(s), ${archive.folderCount} folder(s)).`
        );
        onNotify?.('success', `Downloaded ${archive.filename}`);
        return { ok: true, filename: archive.filename };
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : 'Unable to export project ZIP archive.';
        onLog?.('error', 'export', msg);
        onNotify?.('error', msg);
        return { ok: false, error: msg };
      } finally {
        isExportingZipRef.current = false;
        setIsExportingZip(false);
      }
    },
    [accessToken, canExportFiles, denyMutation, files, folders, isRemoteMode, onLog, onNotify, projectId, projectName]
  );

  const exportProjectZip = useCallback(
    () => performZipExport(null),
    [performZipExport]
  );

  const exportFolderZip = useCallback(
    (folderId: string) => performZipExport(folderId),
    [performZipExport]
  );

  const canReopenClosedTab = useMemo(
    () => recentlyClosedIds.some((id) => files.some((f) => f.id === id) && !openTabIds.includes(id)),
    [recentlyClosedIds, files, openTabIds]
  );

  const cloudSync: CloudSyncInfo = useMemo(
    () =>
      deriveCloudSyncInfo({
        projectId,
        isRemoteProject: isRemoteMode,
        isApiConfigured: isApiConfigured(),
        isAuthenticated: Boolean(accessToken),
        isOnline,
        files,
        activeFile,
        saveStatus,
        isRemoteLoading,
        isRemoteMutating,
        remoteLoadError,
        syncError,
        lastCloudSyncedAt,
        lastLocalSavedAt,
      }),
    [
      projectId,
      isRemoteMode,
      accessToken,
      isOnline,
      files,
      activeFile,
      saveStatus,
      isRemoteLoading,
      isRemoteMutating,
      remoteLoadError,
      syncError,
      lastCloudSyncedAt,
      lastLocalSavedAt,
    ]
  );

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
      if (!isRemoteMode || !projectId || !/^\d+$/.test(fileId)) {
        return;
      }
      if (permissions && !permissions.canViewFiles) {
        denyMutation('reload server file');
        return;
      }
      setReloadingConflictFileId(fileId);
      try {
        const latest = await workspaceService.fetchRemoteFile(projectId, fileId);
        disposeMonacoModel(fileId);
        disposeMonacoModel(`split-${fileId}`);
        setFiles((prev) =>
          prev.map((f) =>
            f.id === fileId
              ? {
                  ...latest,
                  compilerVersion: f.compilerVersion,
                }
              : f
          )
        );
        dismissFileConflict(fileId);
        setSyncError(null);
        setSaveStatus('saved');
        onLog?.('info', 'sync', `Reloaded latest server copy of ${latest.name}.`);
        onNotify?.('info', `Reloaded ${latest.name} from server`);
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : 'Unable to reload latest file version from server.';
        onLog?.('error', 'sync', msg);
        onNotify?.('error', msg);
      } finally {
        setReloadingConflictFileId(null);
      }
    },
    [isRemoteMode, projectId, permissions, denyMutation, dismissFileConflict, onLog, onNotify]
  );

  const retrySync = useCallback(async () => {
    if (!isRemoteMode) return;
    if (remoteLoadError) {
      await reloadRemoteFiles();
      return;
    }
    if (!canSaveFiles) {
      denyMutation('sync changes to cloud');
      return;
    }
    await saveAllFiles();
  }, [isRemoteMode, remoteLoadError, reloadRemoteFiles, saveAllFiles, canSaveFiles, denyMutation]);

  return {
    files,
    folders,
    currentFolderId,
    expandedFolderIds,
    openTabs,
    activeFile,
    activeFileId,
    selectedLanguageId,
    isRemoteLoading,
    remoteLoadError,
    reloadRemoteFiles,
    saveStatus,
    cloudSync,
    retrySync,
    hasUnsavedFiles,
    canReopenClosedTab,
    pendingDiscard,
    openFile,
    navigateToFolder,
    toggleFolderExpanded,
    expandAllFolders,
    collapseAllFolders,
    selectLanguage,
    createFile,
    createFolder,
    renameFile,
    moveFile,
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
