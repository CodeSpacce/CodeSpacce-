import type {
  CloudSyncInfo,
  SaveStatus,
  WorkspaceFile,
} from '../types/workspace';

export interface DeriveCloudSyncInput {
  projectId?: string;
  isRemoteProject: boolean;
  isApiConfigured: boolean;
  isAuthenticated: boolean;
  isOnline: boolean;
  files: ReadonlyArray<Pick<WorkspaceFile, 'id' | 'name' | 'content' | 'savedContent'>>;
  activeFile: Pick<WorkspaceFile, 'id' | 'name' | 'content' | 'savedContent'> | null;
  saveStatus: SaveStatus;
  isRemoteLoading: boolean;
  isRemoteMutating: boolean;
  remoteLoadError: string | null;
  syncError: string | null;
  lastCloudSyncedAt: number | null;
  lastLocalSavedAt: number | null;
}

const NUMERIC_ID_PATTERN = /^\d+$/;

export function formatSyncTimestamp(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getLocalReason(
  projectId: string | undefined,
  isApiConfigured: boolean,
  isAuthenticated: boolean
): string {
  if (!isApiConfigured) {
    return 'Backend API URL (VITE_API_BASE_URL) is unset — changes are stored in browser localStorage only.';
  }
  if (!isAuthenticated) {
    return 'Not signed in — changes are stored in browser localStorage only.';
  }
  if (projectId && !NUMERIC_ID_PATTERN.test(projectId)) {
    return 'Local preview project — stored in browser localStorage only (not synced to backend PostgreSQL).';
  }
  return 'Quick Scratchpad — stored in browser localStorage only (open a backend project to enable cloud sync).';
}

/**
 * Derives truthful header & status-bar synchronization metadata from actual backend
 * connectivity, active project persistence mode, and dirty/local file state.
 */
export function deriveCloudSyncInfo({
  projectId,
  isRemoteProject,
  isApiConfigured,
  isAuthenticated,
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
}: DeriveCloudSyncInput): CloudSyncInfo {
  const unsavedFiles = files.filter((f) => f.content !== f.savedContent);
  const unsavedCount = unsavedFiles.length;
  const localOnlyFiles = isRemoteProject
    ? files.filter((f) => !NUMERIC_ID_PATTERN.test(f.id))
    : [];
  const pendingFileCount = new Set([
    ...unsavedFiles.map((f) => f.id),
    ...localOnlyFiles.map((f) => f.id),
  ]).size;
  const activeIsRemoteFile = Boolean(activeFile && NUMERIC_ID_PATTERN.test(activeFile.id));
  const activeIsUnsaved = Boolean(activeFile && activeFile.content !== activeFile.savedContent);

  if (isRemoteProject) {
    if (remoteLoadError) {
      return {
        mode: 'cloud',
        state: 'cloud-error',
        headerLabel: 'Cloud sync failed',
        statusBarLabel: 'Sync Error',
        storageLabel: 'Cloud Unsynced',
        tooltip: `Cloud sync failed: ${remoteLoadError}`,
        lastSyncedAt: lastCloudSyncedAt,
        canRetry: true,
        pendingFileCount,
        localOnlyFileCount: localOnlyFiles.length,
        errorMessage: remoteLoadError,
      };
    }

    if (isRemoteLoading || isRemoteMutating || saveStatus === 'saving') {
      return {
        mode: 'cloud',
        state: 'cloud-syncing',
        headerLabel: isRemoteLoading ? 'Loading cloud files...' : 'Syncing to cloud...',
        statusBarLabel: 'Syncing...',
        storageLabel: 'PostgreSQL Cloud',
        tooltip: isRemoteLoading
          ? 'Fetching project files from backend PostgreSQL...'
          : 'Saving changes to backend PostgreSQL...',
        lastSyncedAt: lastCloudSyncedAt,
        canRetry: false,
        pendingFileCount,
        localOnlyFileCount: localOnlyFiles.length,
        errorMessage: null,
      };
    }

    if (!isOnline) {
      return {
        mode: 'cloud',
        state: 'cloud-offline',
        headerLabel: pendingFileCount > 0 ? 'Offline • Unsynced' : 'Offline',
        statusBarLabel: 'Offline',
        storageLabel: 'Cloud Offline',
        tooltip:
          'Browser is offline. Changes cannot sync to backend PostgreSQL until network connectivity returns.',
        lastSyncedAt: lastCloudSyncedAt,
        canRetry: true,
        pendingFileCount,
        localOnlyFileCount: localOnlyFiles.length,
        errorMessage: null,
      };
    }

    if (saveStatus === 'error' || Boolean(syncError)) {
      const errorMessage = syncError || 'Failed to persist changes to backend PostgreSQL.';
      return {
        mode: 'cloud',
        state: 'cloud-error',
        headerLabel: 'Cloud sync failed',
        statusBarLabel: 'Sync Error',
        storageLabel: 'Cloud Unsynced',
        tooltip: `Cloud sync error: ${errorMessage}`,
        lastSyncedAt: lastCloudSyncedAt,
        canRetry: true,
        pendingFileCount,
        localOnlyFileCount: localOnlyFiles.length,
        errorMessage,
      };
    }

    if (activeFile && !activeIsRemoteFile) {
      return {
        mode: 'cloud',
        state: 'cloud-local-buffer',
        headerLabel: 'Local buffer (not in cloud)',
        statusBarLabel: 'Local Buffer',
        storageLabel: 'Not in Cloud',
        tooltip: `${activeFile.name} is only in browser memory right now. Press Ctrl+S or click Sync Now to upload it to the backend project.`,
        lastSyncedAt: lastCloudSyncedAt,
        canRetry: true,
        pendingFileCount,
        localOnlyFileCount: localOnlyFiles.length,
        errorMessage: null,
      };
    }

    if (pendingFileCount > 0) {
      const headerLabel = activeIsUnsaved
        ? 'Unsynced changes'
        : unsavedCount > 0
          ? `${unsavedCount} unsynced file${unsavedCount === 1 ? '' : 's'}`
          : `${localOnlyFiles.length} local file${localOnlyFiles.length === 1 ? '' : 's'} pending`;
      return {
        mode: 'cloud',
        state: 'cloud-unsaved',
        headerLabel,
        statusBarLabel: 'Unsynced',
        storageLabel: 'PostgreSQL Cloud',
        tooltip: `${pendingFileCount} file(s) have unpushed changes. Press Ctrl+S or click Sync Now to save to backend PostgreSQL.`,
        lastSyncedAt: lastCloudSyncedAt,
        canRetry: true,
        pendingFileCount,
        localOnlyFileCount: localOnlyFiles.length,
        errorMessage: null,
      };
    }

    return {
      mode: 'cloud',
      state: 'cloud-synced',
      headerLabel: 'Cloud synced',
      statusBarLabel: 'Cloud Synced',
      storageLabel: 'PostgreSQL Cloud',
      tooltip: lastCloudSyncedAt
        ? `All changes synced to backend PostgreSQL at ${formatSyncTimestamp(lastCloudSyncedAt)}.`
        : 'Connected to backend PostgreSQL workspace with all changes synced.',
      lastSyncedAt: lastCloudSyncedAt,
      canRetry: false,
      pendingFileCount: 0,
      localOnlyFileCount: 0,
      errorMessage: null,
    };
  }

  const localReason = getLocalReason(projectId, isApiConfigured, isAuthenticated);
  const localTimeSuffix = lastLocalSavedAt
    ? ` Last saved locally at ${formatSyncTimestamp(lastLocalSavedAt)}.`
    : '';

  if (saveStatus === 'saving') {
    return {
      mode: 'local',
      state: 'local-saving',
      headerLabel: 'Saving locally...',
      statusBarLabel: 'Saving Locally...',
      storageLabel: 'Local Storage',
      tooltip: localReason,
      lastSyncedAt: lastLocalSavedAt,
      canRetry: false,
      pendingFileCount: unsavedCount,
      localOnlyFileCount: files.length,
      errorMessage: null,
    };
  }

  if (saveStatus === 'error' || Boolean(syncError)) {
    const errorMessage = syncError || 'Failed to save changes in browser storage.';
    return {
      mode: 'local',
      state: 'local-error',
      headerLabel: 'Local save failed',
      statusBarLabel: 'Local Error',
      storageLabel: 'Local Storage',
      tooltip: `${errorMessage} (${localReason})`,
      lastSyncedAt: lastLocalSavedAt,
      canRetry: false,
      pendingFileCount: unsavedCount,
      localOnlyFileCount: files.length,
      errorMessage,
    };
  }

  if (unsavedCount > 0) {
    return {
      mode: 'local',
      state: 'local-unsaved',
      headerLabel: 'Unsaved (local only)',
      statusBarLabel: 'Local Modified',
      storageLabel: 'Local Storage',
      tooltip: `${unsavedCount} unsaved edit(s) in browser storage. ${localReason}`,
      lastSyncedAt: lastLocalSavedAt,
      canRetry: false,
      pendingFileCount: unsavedCount,
      localOnlyFileCount: files.length,
      errorMessage: null,
    };
  }

  return {
    mode: 'local',
    state: 'local-only',
    headerLabel: 'Saved locally',
    statusBarLabel: 'Local Only',
    storageLabel: 'Local Storage',
    tooltip: `${localReason}${localTimeSuffix}`,
    lastSyncedAt: lastLocalSavedAt,
    canRetry: false,
    pendingFileCount: 0,
    localOnlyFileCount: files.length,
    errorMessage: null,
  };
}
